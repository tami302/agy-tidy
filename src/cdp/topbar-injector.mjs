// AGY Tidy — Passive Auto-Probe Topbar Capsule Injector (Zero Shortcut Tampering)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GUID_RE } from '../core/conv-bridge.mjs';
import { getMessages } from '../core/i18n.mjs';
import {
  CdpSession,
  DEBUG_FLAGS_TEXT,
  discoverActivePort,
  isConnectionRefusedError,
  listEligiblePages,
  serializeForEval,
} from './cdp-client.mjs';

const BIND_CONV = '__agyTidyConvCall';
const UNSAFE_FONT_RE = /[;{}<>\\/\n\r\0]|url\s*\(|var\s*\(|expression\s*\(|javascript:|@import/i;

function sanitizeFontStack(val) {
  if (typeof val !== 'string') return '';
  const cleaned = val.replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned || cleaned.length > 512 || UNSAFE_FONT_RE.test(cleaned)) return '';
  return cleaned;
}

export function loadTopbarAssets(uiDir) {
  const js = fs.readFileSync(path.join(uiDir, 'topbar.js'), 'utf8');
  const css = fs.readFileSync(path.join(uiDir, 'topbar.css'), 'utf8');
  const version = crypto.createHash('sha256').update(js).update(css).digest('hex').slice(0, 12);
  return { js, css, version };
}

export function createTopbarInjector({
  uiDir,
  convBridge,
  getPrefs,
  log = () => {},
  pollMs = 4000,
  overridePort = null,
  portFile = null,
  onMutated = null,
  discoverPortFn = discoverActivePort,
  listPagesFn = listEligiblePages,
  connectSessionFn = CdpSession.connect,
} = {}) {
  const assets = loadTopbarAssets(uiDir);
  const sessions = new Map();
  let running = false;
  let scanPromise = null;
  let pollTimer = null;
  let lastPort = null;
  let portReachable = false;
  let lastError = '';
  let hostFonts = { sans: '', mono: '' };

  function isAutoSortEnabled(prefs) {
    return prefs?.autoSortPinned === 'star-first' || prefs?.autoSortPinned === 'active-first';
  }

  function needsCdp(prefs) {
    return prefs?.topbarCapsule !== false || isAutoSortEnabled(prefs);
  }

  function buildClientPayload() {
    const prefs = getPrefs();
    const showCapsule = prefs.topbarCapsule !== false;
    const autoSortPinned = isAutoSortEnabled(prefs) ? prefs.autoSortPinned : 'off';
    return {
      enabled: showCapsule || autoSortPinned !== 'off',
      showCapsule,
      autoSortPinned,
      locale: prefs.locale,
      messages: getMessages(prefs.locale),
      css: assets.css,
    };
  }

  function countHealthySessions() {
    let n = 0;
    for (const entry of sessions.values()) {
      if (entry.session && !entry.session.closed && !entry.injectFailed) n++;
    }
    return n;
  }

  function getHealth() {
    const prefs = getPrefs();
    const enabled = prefs.topbarCapsule !== false;
    const attachedPages = countHealthySessions();
    let state = 'no-debug-port';
    if (!enabled) state = 'disabled';
    else if (attachedPages > 0) state = 'connected';
    else if (lastError) state = 'error';
    else if (portReachable && lastPort) state = 'waiting-page';
    return {
      state,
      enabled,
      cdpConnected: attachedPages > 0,
      attachedPages,
      port: lastPort,
      debugFlags: DEBUG_FLAGS_TEXT,
      error: state === 'error' ? lastError : '',
    };
  }

  async function ensureBinding(entry) {
    if (!entry.session || entry.session.closed) return;
    await entry.session.send('Runtime.enable').catch(() => {});
    await entry.session.send('Page.enable').catch(() => {});
    await entry.session.send('Runtime.addBinding', { name: BIND_CONV }).catch(() => {});
  }

  async function sampleHostFonts(entry) {
    if (!entry?.session || entry.session.closed) return;
    try {
      const res = await entry.session.evaluate(
        `(() => {
          const bodyCs = getComputedStyle(document.body || document.documentElement);
          const rootCs = getComputedStyle(document.documentElement);
          const sans = bodyCs?.fontFamily || rootCs?.fontFamily || '';
          const monoVar = rootCs?.getPropertyValue('--font-mono')?.trim()
            || rootCs?.getPropertyValue('--ag-cs-mono-stack')?.trim()
            || '';
          const codeEl = document.querySelector('code, pre');
          const mono = monoVar || (codeEl ? getComputedStyle(codeEl).fontFamily : '');
          return { sans, mono };
        })()`,
        { timeoutMs: 2000 }
      );
      if (res && typeof res === 'object') {
        const sans = sanitizeFontStack(res.sans);
        const mono = sanitizeFontStack(res.mono);
        if (sans) hostFonts.sans = sans;
        if (mono) hostFonts.mono = mono;
      }
    } catch {}
  }

  async function injectPage(entry) {
    if (!running || !entry.session || entry.session.closed || entry.injectBusy) return false;
    entry.injectBusy = true;
    try {
      await ensureBinding(entry);
      await sampleHostFonts(entry);
      const payload = buildClientPayload();
      if (!payload.enabled) {
        await entry.session.fireAndForget('window.__agyTidyTopbar?.destroy?.()');
        entry.injectFailed = false;
        return true;
      }
      const initArg = serializeForEval(payload);
      const res = await entry.session.evaluate(
        `(() => {
          try {
            if (window.__agyTidyTopbar && window.__agyTidyTopbarVer !== ${JSON.stringify(assets.version)}) {
              try { window.__agyTidyTopbar.destroy?.(); } catch {}
              try { delete window.__agyTidyTopbar; } catch {}
            }
            ${assets.js}
            window.__agyTidyTopbarVer = ${JSON.stringify(assets.version)};
            window.__agyTidyTopbar?.init?.(${initArg});
            return { ok: true };
          } catch (e) {
            const errText = String(e && e.stack || e);
            window.__agyTidyTopbarError = errText;
            return { ok: false, error: errText };
          }
        })()`,
        { timeoutMs: 4000 }
      );
      const failed = res === false || (res && typeof res === 'object' && res.ok === false);
      if (failed) {
        const errMsg = (res && typeof res === 'object' && res.error) || 'Topbar script init failed';
        entry.injectFailed = true;
        lastError = errMsg;
        log(`[topbar] inject script error on ${entry.id}: ${errMsg}`);
        return false;
      }
      entry.injectFailed = false;
      lastError = '';
      return true;
    } catch (err) {
      const em = String(err?.message || err);
      entry.injectFailed = true;
      lastError = em;
      log(`[topbar] inject failed on ${entry.id}: ${em}`);
      return false;
    } finally {
      entry.injectBusy = false;
    }
  }

  function scheduleReinject(entry, delayMs = 200) {
    if (!running || entry.closed || !entry.session || entry.session.closed) return;
    if (entry.reinjectTimer) clearTimeout(entry.reinjectTimer);
    entry.reinjectTimer = setTimeout(() => {
      entry.reinjectTimer = null;
      void injectPage(entry);
    }, delayMs);
    entry.reinjectTimer.unref?.();
  }

  async function notifyOtherSessions(excludeEntry, opts = {}) {
    if (!running || sessions.size === 0) return;
    const serialized = serializeForEval(opts && typeof opts === 'object' ? opts : {});
    for (const entry of sessions.values()) {
      if (entry === excludeEntry || !entry.session || entry.session.closed || entry.injectFailed) continue;
      void entry.session.fireAndForget(`window.__agyTidyTopbar?.refresh?.(${serialized})`);
    }
  }

  async function handleBindingCalled(entry, params) {
    if (params?.name !== BIND_CONV) return;
    const raw = params?.payload;
    const ctxId = params?.executionContextId;
    if (typeof raw !== 'string' || raw.length > 65536) return;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const id = Number(parsed?.id);
    if (!Number.isSafeInteger(id)) return;
    const action = parsed?.action;
    const res = await convBridge.handleRpc(action, parsed?.payload || {});
    if (
      res?.ok &&
      (action === 'set-mode' || action === 'undo' || action === 'rename' || action === 'batch-set-mode')
    ) {
      try {
        onMutated?.({ action, res });
      } catch {}
      // Sync sibling Antigravity windows immediately.
      void notifyOtherSessions(entry, {
        triggerSort: true,
        mutatedStatus: res.status || null,
        promoted:
          action === 'set-mode' &&
          !res.toggledOff &&
          (parsed?.payload?.mode === 'star' || parsed?.payload?.mode === 'active'),
      });
    }
    if (entry.session && !entry.session.closed) {
      await entry.session.fireAndForget(
        `window.__agyTidyConvResolve?.(${id}, ${serializeForEval(res)})`,
        ctxId
      );
    }
  }

  async function detachAllSessions({ destroyPage = true } = {}) {
    const entries = [...sessions.values()];
    sessions.clear();
    for (const entry of entries) {
      entry.closed = true;
      if (entry.reinjectTimer) {
        clearTimeout(entry.reinjectTimer);
        entry.reinjectTimer = null;
      }
      if (destroyPage && entry.session && !entry.session.closed) {
        try {
          await entry.session.fireAndForget('window.__agyTidyTopbar?.destroy?.()');
        } catch {}
      }
      try {
        entry.session?.close?.();
      } catch {}
    }
  }

  async function attachPage(target) {
    if (!running || sessions.has(target.id) || !needsCdp(getPrefs())) return;
    let session;
    try {
      session = await connectSessionFn(target.webSocketDebuggerUrl, 3000);
    } catch {
      return;
    }
    if (!running || sessions.has(target.id) || !needsCdp(getPrefs())) {
      try { session.close?.(); } catch {}
      return;
    }
    const entry = {
      id: target.id,
      session,
      injectBusy: false,
      injectFailed: false,
      reinjectTimer: null,
      closed: false,
    };
    sessions.set(target.id, entry);
    log(`[topbar] attached page ${target.id} (${target.title || target.url})`);

    session.onClose = () => {
      entry.closed = true;
      if (entry.reinjectTimer) clearTimeout(entry.reinjectTimer);
      sessions.delete(target.id);
      log(`[topbar] detached page ${target.id}`);
    };

    session.on('Runtime.bindingCalled', (params) => {
      void handleBindingCalled(entry, params).catch(() => {});
    });

    session.on('Page.frameNavigated', (params) => {
      if (params?.frame && !params.frame.parentId) scheduleReinject(entry, 220);
    });

    session.on('Runtime.executionContextCreated', (params) => {
      if (params?.context?.auxData?.isDefault && params.context.auxData.type === 'default') {
        scheduleReinject(entry, 160);
      }
    });

    await injectPage(entry);
  }

  async function broadcastState({ triggerSort = false } = {}) {
    if (!running) return { sorted: false };
    const payload = buildClientPayload();
    if (!payload.enabled) {
      lastError = '';
      await detachAllSessions({ destroyPage: true });
      return { sorted: false };
    }
    if (sessions.size === 0) {
      await scan();
      if (triggerSort && payload.autoSortPinned !== 'off' && countHealthySessions() > 0) {
        let sorted = false;
        for (const entry of sessions.values()) {
          if (!entry.session || entry.session.closed || entry.injectFailed) continue;
          const ok = await entry.session
            .evaluate('Boolean(window.__agyTidyTopbar?.reorderPinned?.())', { timeoutMs: 2500 })
            .catch(() => false);
          if (ok) sorted = true;
        }
        return { sorted };
      }
      return { sorted: false };
    }
    const nextPayload = triggerSort ? { ...payload, triggerSort: true } : payload;
    const expr = `window.__agyTidyTopbar?.applyState?.(${serializeForEval(nextPayload)})`;
    let anySorted = false;
    for (const entry of sessions.values()) {
      if (!entry.session || entry.session.closed) continue;
      const alive = await entry.session
        .evaluate('Boolean(window.__agyTidyTopbar && window.__agyTidyTopbar.alive)', { timeoutMs: 2000 })
        .catch(() => false);
      if (alive) {
        if (triggerSort) {
          const res = await entry.session.evaluate(expr, { timeoutMs: 2500 }).catch(() => null);
          if (res === true || res?.sorted === true) anySorted = true;
        } else {
          void entry.session.fireAndForget(expr);
        }
      } else {
        const injected = await injectPage(entry);
        if (injected && triggerSort && payload.autoSortPinned !== 'off') {
          const ok = await entry.session
            .evaluate('Boolean(window.__agyTidyTopbar?.reorderPinned?.())', { timeoutMs: 2500 })
            .catch(() => false);
          if (ok) anySorted = true;
        }
      }
    }
    return { sorted: anySorted };
  }

  async function notifyExternalChange(opts = {}) {
    return notifyOtherSessions(null, opts);
  }

  async function focusConversation(cid) {
    const cleanCid = String(cid || '').trim();
    if (!GUID_RE.test(cleanCid)) return { ok: false, reason: 'invalid_cid' };
    if (!running || countHealthySessions() === 0) return { ok: false, reason: 'no_cdp' };
    for (const entry of sessions.values()) {
      if (!entry.session || entry.session.closed || entry.injectFailed) continue;
      try {
        const res = await entry.session.evaluate(
          `window.__agyTidyTopbar?.focusConversation?.(${serializeForEval(cleanCid)})`,
          { awaitPromise: true, timeoutMs: 2500 }
        );
        if (res && res.ok) return { ok: true, via: res.via || 'cdp' };
      } catch {}
    }
    return { ok: false, reason: 'not_found' };
  }

  async function doScan() {
    if (!running) return;
    const prefs = getPrefs();
    if (!needsCdp(prefs)) {
      lastError = '';
      portReachable = false;
      return;
    }
    const port = discoverPortFn({ overridePort, customPortFile: portFile });
    lastPort = port;
    if (!port) {
      lastError = '';
      portReachable = false;
      return;
    }
    let pages;
    try {
      pages = await listPagesFn(port);
      portReachable = true;
      lastError = '';
    } catch (err) {
      portReachable = false;
      if (!overridePort && isConnectionRefusedError(err)) {
        // Stale DevToolsActivePort file left over from a previous run.
        lastPort = null;
        lastError = '';
        return;
      }
      lastError = String(err?.message || err);
      return;
    }
    for (const page of pages) {
      if (!sessions.has(page.id)) {
        await attachPage(page);
      } else {
        const entry = sessions.get(page.id);
        if (entry && !entry.injectBusy && !entry.session.closed) {
          const alive = await entry.session
            .evaluate('Boolean(window.__agyTidyTopbar && window.__agyTidyTopbar.alive)', { timeoutMs: 2000 })
            .catch(() => false);
          if (!alive || entry.injectFailed) await injectPage(entry);
        }
      }
    }
  }

  function scan() {
    if (!running) return Promise.resolve();
    if (scanPromise) return scanPromise;
    scanPromise = Promise.resolve()
      .then(doScan)
      .finally(() => {
        scanPromise = null;
      });
    return scanPromise;
  }

  async function start() {
    if (running) return;
    running = true;
    await scan();
    const tick = () => {
      if (!running) return;
      const delay = countHealthySessions() > 0 ? Math.max(pollMs * 12, 45000) : pollMs;
      pollTimer = setTimeout(() => {
        pollTimer = null;
        void scan().catch(() => {}).finally(tick);
      }, delay);
      pollTimer.unref?.();
    };
    tick();
  }

  async function stop() {
    if (!running) return;
    running = false;
    portReachable = false;
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
    await detachAllSessions({ destroyPage: true });
  }

  return {
    start,
    stop,
    scan,
    broadcastState,
    notifyExternalChange,
    focusConversation,
    getHealth,
    getHostFonts: () => ({ ...hostFonts }),
  };
}
