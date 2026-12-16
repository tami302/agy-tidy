import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  computeModePatch,
  createConvBridge,
  deriveStatus,
  isPermanentTitle,
  MAX_HISTORY,
  stripAllPrefixes,
} from '../src/core/conv-bridge.mjs';
import { getMessages, normalizeLocale } from '../src/core/i18n.mjs';
import { createPreferencesStore } from '../src/core/storage.mjs';
import { discoverActivePort, isEligibleTarget, serializeForEval } from '../src/cdp/cdp-client.mjs';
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

test('prefix parsing recognizes ★, //, ▸, [自动], [Auto]', () => {
  assert.equal(isPermanentTitle('★ Core Spec'), true);
  assert.equal(isPermanentTitle('  //Manual Lock'), true);
  assert.equal(isPermanentTitle('▸ Active Work'), false);
  assert.equal(stripAllPrefixes('★ ▸ [自动] [Auto] // Clean Title'), 'Clean Title');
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
