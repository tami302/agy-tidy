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
      if (++count % 200 === 1 && fs.existsSync(logPath) && fs.statSync(logPath).size > 256 * 1024) {
        fs.writeFileSync(logPath, line, 'utf8');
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
  const dataDir = resolveDataDir(opts.dataDir || '');
  const uiDir = opts.uiDir || UI_DIR;
  const log = opts.log || createLogger(path.join(dataDir, 'agy-tidy.log'));
  const pluginVersion = readPluginVersion();
  const prefs = createPreferencesStore(path.join(dataDir, 'preferences.json'), {
    env: opts.env || process.env,
  });
  const convBridge = createConvBridge({
    log,
    getEnv: opts.getEnv || (() => process.env),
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
  });
  const panelAssets = loadPanelAssets(uiDir);

  function getStatePayload() {
    const p = prefs.get();
    return {
      ok: true,
      version: pluginVersion,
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
      if (res?.ok) void topbar.notifyExternalChange();
      return { status: 200, data: res };
    }
    if (method === 'POST' && pathname === '/api/undo') {
      const res = await convBridge.handleRpc('undo', {
        entryId: body?.entryId || '',
        locale: prefs.get().locale,
      });
      if (res?.ok) void topbar.notifyExternalChange();
      return { status: 200, data: res };
    }
    if (method === 'POST' && pathname === '/api/preferences') {
      const next = prefs.update(body || {});
      await topbar.broadcastState();
      return { status: 200, data: { ok: true, preferences: next, state: getStatePayload() } };
    }
    if (method === 'POST' && pathname === '/api/probe') {
      await topbar.scan();
      return { status: 200, data: { ok: true, capsule: topbar.getHealth() } };
    }
    return { status: 404, data: { ok: false, error: 'not_found' } };
  }

  function createStandaloneServer() {
    return http.createServer(async (req, res) => {
      const host = req.headers.host || '';
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
        res.writeHead(403);
        res.end();
        return;
      }
      const origin = req.headers.origin;
      if (origin && origin !== `http://${host}`) {
        res.writeHead(403);
        res.end();
        return;
      }
      const url = new URL(req.url || '/', `http://${host}`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      if (req.method === 'GET' && url.pathname === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(panelAssets.html);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/panel.css') {
        res.writeHead(200, { 'Content-Type': 'text/css; charset=utf-8' });
        res.end(panelAssets.css);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/panel.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end(panelAssets.js);
        return;
      }
      if (req.method === 'GET' && url.pathname === '/preload.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        res.end('// Standalone local preview mode: falling back to window.fetch\n');
        return;
      }

      if (url.pathname.startsWith('/api/')) {
        let body = {};
        if (req.method === 'POST') {
          let raw = '';
          try {
            for await (const chunk of req) {
              raw += chunk;
              if (raw.length > 32768) throw new Error('payload_too_large');
            }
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

function isDirectRun() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]).toLowerCase() === path.resolve(__filename).toLowerCase();
}

if (isDirectRun()) {
  const runtime = createAgyTidyRuntime();
  const { panelAssets, topbar, handleApi, log } = runtime;

  if (process.env.ANTIGRAVITY_SIDECAR_WEB_PORT) {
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
    const port = Number(process.env.AGY_TIDY_PORT || 17896);
    const server = runtime.createStandaloneServer();
    server.listen(port, '127.0.0.1', () => {
      process.stdout.write(`AGY Tidy standalone preview: http://127.0.0.1:${port}\n`);
    });
    void topbar.start();
    const shutdown = async () => {
      await topbar.stop();
      server.close(() => process.exit(0));
    };
    process.once('SIGINT', () => void shutdown());
    process.once('SIGTERM', () => void shutdown());
  }
}
