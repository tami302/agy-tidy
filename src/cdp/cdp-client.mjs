// AGY Tidy — Minimal Native-WebSocket CDP Transport & Port Discovery (Zero Dependencies)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const DEBUG_FLAGS_TEXT = '--remote-debugging-port=0 --remote-debugging-address=127.0.0.1';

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
    const p = Number(overridePort);
    if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
  }
  const envPort = env?.AGY_CDP_PORT || env?.AG_CDP_PORT;
  if (envPort) {
    const p = parseInt(String(envPort), 10);
    if (Number.isInteger(p) && p > 0 && p <= 65535) return p;
  }
  const files = customPortFile ? [customPortFile] : resolvePortFileCandidates(process.platform, env);
  for (const file of files) {
    try {
      const text = fs.readFileSync(file, 'utf8');
      const port = parseInt(text.split(/\r?\n/)[0].trim(), 10);
      if (Number.isInteger(port) && port > 0 && port <= 65535) return port;
    } catch {}
  }
  return null;
}

export function isLoopbackWsUrl(wsUrl) {
  try {
    const u = new URL(String(wsUrl || ''));
    if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return false;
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
  const pathname = (m[3] || '/').toLowerCase();
  if (/^\/(?:viewer|sandbox|stream|api)(?:\/|$)/.test(pathname)) return false;
  if (/\bantigravity\b/i.test(title)) return true;
  if (m[1].toLowerCase() === 'https' && (!title || /^127\.0\.0\.1(?::\d+)?/.test(title))) return true;
  return false;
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

    const handleClose = (reason) => {
      if (this.closed) return;
      this.closed = true;
      for (const p of this.pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error(reason));
      }
      this.pending.clear();
      try { this.onClose?.(); } catch {}
    };

    ws.addEventListener('close', () => handleClose('CDP closed'));
    ws.addEventListener('error', () => handleClose('CDP error'));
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
      const timer = setTimeout(() => {
        try { ws.close(); } catch {}
        reject(new Error('CDP connect timeout'));
      }, timeoutMs);
      timer.unref?.();
      ws.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve(new CdpSession(ws));
        },
        { once: true }
      );
      ws.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('CDP connect failed'));
        },
        { once: true }
      );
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
    }
  }
}

export function serializeForEval(val) {
  return JSON.stringify(val === undefined ? null : val).replace(
    /[<>/\u2028\u2029]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`
  );
}
