import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';

const UI_DIR = fileURLToPath(new URL('../src/ui', import.meta.url));
import {
  computeModePatch,
  createConvBridge,
  deriveStatus,
  isLoopbackAddress,
  isPermanentTitle,
  MAX_HISTORY,
  stripAllPrefixes,
} from '../src/core/conv-bridge.mjs';
import { getMessages, MESSAGES, normalizeLocale } from '../src/core/i18n.mjs';
import { createPreferencesStore, writeJsonAtomicSync } from '../src/core/storage.mjs';
import {
  CdpSession,
  discoverActivePort,
  isEligibleTarget,
  isLoopbackWsUrl,
  serializeForEval,
} from '../src/cdp/cdp-client.mjs';
import { createTopbarInjector } from '../src/cdp/topbar-injector.mjs';
import { createAgyTidyRuntime } from '../sidecars/panel/main.mjs';

function makeTmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'agy-tidy-test-'));
}

function createMockConversationServer(initial = {}) {
  const store = new Map(Object.entries(initial));
  const calls = [];

  async function mockFetch(url, init = {}) {
    const parsed = new URL(url);
    const method = parsed.pathname.split('/').pop();
    const body = init.body ? JSON.parse(init.body) : {};
    calls.push({ method, body, headers: init.headers || {} });

    if (method === 'ListConversations') {
      const list = [...store.values()].filter((c) => body.includeArchived || !c.annotations?.archived);
      return new Response(JSON.stringify({ conversations: list }), { status: 200 });
    }
    if (method === 'GetConversation') {
      const c = store.get(body.conversationId);
      if (!c) return new Response('not found', { status: 404 });
      return new Response(JSON.stringify({ conversation: c }), { status: 200 });
    }
    if (method === 'UpdateConversation') {
      const c = store.get(body.conversationId);
      if (!c) return new Response('not found', { status: 404 });
      const updated = {
        ...c,
        annotations: { ...(c.annotations || {}), ...(body.annotations || {}) },
      };
      store.set(body.conversationId, updated);
      return new Response(JSON.stringify({ conversation: updated }), { status: 200 });
    }
    return new Response('unknown method', { status: 400 });
  }

  return { store, calls, mockFetch };
}

const CID_1 = '11111111-1111-4111-8111-111111111111';
const CID_2 = '22222222-2222-4222-8222-222222222222';

test('prefix parsing recognizes ★, //, ▸ and preserves user tags like [Auto]', () => {
  assert.equal(isPermanentTitle('★ Core Spec'), true);
  assert.equal(isPermanentTitle('  //Manual Lock'), true);
  assert.equal(isPermanentTitle('▸ Active Work'), false);
  assert.equal(stripAllPrefixes('★ ▸ // Clean Title'), 'Clean Title');
  assert.equal(stripAllPrefixes('★ [Auto] CI Pipeline'), '[Auto] CI Pipeline');
  assert.equal(stripAllPrefixes('▸ [Weekly] Sync Notes'), '[Weekly] Sync Notes');
});

test('deriveStatus & computeModePatch enforce permanent shield and toggle behavior', () => {
  const slashConv = {
    id: CID_1,
    annotations: { title: '//Pinned Forever', pinned: true, archived: false },
  };
  const st = deriveStatus(slashConv);
  assert.equal(st.mode, 'star');
  assert.equal(st.perm, true);
  assert.equal(st.slashLocked, true);

  // Archive is blocked on permanent conversations
  const blocked = computeModePatch(slashConv, 'archive', 'en');
  assert.equal(blocked.blocked, 'permanent_locked');

  // Clicking Star again toggles off and unpins
  const unstar = computeModePatch(slashConv, 'star', 'en');
  assert.equal(unstar.toggledOff, true);
  assert.deepEqual(unstar.patch, { title: 'Pinned Forever', pinned: false });

  // Active toggle
  const normalConv = {
    id: CID_2,
    annotations: { title: 'Fix login bug', pinned: false, archived: false },
  };
  const act = computeModePatch(normalConv, 'active', 'zh-CN');
  assert.equal(act.toggledOff, false);
  assert.deepEqual(act.patch, { title: '▸ Fix login bug', pinned: true, archived: false });
});

test('conv-bridge records demoting actions, persists 20-step history across restarts, and restores via undo', async () => {
  const tmp = makeTmpDir();
  const historyPath = path.join(tmp, 'history.json');
  const mock = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: '▸ Refactor auth', pinned: true, archived: false } },
    [CID_2]: { id: CID_2, annotations: { title: '★ Architecture', pinned: true, archived: false } },
  });
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok-test' };

  const bridge1 = createConvBridge({
    getEnv: () => env,
    getLocale: () => 'zh-CN',
    fetch: mock.mockFetch,
    historyPath,
  });

  // Positive pin to active/star should NOT pollute undo history
  const pinRes = await bridge1.handleRpc('set-mode', { cid: CID_1, mode: 'star' });
  assert.equal(pinRes.ok, true);
  assert.equal(pinRes.entryId, '');
  assert.equal((await bridge1.handleRpc('get-history')).history.length, 0);

  // Archive blocked while ★ permanent
  const archBlocked = await bridge1.handleRpc('set-mode', { cid: CID_1, mode: 'archive' });
  assert.equal(archBlocked.ok, false);
  assert.equal(archBlocked.blocked, 'permanent_locked');

  // Toggle star off -> recorded in history
  const toggleOff = await bridge1.handleRpc('set-mode', { cid: CID_1, mode: 'star' });
  assert.equal(toggleOff.ok, true);
  assert.equal(toggleOff.toggledOff, true);
  assert.ok(toggleOff.entryId);

  // Archive now succeeds -> recorded in history
  const archOk = await bridge1.handleRpc('set-mode', { cid: CID_1, mode: 'archive' });
  assert.equal(archOk.ok, true);
  assert.equal(archOk.status.archived, true);
  assert.ok(archOk.entryId);

  // Simulate process restart with a fresh bridge instance reading same historyPath
  const bridge2 = createConvBridge({
    getEnv: () => env,
    getLocale: () => 'en',
    fetch: mock.mockFetch,
    historyPath,
  });
  const hist = await bridge2.handleRpc('get-history');
  assert.equal(hist.ok, true);
  assert.equal(hist.history.length, 2);
  assert.equal(hist.history[0].label, getMessages('en').labelArchive);

  // Undo latest (archive) restores unarchived state
  const undone = await bridge2.handleRpc('undo', { entryId: archOk.entryId });
  assert.equal(undone.ok, true);
  assert.equal(undone.status.archived, false);
  assert.equal(undone.history[0].undone, true);

  // Ensure no DeleteConversation was ever called
  assert.equal(mock.calls.some((c) => /delete/i.test(c.method)), false);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('history is capped at MAX_HISTORY (20) entries', async () => {
  const tmp = makeTmpDir();
  const historyPath = path.join(tmp, 'history.json');
  const mock = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: 'Task', pinned: true, archived: false } },
  });
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' };
  const bridge = createConvBridge({ getEnv: () => env, fetch: mock.mockFetch, historyPath });

  for (let i = 0; i < 25; i++) {
    await bridge.handleRpc('set-mode', { cid: CID_1, mode: 'active' });
    await bridge.handleRpc('set-mode', { cid: CID_1, mode: 'normal' });
  }
  const hist = await bridge.handleRpc('get-history');
  assert.equal(hist.history.length, MAX_HISTORY);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('CDP target filtering, port file discovery, and eval serialization', () => {
  const tmp = makeTmpDir();
  const portFile = path.join(tmp, 'DevToolsActivePort');
  fs.writeFileSync(portFile, '13178\n/devtools/browser/abc\n', 'utf8');
  assert.equal(discoverActivePort({ customPortFile: portFile, env: {} }), 13178);
  assert.equal(discoverActivePort({ customPortFile: path.join(tmp, 'missing'), env: {} }), null);

  assert.equal(
    isEligibleTarget({ type: 'page', url: 'https://127.0.0.1:9000/', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:13178/1' }),
    true
  );
  assert.equal(
    isEligibleTarget({ type: 'page', url: 'plugin://agy-tidy/', title: 'AGY Tidy', webSocketDebuggerUrl: 'ws://127.0.0.1:13178/2' }),
    false
  );
  assert.equal(
    isEligibleTarget({ type: 'page', url: 'https://127.0.0.1:9000/', title: 'Antigravity', webSocketDebuggerUrl: 'ws://evil.example:13178/1' }),
    false
  );
  assert.equal(isLoopbackWsUrl('ws://127.0.0.1:13178/devtools/page/1'), true);
  assert.equal(isLoopbackWsUrl('ws://evil.example/1'), false);
  assert.equal(serializeForEval('</script>').includes('</script>'), false);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('runtime HTTP API serves panel, graceful no-debug-port status, preferences, and blocks cross-origin requests', async () => {
  const tmp = makeTmpDir();
  const mock = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: 'Test Chat', pinned: false, archived: false } },
  });
  const runtime = createAgyTidyRuntime({
    dataDir: tmp,
    getEnv: () => ({ ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' }),
    env: { AGY_TIDY_LANG: 'zh-CN' },
    fetch: mock.mockFetch,
    portFile: path.join(tmp, 'nonexistent-port-file'),
  });

  const server = runtime.createStandaloneServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    // Panel HTML renders cleanly
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const html = await htmlRes.text();
    assert.match(html, /AGY Tidy/);

    // State reports graceful no-debug-port instead of crashing
    const stRes = await fetch(`${base}/api/state`).then((r) => r.json());
    assert.equal(stRes.ok, true);
    assert.equal(stRes.preferences.locale, 'zh-CN');
    assert.equal(stRes.capsule.state, 'no-debug-port');
    assert.match(stRes.capsule.debugFlags, /--remote-debugging-port=0/);

    // Switch locale + disable topbar capsule via preferences API
    const prefRes = await fetch(`${base}/api/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locale: 'en', topbarCapsule: false }),
    }).then((r) => r.json());
    assert.equal(prefRes.ok, true);
    assert.equal(prefRes.preferences.locale, 'en');
    assert.equal(prefRes.state.capsule.state, 'disabled');

    // Cross-origin request is rejected with 403
    const evilRes = await fetch(`${base}/api/state`, {
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(evilRes.status, 403);
  } finally {
    await runtime.topbar.stop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('i18n normalization & preferences persistence', () => {
  assert.equal(normalizeLocale('zh_TW.UTF-8'), 'zh-CN');
  assert.equal(normalizeLocale('en-US'), 'en');
  assert.equal(normalizeLocale('fr-FR'), 'en');

  const tmp = makeTmpDir();
  const prefFile = path.join(tmp, 'prefs.json');
  const s1 = createPreferencesStore(prefFile, { env: { AGY_TIDY_LANG: 'en' } });
  assert.equal(s1.get().locale, 'en');
  s1.update({ locale: 'zh-CN', topbarCapsule: false });

  const s2 = createPreferencesStore(prefFile, { env: { AGY_TIDY_LANG: 'en' } });
  assert.equal(s2.get().locale, 'zh-CN');
  assert.equal(s2.get().topbarCapsule, false);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('DeleteConversation is hard-blocked at both transport and RPC layers', async () => {
  const mock = createMockConversationServer({});
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' };
  const bridge = createConvBridge({ getEnv: () => env, fetch: mock.mockFetch });

  await assert.rejects(() => bridge.callApi('DeleteConversation', { conversationId: CID_1 }), /forbidden/i);
  const rpcRes = await bridge.handleRpc('delete-conversation', { cid: CID_1 });
  assert.equal(rpcRes.ok, false);
  assert.match(rpcRes.error, /forbidden/i);
  assert.equal(mock.calls.length, 0);
});

test('corrupted history entries are ignored safely and atomic writes leave no .tmp files', async () => {
  const tmp = makeTmpDir();
  const historyPath = path.join(tmp, 'history.json');
  writeJsonAtomicSync(historyPath, [
    { id: 'bad-1', cid: 'not-a-guid' },
    { id: 'bad-2', cid: CID_1, prev: null, next: {} },
    {
      id: 'good-1',
      at: Date.now(),
      cid: CID_1,
      action: 'normal',
      labelKey: 'labelDone',
      label: 'Done',
      prev: { title: '▸ Good Task', pinned: true, archived: false },
      next: { title: 'Good Task', pinned: false, archived: false },
      undone: false,
    },
  ]);

  const files = fs.readdirSync(tmp);
  assert.equal(files.some((f) => f.endsWith('.tmp')), false);

  const mock = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: 'Good Task', pinned: false, archived: false } },
  });
  const bridge = createConvBridge({
    getEnv: () => ({ ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' }),
    fetch: mock.mockFetch,
    historyPath,
  });
  const hist = await bridge.handleRpc('get-history');
  assert.equal(hist.history.length, 1);
  assert.equal(hist.history[0].id, 'good-1');
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('topbar-injector handles enable/disable lifecycle, stale port fallback, and stop race safely', async () => {
  const uiDir = UI_DIR;
  const mock = createMockConversationServer({});
  const bridge = createConvBridge({
    getEnv: () => ({ ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' }),
    fetch: mock.mockFetch,
  });

  // 1) Stale DevToolsActivePort (ECONNREFUSED) gracefully reports no-debug-port, not error
  let enabled = true;
  const staleInjector = createTopbarInjector({
    uiDir,
    convBridge: bridge,
    getPrefs: () => ({ locale: 'en', topbarCapsule: enabled }),
    discoverPortFn: () => 59999,
    listPagesFn: async () => {
      const err = new Error('fetch failed');
      err.cause = { code: 'ECONNREFUSED' };
      throw err;
    },
  });
  await staleInjector.start();
  assert.equal(staleInjector.getHealth().state, 'no-debug-port');
  await staleInjector.stop();

  // 2) Enable awaits scan (no false yellow), disable destroys & closes WebSocket
  const fakeSessions = [];
  function makeFakeSession() {
    const sess = {
      closed: false,
      onClose: null,
      destroyed: false,
      send: async () => ({}),
      on: () => {},
      evaluate: async () => true,
      fireAndForget: async (expr) => {
        if (String(expr).includes('destroy')) sess.destroyed = true;
      },
      close() {
        this.closed = true;
      },
    };
    fakeSessions.push(sess);
    return sess;
  }

  enabled = false;
  const inj = createTopbarInjector({
    uiDir,
    convBridge: bridge,
    getPrefs: () => ({ locale: 'en', topbarCapsule: enabled }),
    discoverPortFn: () => 13178,
    listPagesFn: async () => [
      { id: 'page-1', type: 'page', url: 'https://127.0.0.1:9000/', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:13178/1' },
    ],
    connectSessionFn: async () => makeFakeSession(),
  });
  await inj.start();
  assert.equal(inj.getHealth().state, 'disabled');
  assert.equal(fakeSessions.length, 0);

  enabled = true;
  await inj.broadcastState();
  assert.equal(inj.getHealth().state, 'connected');
  assert.equal(inj.getHealth().attachedPages, 1);

  enabled = false;
  await inj.broadcastState();
  assert.equal(inj.getHealth().state, 'disabled');
  assert.equal(inj.getHealth().attachedPages, 0);
  assert.equal(fakeSessions[0].destroyed, true);
  assert.equal(fakeSessions[0].closed, true);
  await inj.stop();

  // 3) CdpSession.connect rejects non-loopback URLs
  await assert.rejects(() => CdpSession.connect('ws://evil.example:9222/page/1'), /non-loopback/i);
});

test('standalone server handles malformed URLs gracefully without crashing', async () => {
  const tmp = makeTmpDir();
  const runtime = createAgyTidyRuntime({
    dataDir: tmp,
    getEnv: () => ({}),
    portFile: path.join(tmp, 'missing'),
  });
  const server = runtime.createStandaloneServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();

  try {
    const badJson = await fetch(`http://127.0.0.1:${port}/api/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{invalid-json',
    });
    assert.equal(badJson.status, 400);

    const utf8Res = await fetch(`http://127.0.0.1:${port}/api/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locale: 'zh-CN', note: '中文多字节测试🚀' }),
    });
    assert.equal(utf8Res.status, 200);
    const data = await utf8Res.json();
    assert.equal(data.ok, true);
    assert.equal(data.preferences.locale, 'zh-CN');
  } finally {
    await runtime.topbar.stop();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('undo guards against external edits, out-of-order per-cid undo, and double undo while allowing independent cids', async () => {
  const tmp = makeTmpDir();
  const historyPath = path.join(tmp, 'history.json');
  const mock = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: '▸ Fix login', pinned: true, archived: false } },
    [CID_2]: { id: CID_2, annotations: { title: '▸ Build CLI', pinned: true, archived: false } },
  });
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' };
  const bridge = createConvBridge({ getEnv: () => env, getLocale: () => 'en', fetch: mock.mockFetch, historyPath });

  // A: CID_1 Done -> B: CID_1 Archive -> C: CID_2 Done
  const stepA = await bridge.handleRpc('set-mode', { cid: CID_1, mode: 'normal' });
  const stepB = await bridge.handleRpc('set-mode', { cid: CID_1, mode: 'archive' });
  const stepC = await bridge.handleRpc('set-mode', { cid: CID_2, mode: 'normal' });
  assert.ok(stepA.entryId && stepB.entryId && stepC.entryId);

  // Out-of-order undo on CID_1 (trying A while B is still active) is blocked
  const outOfOrder = await bridge.handleRpc('undo', { entryId: stepA.entryId });
  assert.equal(outOfOrder.ok, false);
  assert.equal(outOfOrder.conflict, 'out_of_order');

  // External manual rename on CID_2 blocks undo of C and preserves the manual title
  mock.store.set(CID_2, {
    id: CID_2,
    annotations: { title: 'Manually Renamed CLI', pinned: false, archived: false },
  });
  const conflictUndo = await bridge.handleRpc('undo', { entryId: stepC.entryId });
  assert.equal(conflictUndo.ok, false);
  assert.equal(conflictUndo.conflict, 'state_changed');
  assert.equal(mock.store.get(CID_2).annotations.title, 'Manually Renamed CLI');

  // Undoing CID_1's latest entry B succeeds even though CID_2 has a newer entry C
  const undoB = await bridge.handleRpc('undo', { entryId: stepB.entryId });
  assert.equal(undoB.ok, true);
  assert.equal(undoB.status.archived, false);

  // Double undo on B is rejected
  const doubleUndo = await bridge.handleRpc('undo', { entryId: stepB.entryId });
  assert.equal(doubleUndo.ok, false);
  assert.equal(doubleUndo.conflict, 'already_undone');

  // Now A is the newest active entry for CID_1 and can be undone cleanly
  const undoA = await bridge.handleRpc('undo', { entryId: stepA.entryId });
  assert.equal(undoA.ok, true);
  assert.equal(undoA.status.title, '▸ Fix login');
  assert.equal(undoA.status.pinned, true);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('ConversationService bridge enforces strict loopback-only ANTIGRAVITY_LS_ADDRESS', async () => {
  assert.equal(isLoopbackAddress('127.0.0.1:5387'), true);
  assert.equal(isLoopbackAddress('localhost:8080'), true);
  assert.equal(isLoopbackAddress('[::1]:5387'), true);
  assert.equal(isLoopbackAddress('evil.example:80'), false);
  assert.equal(isLoopbackAddress('127.0.0.1@evil.example:80'), false);
  assert.equal(isLoopbackAddress('127.0.0.1/path'), false);
  assert.equal(isLoopbackAddress('127.0.0.1:70000'), false);
  assert.equal(isLoopbackAddress('127.0.0.2:80'), false);

  let fetchCalls = 0;
  const bridge = createConvBridge({
    getEnv: () => ({ ANTIGRAVITY_LS_ADDRESS: 'evil.example:80', ANTIGRAVITY_CSRF_TOKEN: 'secret-tok' }),
    fetch: async () => {
      fetchCalls++;
      return new Response('{}', { status: 200 });
    },
  });

  assert.equal(bridge.isConfigured(), false);
  await assert.rejects(() => bridge.callApi('ListConversations', {}), /non-loopback/i);
  const rpcRes = await bridge.handleRpc('list-conversations');
  assert.equal(rpcRes.ok, false);
  assert.match(rpcRes.error, /non-loopback/i);
  assert.equal(fetchCalls, 0);
});

test('standalonePreview runtime isolates live LS tokens and skips CDP probe by default', async () => {
  const tmp = makeTmpDir();
  const runtime = createAgyTidyRuntime({
    dataDir: tmp,
    standalonePreview: true,
    env: {
      ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387',
      ANTIGRAVITY_CSRF_TOKEN: 'live-secret',
    },
    portFile: path.join(tmp, 'missing-port'),
  });

  try {
    const state = runtime.getStatePayload();
    assert.equal(state.apiConfigured, false);

    const setRes = await runtime.handleApi('POST', '/api/set-mode', { cid: CID_1, mode: 'archive' });
    assert.equal(setRes.data.ok, false);
    assert.equal(setRes.data.error, 'NO_LS_ENV');

    const probeRes = await runtime.handleApi('POST', '/api/probe');
    assert.equal(probeRes.status, 200);
    assert.equal(probeRes.data.capsule.state, 'no-debug-port');
  } finally {
    await runtime.topbar.stop();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('UpdateConversation empty/partial response falls back safely without blanking status', async () => {
  const tmp = makeTmpDir();
  const historyPath = path.join(tmp, 'history.json');
  const current = {
    id: CID_1,
    annotations: { title: '▸ Ship v1', pinned: true, archived: false },
    state: { updateTime: '2026-12-21T10:00:00Z' },
  };
  const bridge = createConvBridge({
    getEnv: () => ({ ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' }),
    historyPath,
    fetch: async (url, init = {}) => {
      const method = new URL(url).pathname.split('/').pop();
      const body = init.body ? JSON.parse(init.body) : {};
      if (method === 'GetConversation') {
        return new Response(JSON.stringify({ conversation: current }), { status: 200 });
      }
      if (method === 'UpdateConversation') {
        current.annotations = { ...current.annotations, ...(body.annotations || {}) };
        // Simulate minimal server response omitting conversation payload
        return new Response(JSON.stringify({}), { status: 200 });
      }
      return new Response('err', { status: 400 });
    },
  });

  const doneRes = await bridge.handleRpc('set-mode', { cid: CID_1, mode: 'normal' });
  assert.equal(doneRes.ok, true);
  assert.equal(doneRes.status.cid, CID_1);
  assert.equal(doneRes.status.title, 'Ship v1');
  assert.equal(doneRes.status.pinned, false);

  const undoRes = await bridge.handleRpc('undo', { entryId: doneRes.entryId });
  assert.equal(undoRes.ok, true);
  assert.equal(undoRes.status.cid, CID_1);
  assert.equal(undoRes.status.title, '▸ Ship v1');
  assert.equal(undoRes.status.pinned, true);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('overridePort enforces <= 65535 and preferences write failure surfaces error instead of silent success', async () => {
  const tmp = makeTmpDir();
  const missingPortFile = path.join(tmp, 'missing-port');
  assert.equal(discoverActivePort({ overridePort: 70000, customPortFile: missingPortFile, env: {} }), null);
  assert.equal(discoverActivePort({ overridePort: 0, customPortFile: missingPortFile, env: {} }), null);
  assert.equal(discoverActivePort({ overridePort: 65535, customPortFile: missingPortFile, env: {} }), 65535);

  // Force preferences.json write failure by pre-creating a directory at that exact path
  const blockedPrefsPath = path.join(tmp, 'preferences.json');
  fs.mkdirSync(blockedPrefsPath);
  const logs = [];
  const store = createPreferencesStore(blockedPrefsPath, {
    env: { AGY_TIDY_LANG: 'en' },
    log: (m) => logs.push(m),
  });
  assert.throws(() => store.update({ locale: 'zh-CN' }));
  assert.equal(store.get().locale, 'en');
  assert.ok(logs.some((l) => /failed to save preferences/i.test(l)));

  const runtime = createAgyTidyRuntime({
    dataDir: tmp,
    env: { AGY_TIDY_LANG: 'en' },
    portFile: missingPortFile,
  });
  const apiRes = await runtime.handleApi('POST', '/api/preferences', { locale: 'zh-CN' });
  assert.equal(apiRes.status, 500);
  assert.equal(apiRes.data.ok, false);
  assert.ok(apiRes.data.error);

  await runtime.topbar.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('topbar hover gear button sits on the left edge and toggles AGY Tidy aux pane cleanly', () => {
  const topbarJs = fs.readFileSync(path.join(UI_DIR, 'topbar.js'), 'utf8');
  const topbarCss = fs.readFileSync(path.join(UI_DIR, 'topbar.css'), 'utf8');
  assert.match(topbarCss, /\.agyt-settings\{[^}]*width:0/);
  assert.match(topbarCss, /\.agyt-pill:hover \.agyt-settings/);

  function createFakeEl(tag) {
    const el = {
      tagName: tag.toUpperCase(),
      id: '',
      className: '',
      style: {},
      attrs: new Map(),
      children: [],
      listeners: new Map(),
      parentElement: null,
      textContent: '',
      innerHTML: '',
      title: '',
      isConnected: false,
      setAttribute(k, v) { this.attrs.set(k, String(v)); },
      getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
      removeAttribute(k) { this.attrs.delete(k); },
      appendChild(child) {
        child.parentElement = this;
        child.isConnected = this.isConnected;
        this.children.push(child);
        return child;
      },
      append(...nodes) { for (const n of nodes) this.appendChild(n); },
      addEventListener(ev, fn) {
        if (!this.listeners.has(ev)) this.listeners.set(ev, []);
        this.listeners.get(ev).push(fn);
      },
      removeEventListener() {},
      contains(target) {
        if (target === this) return true;
        return this.children.some((c) => c.contains?.(target));
      },
      remove() {
        this.isConnected = false;
        if (this.parentElement) {
          this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
          this.parentElement = null;
        }
      },
      getBoundingClientRect() { return { top: 11, left: 1200, width: 28, height: 28 }; },
      click() {
        for (const fn of this.listeners.get('click') || []) fn({ stopPropagation() {}, target: this });
      },
    };
    return el;
  }

  const dispatched = [];
  const state = {
    sidePanel: { conversationPanes: {} },
    sidePanelV2: { conversationPanes: {} },
  };
  const fakeStore = {
    getState: () => state,
    dispatch(action) {
      dispatched.push(action);
      if (action.type === 'sidePanelV2/setContent') {
        const cid = action.payload.panelScope.cascadeId;
        state.sidePanelV2.conversationPanes[cid] = {
          activeTabId: action.payload.tabId,
          tabs: [{ id: action.payload.tabId, content: action.payload.content }],
        };
      } else if (action.type === 'sidePanel/setSidePanelOpen') {
        const cid = action.payload.panelScope.cascadeId;
        state.sidePanel.conversationPanes[cid] = { isPaneOpen: action.payload.isOpen };
      }
    },
  };
  const fakeExt = {
    provider: {
      getState: () => [
        {
          sidecarId: 'agy-tidy/panel',
          baseUrl: 'http://localhost:6559?token=tok123',
          config: {
            displayName: 'AGY Tidy',
            uiConfig: {
              displayName: 'AGY Tidy',
              views: [{ path: '/', entrypoint: 1, title: 'AGY Tidy' }],
            },
          },
        },
      ],
    },
    resolveSidecarUrl: (baseUrl, p) => `plugin://agy-tidy--panel-6558${p}?token=tok123`,
  };

  const convView = createFakeEl('div');
  convView.setAttribute('data-testid', 'conversation-view');
  convView.setAttribute('data-cascade-id', CID_1);

  const moreBtn = createFakeEl('button');
  moreBtn.setAttribute('data-testid', 'titlebar-more-actions');

  const auxBtn = createFakeEl('button');
  auxBtn.setAttribute('data-testid', 'toggle-aux-sidebar');
  auxBtn.__reactFiber$test = {
    memoizedProps: {},
    return: {
      memoizedProps: { value: { get: (k) => (k === 'extensibility' ? fakeExt : null) } },
      return: {
        memoizedProps: { value: { store: fakeStore } },
        return: null,
      },
    },
  };

  const head = createFakeEl('head');
  head.isConnected = true;
  const body = createFakeEl('body');
  body.isConnected = true;
  const docEl = createFakeEl('html');
  docEl.classList = { contains: () => false };

  const fakeDocument = {
    head,
    body,
    documentElement: docEl,
    title: 'Test',
    createElement: createFakeEl,
    getElementById(id) {
      return [...head.children, ...body.children].find((c) => c.id === id) || null;
    },
    querySelector(sel) {
      if (sel === '[data-testid="conversation-view"]') return convView;
      if (sel === '[data-testid="titlebar-more-actions"]') return moreBtn;
      if (sel === '[data-testid="toggle-aux-sidebar"]') return auxBtn;
      return null;
    },
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    document: fakeDocument,
    innerWidth: 1440,
    location: { pathname: `/c/${CID_1}` },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    addEventListener() {},
    removeEventListener() {},
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout,
    clearTimeout,
    URL,
    Promise,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(topbarJs, sandbox);

  sandbox.__agyTidyTopbar.init({
    enabled: true,
    locale: 'zh-CN',
    messages: getMessages('zh-CN'),
    css: topbarCss,
  });

  const root = fakeDocument.getElementById('agy-tidy-topbar');
  assert.ok(root);
  const pill = root.children[0];
  const gearBtn = pill.children[0];
  assert.equal(gearBtn.className, 'agyt-btn agyt-settings');
  assert.equal(gearBtn.title, getMessages('zh-CN').tipSettings);
  assert.match(gearBtn.innerHTML, /<svg /);

  // First click opens side panel with AGY Tidy sidecarView
  gearBtn.click();
  assert.equal(dispatched.length, 2);
  assert.equal(dispatched[0].type, 'sidePanelV2/setContent');
  assert.equal(dispatched[0].payload.tabId, 'sidecar__agy-tidy/panel__/');
  assert.equal(dispatched[0].payload.content.sidecarView.url, 'plugin://agy-tidy--panel-6558/?token=tok123');
  assert.equal(dispatched[1].type, 'sidePanel/setSidePanelOpen');
  assert.equal(dispatched[1].payload.isOpen, true);

  // Second click toggles closed when AGY Tidy is already active & open
  gearBtn.click();
  assert.equal(dispatched.length, 3);
  assert.equal(dispatched[2].type, 'sidePanel/setSidePanelOpen');
  assert.equal(dispatched[2].payload.isOpen, false);

  // When pane is open on another tab, clicking switches back to AGY Tidy
  state.sidePanel.conversationPanes[CID_1] = { isPaneOpen: true };
  state.sidePanelV2.conversationPanes[CID_1] = { activeTabId: 'file__other', tabs: [] };
  gearBtn.click();
  assert.equal(dispatched.length, 5);
  assert.equal(dispatched[3].type, 'sidePanelV2/setContent');
  assert.equal(dispatched[4].type, 'sidePanel/setSidePanelOpen');
  assert.equal(dispatched[4].payload.isOpen, true);

  // Graceful fallback when host Fiber handles are absent
  delete auxBtn.__reactFiber$test;
  gearBtn.click();
  const toastEl = root.children[2];
  assert.equal(toastEl.getAttribute('data-show'), '1');
  assert.equal(toastEl.getAttribute('data-warn'), '1');

  sandbox.__agyTidyTopbar.destroy();
});

test('autoSortPinned preference persists, normalizes invalid values, and keeps headless CDP alive when capsule is hidden', async () => {
  const tmp = makeTmpDir();
  const prefFile = path.join(tmp, 'prefs.json');
  const s1 = createPreferencesStore(prefFile, { env: { AGY_TIDY_LANG: 'zh-CN' } });
  assert.equal(s1.get().autoSortPinned, 'off');

  s1.update({ autoSortPinned: 'star-first' });
  assert.equal(s1.get().autoSortPinned, 'star-first');
  s1.update({ autoSortPinned: 'bogus-mode' });
  assert.equal(s1.get().autoSortPinned, 'off');
  s1.update({ autoSortPinned: 'active-first', topbarCapsule: false });

  const s2 = createPreferencesStore(prefFile, { env: { AGY_TIDY_LANG: 'en' } });
  assert.equal(s2.get().autoSortPinned, 'active-first');
  assert.equal(s2.get().topbarCapsule, false);

  // Verify topbar-injector stays attached in headless mode when topbarCapsule=false and autoSortPinned!=off
  const uiDir = UI_DIR;
  const mock = createMockConversationServer({});
  const bridge = createConvBridge({
    getEnv: () => ({ ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' }),
    fetch: mock.mockFetch,
  });
  let prefsState = { locale: 'zh-CN', topbarCapsule: false, autoSortPinned: 'star-first' };
  const sentExprs = [];
  let closed = false;
  const inj = createTopbarInjector({
    uiDir,
    convBridge: bridge,
    getPrefs: () => prefsState,
    discoverPortFn: () => 13178,
    listPagesFn: async () => [
      { id: 'p1', type: 'page', url: 'https://127.0.0.1:9000/', title: 'Antigravity', webSocketDebuggerUrl: 'ws://127.0.0.1:13178/1' },
    ],
    connectSessionFn: async () => ({
      closed: false,
      onClose: null,
      send: async () => ({}),
      on: () => {},
      evaluate: async () => true,
      fireAndForget: async (expr) => { sentExprs.push(String(expr)); },
      close() { this.closed = true; closed = true; },
    }),
  });
  await inj.start();
  assert.equal(inj.getHealth().state, 'disabled');
  assert.equal(inj.getHealth().cdpConnected, true);
  assert.equal(inj.getHealth().attachedPages, 1);

  await inj.notifyExternalChange({ triggerSort: true, mutatedStatus: { cid: CID_1, pinned: true, title: '★ Test' }, promoted: true });
  assert.ok(sentExprs.some((e) => e.includes('refresh') && e.includes('triggerSort')));

  // Turning both off detaches cleanly
  prefsState = { locale: 'zh-CN', topbarCapsule: false, autoSortPinned: 'off' };
  await inj.broadcastState();
  assert.equal(inj.getHealth().cdpConnected, false);
  assert.equal(closed, true);

  await inj.stop();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('topbar reorderPinned groups ★/▸ in both modes, promotes mutated item, switches sort to custom, and works headlessly', () => {
  const topbarJs = fs.readFileSync(path.join(UI_DIR, 'topbar.js'), 'utf8');
  const topbarCss = fs.readFileSync(path.join(UI_DIR, 'topbar.css'), 'utf8');

  const CID_STAR_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1';
  const CID_STAR_2 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2';
  const CID_ACT_1 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1';
  const CID_ACT_2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2';
  const CID_OTHER = 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1';
  const CID_ARCHIVED = 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1';

  let persistedOrder = [CID_ACT_1, CID_STAR_1, CID_OTHER, CID_ACT_2, CID_STAR_2, CID_ARCHIVED];
  let persistedSort = 'last_updated';
  let orderWrites = 0;
  let sortWrites = 0;

  const setPinnedOrder = (updater) => {
    const next = typeof updater === 'function' ? updater(persistedOrder) : updater;
    if (!Object.is(next, persistedOrder)) {
      persistedOrder = next;
      orderWrites++;
    }
  };
  const setPinnedSortMode = (updater) => {
    const next = typeof updater === 'function' ? updater(persistedSort) : updater;
    if (!Object.is(next, persistedSort)) {
      persistedSort = next;
      sortWrites++;
    }
  };

  const summaries = {
    [CID_ACT_1]: { annotations: { title: '▸ Task 1', pinned: true, archived: false }, lastModifiedTime: { seconds: 300 } },
    [CID_STAR_1]: { annotations: { title: '★ Spec 1', pinned: true, archived: false }, lastModifiedTime: { seconds: 200 } },
    [CID_OTHER]: { annotations: { title: 'Native Pin', pinned: true, archived: false }, lastModifiedTime: { seconds: 150 } },
    [CID_ACT_2]: { annotations: { title: '▸ Task 2', pinned: true, archived: false }, lastModifiedTime: { seconds: 100 } },
    [CID_STAR_2]: { annotations: { title: '//Locked 2', pinned: true, archived: false }, lastModifiedTime: { seconds: 50 } },
    [CID_ARCHIVED]: { annotations: { title: '★ Archived Pin', pinned: true, archived: true }, lastModifiedTime: { seconds: 400 } },
  };

  const fakeStore = {
    getState: () => ({ trajectorySummaries: { summaries, hasLoadedInitialSummaries: true } }),
    dispatch: () => {},
  };

  const sidebarListEl = {
    __reactFiber$test: {
      memoizedState: {
        memoizedState: [setPinnedOrder, [true, 'pinned_conversations_order', {}, {}, {}, {}]],
        next: {
          memoizedState: [setPinnedSortMode, [true, 'pinned_conversations_sort', {}, {}, {}, {}]],
          next: null,
        },
      },
      return: {
        memoizedProps: { value: { store: fakeStore } },
        return: null,
      },
    },
  };

  const bodyChildren = [];
  const fakeDocument = {
    head: { children: [], appendChild() {} },
    body: {
      isConnected: true,
      children: bodyChildren,
      appendChild(c) { bodyChildren.push(c); return c; },
    },
    documentElement: { classList: { contains: () => false } },
    title: 'Test',
    createElement: (tag) => ({ tagName: tag, style: {}, setAttribute() {}, removeAttribute() {}, append() {}, appendChild() {}, addEventListener() {}, remove() {} }),
    getElementById: () => null,
    querySelector: (sel) => (sel === '[data-testid="conversation-list-sidebar"]' ? sidebarListEl : null),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  const sandbox = {
    document: fakeDocument,
    innerWidth: 1440,
    location: { pathname: '/' },
    performance: { now: () => 0 },
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => {},
    addEventListener() {},
    removeEventListener() {},
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout,
    clearTimeout,
    URL,
    Promise,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(topbarJs, sandbox);

  // Headless mode: showCapsule=false, autoSortPinned='star-first', triggerSort=true
  sandbox.__agyTidyTopbar.init({
    enabled: true,
    showCapsule: false,
    autoSortPinned: 'star-first',
    triggerSort: true,
    locale: 'zh-CN',
    messages: getMessages('zh-CN'),
    css: topbarCss,
  });

  // Capsule DOM must NOT be mounted in headless mode
  assert.equal(bodyChildren.length, 0);
  // Sort mode switched from last_updated -> custom
  assert.equal(persistedSort, 'custom');
  assert.equal(sortWrites, 1);
  // ★ & // first (preserving relative order), then ▸, then other; archived excluded
  assert.deepEqual([...persistedOrder], [CID_STAR_1, CID_STAR_2, CID_ACT_1, CID_ACT_2, CID_OTHER]);
  assert.equal(orderWrites, 1);

  // Re-running with no changes is a strict no-op
  sandbox.__agyTidyTopbar.reorderPinned();
  assert.equal(orderWrites, 1);
  assert.equal(sortWrites, 1);

  // Promoting CID_ACT_2 -> ★ places it at the top of the ★ group even before Redux summaries update
  sandbox.__agyTidyTopbar.refresh({
    triggerSort: true,
    promoted: true,
    mutatedStatus: { cid: CID_ACT_2, title: '★ Task 2', pinned: true, archived: false, mode: 'star' },
  });
  assert.deepEqual([...persistedOrder], [CID_ACT_2, CID_STAR_1, CID_STAR_2, CID_ACT_1, CID_OTHER]);

  // Switching to active-first puts ▸ above ★ (keeping summaries state updated)
  summaries[CID_ACT_2].annotations.title = '★ Task 2';
  sandbox.__agyTidyTopbar.applyState({
    enabled: true,
    showCapsule: false,
    autoSortPinned: 'active-first',
    triggerSort: true,
  });
  assert.deepEqual([...persistedOrder], [CID_ACT_1, CID_ACT_2, CID_STAR_1, CID_STAR_2, CID_OTHER]);

  sandbox.__agyTidyTopbar.destroy();
});

test('H1/M1/M2/L1/L2: permanent demotion & unarchive are undoable, unpinned ★ consistent, prefix-only titles clean, list deduped', async () => {
  const tmp = makeTmpDir();
  const CID_3 = '33333333-3333-4333-8333-333333333333';
  const mock = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: '//Locked Spec', pinned: true, archived: false } },
    [CID_2]: { id: CID_2, annotations: { title: '★ Unpinned Star', pinned: false, archived: false } },
    [CID_3]: { id: CID_3, annotations: { title: 'Old Archived', pinned: false, archived: true } },
  });
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' };
  const bridge = createConvBridge({ getEnv: () => env, getLocale: () => 'zh-CN', fetch: mock.mockFetch, historyPath: path.join(tmp, 'h.json') });

  // M1: ★ without pinned=true reports mode='normal' (not falsely highlighted as pinned star)
  const stUnpinned = deriveStatus(mock.store.get(CID_2));
  assert.equal(stUnpinned.mode, 'normal');
  assert.equal(stUnpinned.perm, true);

  // M2: prefix-only titles strip cleanly instead of sticking or stacking
  assert.equal(computeModePatch({ id: CID_1, annotations: { title: '★', pinned: true } }, 'normal', 'en').patch.title, '');
  assert.equal(computeModePatch({ id: CID_1, annotations: { title: '▸', pinned: false } }, 'star', 'en').patch.title, '★ Untitled conversation');

  // H1: demoting //Locked -> active IS recorded and undoable
  const demote = await bridge.handleRpc('set-mode', { cid: CID_1, mode: 'active' });
  assert.equal(demote.ok, true);
  assert.ok(demote.entryId);
  const undoDemote = await bridge.handleRpc('undo', { entryId: demote.entryId });
  assert.equal(undoDemote.ok, true);
  assert.equal(undoDemote.status.title, '//Locked Spec');
  assert.equal(undoDemote.status.slashLocked, true);

  // L2 + H1: restoring archived -> normal uses labelRestore and wasArchived=true
  const restore = await bridge.handleRpc('set-mode', { cid: CID_3, mode: 'normal' });
  assert.equal(restore.ok, true);
  assert.equal(restore.wasArchived, true);
  assert.ok(restore.entryId);
  assert.equal(restore.history[0].label, getMessages('zh-CN').labelRestore);

  // L1: listConversations deduplicates shifting pages
  let pageCall = 0;
  const dedupeBridge = createConvBridge({
    getEnv: () => env,
    fetch: async () => {
      pageCall++;
      if (pageCall === 1) {
        return new Response(JSON.stringify({ conversations: [{ id: CID_1, annotations: { title: 'A' } }], nextPageToken: 'p2' }));
      }
      return new Response(JSON.stringify({ conversations: [{ id: CID_1, annotations: { title: 'A' } }, { id: CID_2, annotations: { title: 'B' } }], nextPageToken: '' }));
    },
  });
  const listed = await dedupeBridge.handleRpc('list-conversations');
  assert.equal(listed.ok, true);
  assert.equal(listed.conversations.length, 2);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('H2: per-cid serialization prevents concurrent set-mode and double-undo races', async () => {
  const tmp = makeTmpDir();
  const base = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: '▸ Race Chat', pinned: true, archived: false } },
  });
  const delayedFetch = async (url, init) => {
    await new Promise((r) => setTimeout(r, 15));
    return base.mockFetch(url, init);
  };
  const bridge = createConvBridge({
    getEnv: () => ({ ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' }),
    fetch: delayedFetch,
    historyPath: path.join(tmp, 'h.json'),
  });

  const [r1, r2] = await Promise.all([
    bridge.handleRpc('set-mode', { cid: CID_1, mode: 'normal' }),
    bridge.handleRpc('set-mode', { cid: CID_1, mode: 'archive' }),
  ]);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  const hist = (await bridge.handleRpc('get-history')).history;
  assert.equal(hist.length, 2);
  // Serialized: second entry's prev matches first entry's next!
  assert.equal(hist[0].prev.pinned, false);
  assert.equal(hist[1].prev.pinned, true);

  // Concurrent undo on same entry: only one succeeds, second gets already_undone
  const [u1, u2] = await Promise.all([
    bridge.handleRpc('undo', { entryId: hist[0].id }),
    bridge.handleRpc('undo', { entryId: hist[0].id }),
  ]);
  assert.equal([u1.ok, u2.ok].filter(Boolean).length, 1);
  assert.equal([u1.conflict, u2.conflict].includes('already_undone'), true);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Features 2, 3, 5: running flag, inline rename preserving prefix, and batch tidy with atomic compound undo', async () => {
  const tmp = makeTmpDir();
  const CID_3 = '33333333-3333-4333-8333-333333333333';
  const mock = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: '★ Keep Forever', pinned: true, archived: false }, state: { runState: 'RUN_STATE_IDLE' } },
    [CID_2]: { id: CID_2, annotations: { title: '▸ Active Work', pinned: true, archived: false }, state: { runState: 'RUN_STATE_RUNNING' } },
    [CID_3]: { id: CID_3, annotations: { title: 'One-off Question', pinned: false, archived: false }, state: { runState: 'RUN_STATE_IDLE' } },
  });
  const env = { ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' };
  const bridge = createConvBridge({ getEnv: () => env, getLocale: () => 'en', fetch: mock.mockFetch, historyPath: path.join(tmp, 'h.json') });

  // Feature 2: deriveStatus exposes isRunning
  assert.equal(deriveStatus(mock.store.get(CID_2)).isRunning, true);
  assert.equal(deriveStatus(mock.store.get(CID_1)).isRunning, false);

  // Feature 5: rename preserves ★ and ▸ prefixes and is undoable
  const ren = await bridge.handleRpc('rename', { cid: CID_1, title: 'New Spec Name' });
  assert.equal(ren.ok, true);
  assert.equal(ren.status.title, '★ New Spec Name');
  assert.ok(ren.entryId);
  const undoRen = await bridge.handleRpc('undo', { entryId: ren.entryId });
  assert.equal(undoRen.ok, true);
  assert.equal(undoRen.status.title, '★ Keep Forever');

  // Feature 3: batch archive skips ★ permanent, archives CID_2 & CID_3 as ONE atomic undo entry
  const batchRes = await bridge.handleRpc('batch-set-mode', { cids: [CID_1, CID_2, CID_3], mode: 'archive' });
  assert.equal(batchRes.ok, true);
  assert.equal(batchRes.count, 2);
  assert.equal(batchRes.skippedPermanent, 1);
  assert.ok(batchRes.entryId);
  assert.equal(mock.store.get(CID_1).annotations.archived, false);
  assert.equal(mock.store.get(CID_2).annotations.archived, true);
  assert.equal(mock.store.get(CID_3).annotations.archived, true);

  // Single undo restores BOTH CID_2 and CID_3 atomically
  const undoBatch = await bridge.handleRpc('undo', { entryId: batchRes.entryId });
  assert.equal(undoBatch.ok, true);
  assert.equal(undoBatch.isBatch, true);
  assert.equal(undoBatch.restoredCount, 2);
  assert.equal(mock.store.get(CID_2).annotations.title, '▸ Active Work');
  assert.equal(mock.store.get(CID_2).annotations.pinned, true);
  assert.equal(mock.store.get(CID_3).annotations.archived, false);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test('H4/M7/M8/L6/L7/L8: strict CDP port & target filter, scan coalescing, waiting-page, script error logging, multi-window sync, HTTP 413/HEAD/Host, log tail', async () => {
  const tmp = makeTmpDir();
  const validPortFile = path.join(tmp, 'DevToolsActivePort');
  fs.writeFileSync(validPortFile, '13178\n/devtools/browser/x\n', 'utf8');

  // L6: strict port parsing rejects garbage and invalid explicit overridePort does not fall through
  assert.equal(discoverActivePort({ customPortFile: path.join(tmp, 'missing'), env: { AGY_CDP_PORT: '9222evil' } }), null);
  assert.equal(discoverActivePort({ overridePort: 70000, customPortFile: validPortFile, env: {} }), null);

  // M8: isEligibleTarget accepts /c/<guid> chat title & https://localhost, rejects unrelated http://localhost/blog
  const baseWs = 'ws://127.0.0.1:13178/devtools/page/1';
  assert.equal(isEligibleTarget({ type: 'page', url: `https://127.0.0.1:9000/c/${CID_1}`, title: '★ Custom Chat Title', webSocketDebuggerUrl: baseWs }), true);
  assert.equal(isEligibleTarget({ type: 'page', url: 'https://localhost:9000/', title: 'localhost:9000', webSocketDebuggerUrl: baseWs }), true);
  assert.equal(isEligibleTarget({ type: 'page', url: 'http://localhost:3000/blog', title: 'Antigravity Physics Notes', webSocketDebuggerUrl: baseWs }), false);

  // H4 + L7 + M8: scan coalescing + waiting-page + inject error logging
  const mock = createMockConversationServer({
    [CID_1]: { id: CID_1, annotations: { title: '▸ Task', pinned: true, archived: false } },
  });
  const bridge = createConvBridge({
    getEnv: () => ({ ANTIGRAVITY_LS_ADDRESS: '127.0.0.1:5387', ANTIGRAVITY_CSRF_TOKEN: 'tok' }),
    fetch: mock.mockFetch,
  });

  // waiting-page when port responds with 0 eligible pages
  const waitInj = createTopbarInjector({
    uiDir: UI_DIR,
    convBridge: bridge,
    getPrefs: () => ({ locale: 'en', topbarCapsule: true, autoSortPinned: 'off' }),
    discoverPortFn: () => 13178,
    listPagesFn: async () => [],
  });
  await waitInj.start();
  assert.equal(waitInj.getHealth().state, 'waiting-page');
  await waitInj.stop();

  // scan coalescing during broadcastState({ triggerSort: true })
  let releasePages;
  const gate = new Promise((r) => { releasePages = r; });
  let prefs = { locale: 'en', topbarCapsule: true, autoSortPinned: 'off' };
  const evals = [];
  const raceInj = createTopbarInjector({
    uiDir: UI_DIR,
    convBridge: bridge,
    getPrefs: () => prefs,
    discoverPortFn: () => 13178,
    listPagesFn: async () => {
      await gate;
      return [{ id: 'p1', type: 'page', url: 'https://127.0.0.1:9000/', title: 'Antigravity', webSocketDebuggerUrl: baseWs }];
    },
    connectSessionFn: async () => ({
      closed: false, onClose: null, send: async () => ({}), on: () => {},
      evaluate: async (expr) => { evals.push(String(expr)); return true; },
      fireAndForget: async () => {},
      close() { this.closed = true; },
    }),
  });
  const pStart = raceInj.start();
  await new Promise((r) => setTimeout(r, 10));
  prefs = { locale: 'en', topbarCapsule: true, autoSortPinned: 'star-first' };
  const pBcast = raceInj.broadcastState({ triggerSort: true });
  releasePages();
  const [bcastRes] = await Promise.all([pBcast, pStart]);
  assert.equal(raceInj.getHealth().state, 'connected');
  assert.equal(bcastRes.sorted, true);
  assert.equal(evals.some((e) => e.includes('reorderPinned')), true);
  await raceInj.stop();

  // M8: injectPage logs and flags script init failure instead of reporting green connected
  const errLogs = [];
  const errInj = createTopbarInjector({
    uiDir: UI_DIR,
    convBridge: bridge,
    getPrefs: () => ({ locale: 'en', topbarCapsule: true, autoSortPinned: 'off' }),
    log: (m) => errLogs.push(m),
    discoverPortFn: () => 13178,
    listPagesFn: async () => [{ id: 'p1', type: 'page', url: 'https://127.0.0.1:9000/', title: 'Antigravity', webSocketDebuggerUrl: baseWs }],
    connectSessionFn: async () => ({
      closed: false, onClose: null, send: async () => ({}), on: () => {},
      evaluate: async (expr) => (expr.includes('getComputedStyle') ? { sans: '', mono: '' } : { ok: false, error: 'SimulatedInitCrash' }),
      fireAndForget: async () => {},
      close() { this.closed = true; },
    }),
  });
  await errInj.start();
  assert.equal(errInj.getHealth().state, 'error');
  assert.equal(errLogs.some((l) => l.includes('SimulatedInitCrash')), true);
  await errInj.stop();

  // L8: HTTP 413 payload_too_large, HEAD /, and log tail retention (>256KB)
  const logPath = path.join(tmp, 'agy-tidy.log');
  fs.writeFileSync(logPath, 'old-line\n'.repeat(35000), 'utf8'); // >300KB
  const runtime = createAgyTidyRuntime({ dataDir: tmp, getEnv: () => ({}), portFile: path.join(tmp, 'missing') });
  runtime.log('latest-diagnostic-line');
  const logSizeAfter = fs.statSync(logPath).size;
  assert.ok(logSizeAfter > 50000 && logSizeAfter < 80000);

  const server = runtime.createStandaloneServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  try {
    const headRes = await fetch(`http://127.0.0.1:${port}/`, { method: 'HEAD' });
    assert.equal(headRes.status, 200);
    const bigRes = await fetch(`http://127.0.0.1:${port}/api/preferences`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pad: 'x'.repeat(40000) }),
    });
    assert.equal(bigRes.status, 413);
    const bigData = await bigRes.json();
    assert.equal(bigData.error, 'payload_too_large');
  } finally {
    await runtime.topbar.stop();
    await new Promise((r) => server.close(r));
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('Feature 1 & topbar hardening: focusConversation clicks sidebar row, ISO timestamps sort properly, destroy->init keeps RPC alive, MO throttled', async () => {
  const topbarJs = fs.readFileSync(path.join(UI_DIR, 'topbar.js'), 'utf8');
  const topbarCss = fs.readFileSync(path.join(UI_DIR, 'topbar.css'), 'utf8');
  const CID_3 = '33333333-3333-4333-8333-333333333333';
  let clickedTarget = '';
  let qsCalls = 0;
  let moCb = null;
  let pinnedOrder = [];

  const makeEl = (tag) => ({
    tagName: tag.toUpperCase(), id: '', className: '', style: {}, textContent: '', innerHTML: '', title: '',
    attrs: new Map(), children: [], listeners: new Map(), parentElement: null, isConnected: false,
    setAttribute(k, v) { this.attrs.set(k, String(v)); },
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; },
    removeAttribute(k) { this.attrs.delete(k); },
    appendChild(c) { c.parentElement = this; c.isConnected = this.isConnected; this.children.push(c); return c; },
    append(...ns) { for (const n of ns) this.appendChild(n); },
    addEventListener(ev, fn) { if (!this.listeners.has(ev)) this.listeners.set(ev, []); this.listeners.get(ev).push(fn); },
    removeEventListener() {},
    contains(t) { return t === this || this.children.some((c) => c.contains?.(t)); },
    remove() { this.isConnected = false; },
    getBoundingClientRect() { return { top: 10, left: 1000, width: 28, height: 28 }; },
    click() { if (this.getAttribute('data-cascade-id')) clickedTarget = this.getAttribute('data-cascade-id'); },
  });

  const head = makeEl('head'); head.isConnected = true;
  const body = makeEl('body'); body.isConnected = true;
  const docEl = makeEl('html'); docEl.classList = { contains: () => false };
  const rootApp = makeEl('div'); rootApp.id = 'root';
  const convView = makeEl('div'); convView.setAttribute('data-cascade-id', CID_1);
  const moreBtn = makeEl('button');
  const targetRow = makeEl('div'); targetRow.setAttribute('data-cascade-id', CID_2);

  const fakeStore = {
    getState: () => ({
      trajectorySummaries: {
        summaries: {
          [CID_2]: { annotations: { title: '★ Older', pinned: true, archived: false }, lastModifiedTime: '2026-12-01T00:00:00Z' },
          [CID_3]: { annotations: { title: '★ Newer', pinned: true, archived: false }, lastModifiedTime: '2026-12-25T00:00:00Z' },
        },
      },
    }),
    dispatch: () => {},
  };
  const sidebarEl = makeEl('div');
  sidebarEl.__reactFiber$t = {
    memoizedState: { memoizedState: [(u) => { pinnedOrder = typeof u === 'function' ? u(pinnedOrder) : u; }, [true, 'pinned_conversations_order']], next: null },
    return: { memoizedProps: { value: { store: fakeStore } }, return: null },
  };
  const fakeDoc = {
    head, body, documentElement: docEl, title: 'Test', createElement: makeEl,
    getElementById: (id) => (id === 'root' ? rootApp : [...head.children, ...body.children].find((c) => c.id === id) || null),
    querySelector(sel) {
      qsCalls++;
      if (sel === '[data-testid="conversation-view"]') return convView;
      if (sel === '[data-testid="titlebar-more-actions"]') return moreBtn;
      if (sel === '[data-testid="conversation-list-sidebar"]') return sidebarEl;
      return null;
    },
    querySelectorAll: (sel) => (sel === '[data-testid="conversation-row-sidebar"]' ? [targetRow] : []),
    addEventListener() {}, removeEventListener() {},
  };
  const sandbox = {
    document: fakeDoc, innerWidth: 1280, location: { pathname: `/c/${CID_1}` },
    performance: { now: () => 0 }, requestAnimationFrame: () => 0, cancelAnimationFrame: () => {},
    addEventListener() {}, removeEventListener() {},
    MutationObserver: class { constructor(cb) { this.cb = cb; } observe(t) { if (t === rootApp) moCb = this.cb; } disconnect() {} },
    setTimeout, clearTimeout, URL, Promise, Date, Number, String, Array, Map, Set, Math, Boolean, JSON,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(topbarJs, sandbox);
  sandbox.__agyTidyTopbar.init({ enabled: true, showCapsule: true, autoSortPinned: 'star-first', locale: 'en', messages: getMessages('en'), css: topbarCss });

  // Feature 1: focusConversation clicks matching sidebar row
  const focusRes = await sandbox.__agyTidyTopbar.focusConversation(CID_2);
  assert.equal(focusRes.ok, true);
  assert.equal(focusRes.via, 'sidebar-click');
  assert.equal(clickedTarget, CID_2);

  // L5: ISO timestamp sorts newer CID_3 before older CID_2
  sandbox.__agyTidyTopbar.reorderPinned();
  assert.deepEqual([...pinnedOrder], [CID_3, CID_2]);

  // M3: wait for initial 60ms sync to settle, then 100 rapid MO mutations coalesce to <= 3 querySelector calls (down from 300-500!)
  await new Promise((r) => setTimeout(r, 80));
  const q0 = qsCalls;
  for (let i = 0; i < 100; i++) moCb([]);
  await new Promise((r) => setTimeout(r, 90));
  assert.ok(qsCalls - q0 <= 3, `Expected throttled querySelector <= 3, got ${qsCalls - q0}`);

  // L5: destroy() followed by init() restores __agyTidyConvResolve
  sandbox.__agyTidyTopbar.destroy();
  assert.equal(sandbox.__agyTidyConvResolve, undefined);
  sandbox.__agyTidyTopbar.init({ enabled: true, showCapsule: true, locale: 'en', messages: getMessages('en'), css: topbarCss });
  assert.equal(typeof sandbox.__agyTidyConvResolve, 'function');
  sandbox.__agyTidyTopbar.destroy();
});

test('Panel UI hardening & Features 1-5: exact theme tokens, stale-poll guard, archived search passthrough, running guard, batch & rename UI, surrogate-safe undo, copy failure feedback', async () => {
  const html = fs.readFileSync(path.join(UI_DIR, 'panel.html'), 'utf8');
  const panelJs = fs.readFileSync(path.join(UI_DIR, 'panel.js'), 'utf8');
  const byId = new Map();
  function makeEl(tag, id = '') {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: tag.toUpperCase(), id, className: '', hidden: false, disabled: false, checked: false,
      title: '', value: '', placeholder: '', _text: '', children: [],
      style: { _p: new Map(), setProperty(k, v) { this._p.set(k, v); }, getPropertyValue(k) { return this._p.get(k) || ''; } },
      get textContent() { return this._text; },
      set textContent(v) { this._text = String(v ?? ''); if (this._text === '') this.children = []; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(c) { this.children.push(c); return c; },
      append(...ns) { for (const n of ns) this.children.push(n); },
      addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
      dispatch(ev, o = {}) { for (const fn of listeners.get(ev) || []) fn({ target: this, stopPropagation() {}, preventDefault() {}, ...o }); },
      focus() {}, select() {}, remove() {},
    };
    if (id) byId.set(id, el);
    return el;
  }
  for (const m of html.matchAll(/<([a-z0-9]+)[^>]*\bid="([^"]+)"/gi)) makeEl(m[1], m[2]);
  const docEl = makeEl('html');
  docEl.className = 'dark-theme highlight-active';
  const body = makeEl('body');
  const intervals = [];

  let slowConvResolve = null;
  let convCalls = 0;
  let focusedCid = '';
  let renamedPayload = null;
  let batchPayload = null;
  const emojiTitle = '12345678901234567🚀End';
  const baseState = {
    ok: true, version: '0.2.0', apiConfigured: true,
    preferences: { locale: 'zh-CN', topbarCapsule: true, autoSortPinned: 'off' },
    messages: getMessages('zh-CN'),
    capsule: { state: 'connected', enabled: true, cdpConnected: true, attachedPages: 1 },
    hostFonts: { sans: '', mono: '' },
  };
  const initialConvs = [
    { cid: CID_1, title: emojiTitle, pinned: true, archived: false, perm: false, mode: 'active', isRunning: true, updateTime: '2026-12-20T10:00:00Z' },
    { cid: CID_2, title: 'Archived Secret', pinned: false, archived: true, perm: false, mode: 'archived', isRunning: false, updateTime: '2026-12-19T10:00:00Z' },
  ];
  const hist = [
    { id: 'h1', at: Date.now(), cid: CID_2, action: 'archive', label: '归档', prev: { title: 'Archived Secret', pinned: false, archived: false }, next: { title: 'Archived Secret', pinned: false, archived: true }, undone: false },
  ];

  const sandbox = {
    document: { documentElement: docEl, body, hidden: false, getElementById: (id) => byId.get(id) || null, createElement: (t) => makeEl(t), execCommand: () => false },
    navigator: { clipboard: { writeText: async () => { throw new Error('denied'); } } },
    fetch: async (url, init = {}) => {
      if (url === '/api/state') return new Response(JSON.stringify(baseState));
      if (url === '/api/history') return new Response(JSON.stringify({ ok: true, history: hist }));
      if (url === '/api/conversations') {
        convCalls++;
        if (convCalls === 2) await new Promise((r) => { slowConvResolve = r; });
        return new Response(JSON.stringify({ ok: true, conversations: initialConvs }));
      }
      if (url === '/api/focus') {
        focusedCid = JSON.parse(init.body).cid;
        return new Response(JSON.stringify({ ok: true, via: 'sidebar-click' }));
      }
      if (url === '/api/rename') {
        renamedPayload = JSON.parse(init.body);
        return new Response(JSON.stringify({
          ok: true, entryId: 'h3',
          status: { ...initialConvs[0], title: `▸ ${renamedPayload.title}` },
          history: hist,
        }));
      }
      if (url === '/api/batch-set-mode') {
        batchPayload = JSON.parse(init.body);
        return new Response(JSON.stringify({
          ok: true, count: batchPayload.cids.length, skippedPermanent: 0, entryId: 'h4',
          statuses: [{ ...initialConvs[0], pinned: false, archived: false, mode: 'normal' }],
          history: hist,
        }));
      }
      if (url === '/api/set-mode') {
        return new Response(JSON.stringify({
          ok: true, toggledOff: false, entryId: 'h2', historyPersistError: true,
          status: { ...initialConvs[0], pinned: false, mode: 'normal' },
          history: [{ id: 'h2', at: Date.now(), cid: CID_1, action: 'normal', label: '收工', prev: { title: emojiTitle, pinned: true, archived: false }, next: { title: emojiTitle, pinned: false, archived: false }, undone: false }, ...hist],
        }));
      }
      if (url === '/api/undo') {
        return new Response(JSON.stringify({ ok: true, restoredCid: CID_1, entry: { prev: { title: emojiTitle } }, status: initialConvs[0], history: hist }));
      }
      return new Response('{}');
    },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout, clearTimeout,
    setInterval: (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; },
    clearInterval: () => {},
    Date, Promise, Number, String, Array, Map, Set, Math, Boolean, JSON, console,
  };
  sandbox.window = sandbox;
  vm.runInNewContext(panelJs, sandbox);
  await new Promise((r) => setTimeout(r, 30));

  // M6: dark-theme + highlight-active stays dark!
  assert.equal(docEl.getAttribute('data-at-theme'), 'dark');

  // Feature 4: live counts on filter buttons + archived search passthrough banner
  assert.equal(byId.get('flt-all').children[1].textContent, '1');
  assert.equal(byId.get('flt-archived').children[1].textContent, '1');
  byId.get('search-input').value = 'Archived Secret';
  byId.get('search-input').dispatch('input');
  assert.equal(byId.get('chats-list').children[0].className, 'archived-banner');
  byId.get('search-input').value = '';
  byId.get('search-input').dispatch('input');

  // L3: history diff shows state transition instead of identical "Title → Title"
  const histArrow = byId.get('history-list').children[0].children[2].textContent;
  assert.equal(histArrow, '普通 → 已归档');

  // Feature 1: clicking title triggers /api/focus
  const firstRow = byId.get('chats-list').children[1];
  firstRow.children[0].children[0].dispatch('click');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(focusedCid, CID_1);

  // Feature 2: running pill rendered & arming archive shows warning toast
  assert.equal(firstRow.children[0].children[1].className, 'run-pill');
  firstRow.children[1].children[3].dispatch('click');
  assert.equal(byId.get('toast').getAttribute('data-warn'), '1');

  // Feature 5: inline rename submits to /api/rename
  firstRow.children[1].children[4].dispatch('click');
  const renRow = byId.get('chats-list').children[1].children[0];
  assert.equal(renRow.className, 'rename-row');
  renRow.children[0].value = 'Clean Title';
  renRow.children[0].dispatch('input');
  renRow.children[1].dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(renamedPayload?.title, 'Clean Title');

  // Feature 3: batch mode select visible + batch done
  byId.get('batch-toggle-btn').dispatch('click');
  byId.get('batch-select-all').dispatch('click');
  byId.get('batch-done-btn').dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(batchPayload, { cids: [CID_1], mode: 'normal' });
  byId.get('batch-toggle-btn').dispatch('click');

  // H3: background 15s refreshAll race does NOT overwrite newer user Done click, and historyPersistError warns!
  intervals[0].fn();
  await new Promise((r) => setTimeout(r, 15));
  const rowAgain = byId.get('chats-list').children[1];
  rowAgain.children[1].children[2].dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(byId.get('toast').getAttribute('data-warn'), '1');
  slowConvResolve();
  await new Promise((r) => setTimeout(r, 25));
  assert.equal(byId.get('chats-list').children[0].children[0].textContent, '普通对话');

  // L3: copy button honestly reports failure when both clipboard APIs fail
  byId.get('copy-flag-btn').dispatch('click');
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(byId.get('copy-flag-btn').textContent, '复制失败');

  // L3: undo toast clips emoji cleanly without lone UTF-16 high surrogate
  const undoBtn = byId.get('history-list').children[0].children[0].children[1];
  undoBtn.dispatch('click');
  await new Promise((r) => setTimeout(r, 20));
  const t = byId.get('toast-msg').textContent;
  const lastUnit = t.charCodeAt(t.length - 1);
  assert.equal(lastUnit >= 0xd800 && lastUnit <= 0xdbff, false);

  // Bilingual i18n parity check (zh-CN <-> en)
  const zhKeys = Object.keys(MESSAGES['zh-CN']).sort();
  const enKeys = Object.keys(MESSAGES.en).sort();
  assert.deepEqual(zhKeys, enKeys);
});
