// AGY Tidy — Minimal Native-WebSocket CDP Transport & Port Discovery (Zero Dependencies)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEBUG_FLAGS_TEXT = '--remote-debugging-port=0 --remote-debugging-address=127.0.0.1';
const CONV_PATH_RE = /^\/c\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/|$)/i;

function parseStrictPort(val) {
  const s = String(val ?? '').trim();
  if (!/^\d{1,5}$/.test(s)) return null;
  const p = Number(s);
  return Number.isInteger(p) && p > 0 && p <= 65535 ? p : null;
}

export function resolvePortFileCandidates(platform = process.platform, env = process.env, home = os.homedir()) {
  if (platform === 'win32') {
    const appData = env.APPDATA || path.join(home, 'AppData', 'Roaming');
    return [path.join(appData, 'Antigravity', 'DevToolsActivePort')];
  }
  if (platform === 'darwin') {
    return [path.join(home, 'Library', 'Application Support', 'Antigravity', 'DevToolsActivePort')];
  }
  const xdg = env.XDG_CONFIG_HOME || path.join(home, '.config');
  return [path.join(xdg, 'Antigravity', 'DevToolsActivePort')];
}

export function discoverActivePort({ overridePort = null, customPortFile = null, env = process.env } = {}) {
  if (overridePort != null && overridePort !== '') {
    // Explicit override must be valid; never silently fall through to another port.
    return parseStrictPort(overridePort);
  }
  const envPort = env?.AGY_CDP_PORT || env?.AG_CDP_PORT;
  if (envPort != null && String(envPort).trim() !== '') {
    const p = parseStrictPort(envPort);
    if (p) return p;
  }
  const files = customPortFile ? [customPortFile] : resolvePortFileCandidates(process.platform, env);
  for (const file of files) {
    try {
      const text = fs.readFileSync(file, 'utf8');
      const port = parseStrictPort(text.split(/\r?\n/)[0]);
      if (port) return port;
    } catch {}
  }
  return null;
}

export function isLoopbackWsUrl(wsUrl) {
  try {
    const u = new URL(String(wsUrl || ''));
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
  } catch {
    return false;
  }
}

export function isConnectionRefusedError(err) {
  const code = err?.cause?.code || err?.code || '';
  if (code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH') return true;
  const msg = String(err?.cause?.message || err?.message || err || '');
  return /ECONNREFUSED|connection refused/i.test(msg);
}

export function isEligibleTarget(target) {
  if (!target || target.type !== 'page' || !isLoopbackWsUrl(target.webSocketDebuggerUrl)) return false;
  const url = String(target.url || '').trim();
  const title = String(target.title || '').trim();
  if (!url) return false;
  const low = url.toLowerCase();
  if (
    low.startsWith('devtools://') ||
    low.startsWith('data:') ||
    low.startsWith('about:') ||
    low.startsWith('chrome:') ||
    low.startsWith('chrome-extension:') ||
    low.startsWith('edge:') ||
    low.startsWith('blob:') ||
    low.startsWith('plugin:')
  ) {
    return false;
  }
  if (/^(?:untitled|launchpad)$/i.test(title) || /\/launchpad(?:\.html)?(?:[?#]|$)/i.test(low)) return false;
  if (low.startsWith('vscode-file://') || low.startsWith('app://')) return true;
  if (low.startsWith('file://')) return /workbench|antigravity/i.test(low) || /\bantigravity\b/i.test(title);

  const m = /^(https?):\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?(\/[^?#]*)?(?:[?#]|$)/i.exec(url);
  if (!m) return false;
  const scheme = m[1].toLowerCase();
  const pathname = (m[3] || '/').toLowerCase();
  if (/^\/(?:viewer|sandbox|stream|api)(?:\/|$)/.test(pathname)) return false;

  const isConvPath = CONV_PATH_RE.test(pathname);
  const isRootPath = pathname === '/';
  const isLoopbackTitle = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(title);

  if (scheme === 'https') {
    if (isConvPath) return true;
    if (/\bantigravity\b/i.test(title)) return true;
    if (!title || isLoopbackTitle) return true;
    return false;
  }
  // Plain http:// loopback: only accept Antigravity root or /c/<guid> paths to avoid unrelated local dev servers.
  return (isRootPath || isConvPath) && /\bantigravity\b/i.test(title);
}

export async function listEligiblePages(port, fetchFn = globalThis.fetch) {
  const res = await fetchFn(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) });
  if (!res.ok) return [];
  const list = await res.json();
  return Array.isArray(list) ? list.filter(isEligibleTarget) : [];
}

export class CdpSession {
  constructor(ws) {
    this.ws = ws;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
    this.closed = false;
    this.onClose = null;

    ws.addEventListener('message', (evt) => {
      let msg;
      try {
        msg = JSON.parse(typeof evt.data === 'string' ? evt.data : String(evt.data));
      } catch {
        return;
      }
      if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) for (const cb of list) try { cb(msg.params); } catch {}
        return;
      }
      const p = msg.id && this.pending.get(msg.id);
      if (!p) return;
      this.pending.delete(msg.id);
      clearTimeout(p.timer);
      if (msg.error) p.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else p.resolve(msg.result);
    });

    this._handleClose = (reason) => {
      if (this.closed) return;
      this.closed = true;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(reason));
      }
      this.pending.clear();
      this.listeners.clear();
      try { this.onClose?.(); } catch {}
    };

    ws.addEventListener('close', () => this._handleClose('CDP closed'));
    ws.addEventListener('error', () => this._handleClose('CDP error'));
  }

  static connect(wsUrl, timeoutMs = 3000) {
    if (!isLoopbackWsUrl(wsUrl)) {
      return Promise.reject(new Error('Refusing non-loopback CDP WebSocket URL'));
    }
    if (typeof globalThis.WebSocket !== 'function') {
      return Promise.reject(new Error('Node.js >= 22 with native WebSocket is required'));
    }
    return new Promise((resolve, reject) => {
      const ws = new globalThis.WebSocket(wsUrl);
      let settled = false;
      const done = (fn, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        fn(val);
      };
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        done(reject, new Error('CDP connect timeout'));
      }, timeoutMs);
      timer.unref?.();
      ws.addEventListener('open', () => done(resolve, new CdpSession(ws)), { once: true });
      ws.addEventListener('error', () => done(reject, new Error('CDP connect failed')), { once: true });
      ws.addEventListener('close', () => done(reject, new Error('CDP connect closed')), { once: true });
    });
  }

  send(method, params = {}, timeoutMs = 5000) {
    if (this.closed) return Promise.reject(new Error('CDP closed'));
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timeout`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  on(method, cb) {
    if (this.closed) return;
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(cb);
  }

  async evaluate(expression, { awaitPromise = false, returnByValue = true, timeoutMs = 4000 } = {}) {
    const res = await this.send(
      'Runtime.evaluate',
      { expression, awaitPromise, returnByValue },
      timeoutMs
    );
    if (res?.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'CDP eval error');
    }
    return res?.result?.value;
  }

  fireAndForget(expression, contextId = null) {
    if (this.closed || !expression) return Promise.resolve();
    const params = {
      expression: `${expression};void 0`,
      returnByValue: false,
      awaitPromise: false,
      ...(typeof contextId === 'number' && contextId > 0 ? { contextId } : {}),
    };
    return this.send('Runtime.evaluate', params, 3000).catch(() => {});
  }

  close() {
    if (!this.closed) {
      try { this.ws.close(); } catch {}
      this._handleClose('CDP closed');
    }
  }
}

export function serializeForEval(val) {
  return JSON.stringify(val === undefined ? null : val).replace(
    /[<>/\u2028\u2029]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}
