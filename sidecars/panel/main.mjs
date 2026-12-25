#!/usr/bin/env node
// AGY Tidy — Official UI Sidecar + Passive Topbar Capsule Probe (Zero Dependencies)
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createConvBridge } from '../../src/core/conv-bridge.mjs';
import { getMessages, MESSAGES } from '../../src/core/i18n.mjs';
import { createPreferencesStore, resolveDataDir } from '../../src/core/storage.mjs';
import { createTopbarInjector } from '../../src/cdp/topbar-injector.mjs';
import { loadSidecarSdk } from './sdk.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..', '..');
const UI_DIR = path.join(ROOT_DIR, 'src', 'ui');
const MAX_LOG_BYTES = 256 * 1024;
const KEEP_LOG_TAIL_BYTES = 64 * 1024;

function readPluginVersion() {
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'plugin.json'), 'utf8').replace(/^\uFEFF/, '');
    const v = JSON.parse(raw)?.version;
    return typeof v === 'string' && v.length <= 32 ? v : '0.1.0';
  } catch {
    return '0.1.0';
  }
}

function createLogger(logPath) {
  let count = 0;
  return (msg) => {
    const line = `[${new Date().toISOString()}] ${String(msg || '')}\n`;
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      if (++count % 200 === 1 && fs.existsSync(logPath) && fs.statSync(logPath).size > MAX_LOG_BYTES) {
        // Keep the latest 64 KB of diagnostic history instead of wiping the entire log.
        const buf = fs.readFileSync(logPath);
        let tail = buf.subarray(Math.max(0, buf.length - KEEP_LOG_TAIL_BYTES)).toString('utf8');
        const nl = tail.indexOf('\n');
        if (nl >= 0 && nl < tail.length - 1) tail = tail.slice(nl + 1);
        fs.writeFileSync(logPath, tail + line, 'utf8');
      } else {
        fs.appendFileSync(logPath, line, 'utf8');
      }
    } catch {}
  };
}

export function loadPanelAssets(uiDir = UI_DIR) {
  const html = fs.readFileSync(path.join(uiDir, 'panel.html'), 'utf8');
  const css = fs.readFileSync(path.join(uiDir, 'panel.css'), 'utf8');
  const js = fs.readFileSync(path.join(uiDir, 'panel.js'), 'utf8');
  const version = crypto.createHash('sha256').update(html).update(css).update(js).digest('hex').slice(0, 12);
  const bustedHtml = html
    .replace('href="/panel.css"', `href="/panel.css?v=${version}"`)
    .replace('src="/panel.js"', `src="/panel.js?v=${version}"`);
  return { html: bustedHtml, css, js, version };
}

export function createAgyTidyRuntime(opts = {}) {
  const baseEnv = opts.env || process.env;
  const dataDir = resolveDataDir(opts.dataDir || '', baseEnv);
  const uiDir = opts.uiDir || UI_DIR;
  const log = opts.log || createLogger(path.join(dataDir, 'agy-tidy.log'));
  const pluginVersion = readPluginVersion();
  const standalonePreview = Boolean(opts.standalonePreview);
  const allowPreviewLive = standalonePreview && baseEnv?.AGY_TIDY_PREVIEW_ALLOW_LIVE === '1';
  const allowPreviewCdp = standalonePreview && baseEnv?.AGY_TIDY_PREVIEW_CDP === '1';
  let mutationVersion = 0;

  const prefs = createPreferencesStore(path.join(dataDir, 'preferences.json'), {
    env: baseEnv,
    log,
  });
  const convBridge = createConvBridge({
    log,
    getEnv:
      opts.getEnv ||
      (standalonePreview && !allowPreviewLive ? () => ({}) : () => baseEnv),
    getLocale: () => prefs.get().locale,
    fetch: opts.fetch,
    historyPath: path.join(dataDir, 'history.json'),
  });
  const topbar = createTopbarInjector({
    uiDir,
    convBridge,
    getPrefs: prefs.get,
    log,
    pollMs: opts.pollMs || 4000,
    overridePort: opts.overridePort || null,
    portFile: opts.portFile || null,
    onMutated: () => {
      mutationVersion++;
    },
  });
  const panelAssets = loadPanelAssets(uiDir);

  function getStatePayload() {
    const p = prefs.get();
    return {
      ok: true,
      version: pluginVersion,
      mutationVersion,
      platform: process.platform,
      apiConfigured: convBridge.isConfigured(),
      preferences: p,
      messages: getMessages(p.locale),
      allMessages: MESSAGES,
      capsule: topbar.getHealth(),
      hostFonts: topbar.getHostFonts(),
    };
  }

  async function handleApi(method, pathname, body = {}, query = {}) {
    try {
      if (method === 'GET' && pathname === '/api/state') {
        return { status: 200, data: getStatePayload() };
      }
      if (method === 'GET' && pathname === '/api/conversations') {
        const includeArchived = query?.includeArchived !== '0' && query?.includeArchived !== 'false';
        const res = await convBridge.handleRpc('list-conversations', {
          includeArchived,
          locale: prefs.get().locale,
        });
        return { status: 200, data: res };
      }
      if (method === 'GET' && pathname === '/api/history') {
        const res = await convBridge.handleRpc('get-history', { locale: prefs.get().locale });
        return { status: 200, data: res };
      }
      if (method === 'POST' && pathname === '/api/set-mode') {
        const res = await convBridge.handleRpc('set-mode', {
          cid: body?.cid,
          mode: body?.mode,
          locale: prefs.get().locale,
        });
        if (res?.ok) {
          mutationVersion++;
          void topbar.notifyExternalChange({
            triggerSort: true,
            mutatedStatus: res.status || null,
            promoted: !res.toggledOff && (body?.mode === 'star' || body?.mode === 'active'),
          });
        }
        return { status: 200, data: res };
      }
      if (method === 'POST' && pathname === '/api/rename') {
        const res = await convBridge.handleRpc('rename', {
          cid: body?.cid,
          title: body?.title,
          locale: prefs.get().locale,
        });
        if (res?.ok && !res.unchanged) {
          mutationVersion++;
          void topbar.notifyExternalChange({
            triggerSort: true,
            mutatedStatus: res.status || null,
            promoted: false,
          });
        }
        return { status: 200, data: res };
      }
      if (method === 'POST' && pathname === '/api/batch-set-mode') {
        const res = await convBridge.handleRpc('batch-set-mode', {
          cids: body?.cids,
          mode: body?.mode,
          locale: prefs.get().locale,
        });
        if (res?.ok) {
          mutationVersion++;
          void topbar.notifyExternalChange({ triggerSort: true });
        }
        return { status: 200, data: res };
      }
      if (method === 'POST' && pathname === '/api/focus') {
        const res = await topbar.focusConversation(body?.cid);
        return { status: 200, data: res };
      }
      if (method === 'POST' && pathname === '/api/undo') {
        const res = await convBridge.handleRpc('undo', {
          entryId: body?.entryId || '',
          locale: prefs.get().locale,
        });
        if (res?.ok) {
          mutationVersion++;
          void topbar.notifyExternalChange({
            triggerSort: true,
            mutatedStatus: res.status || null,
            promoted: false,
          });
        }
        return { status: 200, data: res };
      }
      if (method === 'POST' && pathname === '/api/preferences') {
        const prevAutoSort = prefs.get().autoSortPinned;
        let next;
        try {
          next = prefs.update(body || {});
        } catch (err) {
          log(`[panel] preferences write failed: ${err?.message || err}`);
          const msg = getMessages(prefs.get().locale);
          return { status: 500, data: { ok: false, error: msg.toastSaveFailed } };
        }
        const triggerSort =
          next.autoSortPinned !== 'off' &&
          (next.autoSortPinned !== prevAutoSort || Boolean(body?.sortNow));
        const bcast = await topbar.broadcastState({ triggerSort });
        return {
          status: 200,
          data: {
            ok: true,
            preferences: next,
            sorted: Boolean(bcast?.sorted),
            state: getStatePayload(),
          },
        };
      }
      if (method === 'POST' && pathname === '/api/probe') {
        if (!standalonePreview || allowPreviewCdp) {
          await topbar.scan();
        }
        return { status: 200, data: { ok: true, capsule: topbar.getHealth() } };
      }
      return { status: 404, data: { ok: false, error: 'not_found' } };
    } catch (err) {
      log(`[panel] handleApi error on ${method} ${pathname}: ${err?.message || err}`);
      return { status: 500, data: { ok: false, error: 'internal_error' } };
    }
  }

  function createStandaloneServer() {
    return http.createServer(async (req, res) => {
      try {
        const host = req.headers.host || '';
        if (!/^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(host)) {
          res.writeHead(403);
          res.end();
          return;
        }
        const origin = req.headers.origin;
        if (origin && origin.toLowerCase() !== `http://${host.toLowerCase()}`) {
          res.writeHead(403);
          res.end();
          return;
        }
        let url;
        try {
          url = new URL(req.url || '/', `http://${host}`);
        } catch {
          res.writeHead(400);
          res.end();
          return;
        }
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');

        const isGetOrHead = req.method === 'GET' || req.method === 'HEAD';
        if (isGetOrHead && url.pathname === '/') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : panelAssets.html);
          return;
        }
        if (isGetOrHead && url.pathname === '/panel.css') {
          res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : panelAssets.css);
          return;
        }
        if (isGetOrHead && url.pathname === '/panel.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
          res.end(req.method === 'HEAD' ? undefined : panelAssets.js);
          return;
        }
        if (isGetOrHead && url.pathname === '/preload.js') {
          res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
          res.end(
            req.method === 'HEAD'
              ? undefined
              : '// Standalone local preview mode: falling back to window.fetch\n'
          );
          return;
        }

        if (url.pathname.startsWith('/api/')) {
          let body = {};
          if (req.method === 'POST') {
            const chunks = [];
            let totalBytes = 0;
            let tooLarge = false;
            try {
              for await (const chunk of req) {
                const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
                totalBytes += buf.length;
                if (totalBytes > 32768) {
                  tooLarge = true;
                  req.resume();
                  break;
                }
                chunks.push(buf);
              }
              if (tooLarge) {
                res.writeHead(413, { 'Content-Type': 'application/json; charset=utf-8' });
                res.end(JSON.stringify({ ok: false, error: 'payload_too_large' }));
                return;
              }
              const raw = Buffer.concat(chunks).toString('utf8');
              body = raw ? JSON.parse(raw) : {};
            } catch {
              res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' });
              res.end(JSON.stringify({ ok: false, error: 'invalid_json' }));
              return;
            }
          }
          const query = Object.fromEntries(url.searchParams.entries());
          const result = await handleApi(req.method || 'GET', url.pathname, body, query);
          res.writeHead(result.status, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify(result.data));
          return;
        }

        res.writeHead(404);
        res.end();
      } catch (err) {
        log(`[panel] standalone server error: ${err?.message || err}`);
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8' });
        }
        if (!res.writableEnded) {
          res.end(JSON.stringify({ ok: false, error: 'internal_error' }));
        }
      }
    });
  }

  return {
    dataDir,
    prefs,
    convBridge,
    topbar,
    panelAssets,
    getStatePayload,
    handleApi,
    createStandaloneServer,
    log,
  };
}

export function resolveRealPath(targetPath) {
  const abs = path.resolve(targetPath);
  try {
    return fs.realpathSync(abs);
  } catch {
    return abs;
  }
}

export function isDirectRun(argv1 = process.argv[1], currentFile = __filename) {
  if (!argv1) return false;
  const a = resolveRealPath(argv1);
  const b = resolveRealPath(currentFile);
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
}

if (isDirectRun()) {
  const nodeMajor = Number(String(process.versions.node || '0').split('.')[0]);
  if (!Number.isFinite(nodeMajor) || nodeMajor < 22) {
    process.stderr.write(`AGY Tidy requires Node.js >= 22.0.0 (detected ${process.versions.node || 'unknown'}).\n`);
    process.exit(1);
  }
  const isSidecarMode = Boolean(process.env.ANTIGRAVITY_SIDECAR_WEB_PORT);
  const runtime = createAgyTidyRuntime({ standalonePreview: !isSidecarMode });
  const { panelAssets, topbar, handleApi, log } = runtime;

  if (isSidecarMode) {
    const { SidecarApp, Response } = await loadSidecarSdk();
    const app = new SidecarApp();

    app.api(
      '/',
      () => new Response(panelAssets.html, { contentType: 'text/html; charset=utf-8', headers: { 'Cache-Control': 'no-store' } }),
      'GET'
    );
    app.api(
      '/panel.css',
      () => new Response(panelAssets.css, { contentType: 'text/css; charset=utf-8', headers: { 'Cache-Control': 'no-store' } }),
      'GET'
    );
    app.api(
      '/panel.js',
      () => new Response(panelAssets.js, { contentType: 'application/javascript; charset=utf-8', headers: { 'Cache-Control': 'no-store' } }),
      'GET'
    );

    app.api('/api/state', async () => (await handleApi('GET', '/api/state')).data, 'GET');
    app.api('/api/conversations', async (q) => (await handleApi('GET', '/api/conversations', {}, q || {})).data, 'GET');
    app.api('/api/history', async () => (await handleApi('GET', '/api/history')).data, 'GET');
    app.api('/api/set-mode', async (b) => (await handleApi('POST', '/api/set-mode', b || {})).data, 'POST');
    app.api('/api/rename', async (b) => (await handleApi('POST', '/api/rename', b || {})).data, 'POST');
    app.api('/api/batch-set-mode', async (b) => (await handleApi('POST', '/api/batch-set-mode', b || {})).data, 'POST');
    app.api('/api/focus', async (b) => (await handleApi('POST', '/api/focus', b || {})).data, 'POST');
    app.api('/api/undo', async (b) => (await handleApi('POST', '/api/undo', b || {})).data, 'POST');
    app.api('/api/preferences', async (b) => (await handleApi('POST', '/api/preferences', b || {})).data, 'POST');
    app.api('/api/probe', async () => (await handleApi('POST', '/api/probe')).data, 'POST');

    log(`[panel] starting AGY Tidy UI sidecar (pid=${process.pid}, lsConfigured=${runtime.convBridge.isConfigured()})`);
    app.run();
    void topbar.start();

    const shutdown = async () => {
      log('[panel] stopping AGY Tidy');
      await topbar.stop();
      process.exit(0);
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
  } else {
    const rawPort = Number(process.env.AGY_TIDY_PORT || 17896);
    const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort <= 65535 ? rawPort : 17896;
    const server = runtime.createStandaloneServer();
    server.on('error', (err) => {
      const msg =
        err?.code === 'EADDRINUSE'
          ? `AGY Tidy preview port 127.0.0.1:${port} is already in use. Set AGY_TIDY_PORT to another port.\n`
          : `AGY Tidy preview server error: ${err?.message || err}\n`;
      process.stderr.write(msg);
      process.exit(1);
    });
    server.listen(port, '127.0.0.1', () => {
      process.stdout.write(`AGY Tidy standalone preview: http://127.0.0.1:${port}\n`);
    });
    if (process.env.AGY_TIDY_PREVIEW_CDP === '1') {
      void topbar.start();
    }
    const shutdown = async () => {
      await topbar.stop();
      server.close(() => process.exit(0));
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
  }
}
