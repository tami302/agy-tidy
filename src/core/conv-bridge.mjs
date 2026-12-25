// AGY Tidy — Local ConversationService Bridge & 20-Step Undo History (Zero Dependencies)
// Safety invariant: DeleteConversation is never exposed and hard-blocked at the transport layer.
import path from 'node:path';
import { getMessages, normalizeLocale } from './i18n.mjs';
import { readJsonSafeSync, writeJsonAtomicSync } from './storage.mjs';

export const PERM_PREFIX = '★ ';
export const ACTIVE_PREFIX = '▸ ';
export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_HISTORY = 20;
export const MAX_BATCH_SIZE = 200;

export function isLoopbackAddress(addr) {
  const raw = String(addr || '').trim();
  if (!raw || /[\s/@?\\#]/.test(raw)) return false;
  try {
    const u = new URL(`http://${raw}`);
    if (u.protocol !== 'http:') return false;
    if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) return false;
    const host = u.hostname.toLowerCase();
    if (host !== '127.0.0.1' && host !== 'localhost' && host !== '[::1]' && host !== '::1') {
      return false;
    }
    if (u.port) {
      const p = Number(u.port);
      if (!Number.isInteger(p) || p <= 0 || p > 65535) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function resolveUpdatedStatus(updated, fallbackConv, fallbackPatch) {
  const raw = updated?.conversation || updated;
  const hasValidShape = Boolean(
    raw &&
      typeof raw === 'object' &&
      GUID_RE.test(String(raw.id || '')) &&
      raw.annotations &&
      typeof raw.annotations === 'object'
  );
  if (hasValidShape) {
    return deriveStatus(raw);
  }
  const merged = {
    ...(fallbackConv && typeof fallbackConv === 'object' ? fallbackConv : {}),
    id: String(fallbackConv?.id || ''),
    annotations: {
      ...(fallbackConv?.annotations || {}),
      ...(fallbackPatch || {}),
    },
  };
  return deriveStatus(merged);
}

export function isPermanentTitle(title) {
  const s = String(title || '').trimStart();
  return s.startsWith('★') || s.startsWith('//');
}

export function stripAllPrefixes(title) {
  let s = String(title || '').trim();
  while (true) {
    if (s.startsWith('★')) s = s.slice(1).trimStart();
    else if (s.startsWith('//')) s = s.slice(2).trimStart();
    else if (s.startsWith('▸')) s = s.slice(1).trimStart();
    else break;
  }
  return s;
}

export function deriveStatus(conv) {
  const a = conv?.annotations || {};
  const s = conv?.state || {};
  const m = conv?.metadata || {};
  const title = String(a.title || s.summary || '').trim();
  const pinned = Boolean(a.pinned);
  const archived = Boolean(a.archived);
  const perm = isPermanentTitle(title);
  const slashLocked = title.trimStart().startsWith('//');
  const runState = String(s.runState || 'RUN_STATE_IDLE');
  const isRunning = Boolean(
    runState && runState !== 'RUN_STATE_IDLE' && runState !== 'RUN_STATE_UNSPECIFIED'
  );
  let mode = 'normal';
  if (archived) mode = 'archived';
  else if (perm && pinned) mode = 'star';
  else if (pinned) mode = 'active';
  return {
    cid: String(conv?.id || ''),
    title,
    pinned,
    archived,
    perm,
    slashLocked,
    mode,
    updateTime: String(s.updateTime || m.createTime || ''),
    runState,
    isRunning,
  };
}

export function computeModePatch(conv, targetMode, locale = 'en') {
  const msg = getMessages(locale);
  const st = deriveStatus(conv);
  const cleanCore = stripAllPrefixes(st.title);
  const displayCore = cleanCore || msg.untitled;

  if (targetMode === 'star') {
    if (st.perm && st.pinned && !st.archived) {
      return {
        patch: { title: cleanCore, pinned: false },
        toggledOff: true,
        labelKey: 'labelUnsetStar',
        label: msg.labelUnsetStar,
      };
    }
    return {
      patch: { title: PERM_PREFIX + displayCore, pinned: true, archived: false },
      toggledOff: false,
      labelKey: 'labelSetStar',
      label: msg.labelSetStar,
    };
  }

  if (targetMode === 'active') {
    if (st.mode === 'active') {
      return {
        patch: { title: cleanCore, pinned: false },
        toggledOff: true,
        labelKey: 'labelUnsetActive',
        label: msg.labelUnsetActive,
      };
    }
    return {
      patch: { title: ACTIVE_PREFIX + displayCore, pinned: true, archived: false },
      toggledOff: false,
      labelKey: 'labelSetActive',
      label: msg.labelSetActive,
    };
  }

  if (targetMode === 'normal') {
    if (st.archived) {
      return {
        patch: { title: cleanCore, pinned: false, archived: false },
        toggledOff: false,
        wasArchived: true,
        labelKey: 'labelRestore',
        label: msg.labelRestore,
      };
    }
    return {
      patch: { title: cleanCore, pinned: false, archived: false },
      toggledOff: Boolean(st.perm),
      wasArchived: false,
      labelKey: 'labelDone',
      label: msg.labelDone,
    };
  }

  if (targetMode === 'archive') {
    if (st.perm) {
      return {
        blocked: 'permanent_locked',
        error: msg.toastPermanentBlocked,
      };
    }
    return {
      patch: { title: cleanCore, pinned: false, archived: true },
      toggledOff: false,
      labelKey: 'labelArchive',
      label: msg.labelArchive,
    };
  }

  return { error: `Unknown mode: ${targetMode}` };
}

export function buildRenamedTitle(prevSt, rawNewTitle) {
  const clean = stripAllPrefixes(rawNewTitle);
  if (!clean) return '';
  if (prevSt.slashLocked) {
    const hasSpace = String(prevSt.title || '').trimStart().startsWith('// ');
    return (hasSpace ? '// ' : '//') + clean;
  }
  if (prevSt.perm) return PERM_PREFIX + clean;
  if (prevSt.mode === 'active') return ACTIVE_PREFIX + clean;
  return clean;
}

function entryAffectedCids(entry) {
  if (!entry || typeof entry !== 'object') return [];
  if (entry.kind === 'batch' && Array.isArray(entry.items)) {
    return entry.items.map((it) => String(it?.cid || '')).filter((id) => GUID_RE.test(id));
  }
  const cid = String(entry.cid || '');
  return GUID_RE.test(cid) ? [cid] : [];
}

export function createConvBridge(opts = {}) {
  const log = typeof opts.log === 'function' ? opts.log : () => {};
  const getEnv = typeof opts.getEnv === 'function' ? opts.getEnv : () => process.env;
  const getLocale = typeof opts.getLocale === 'function' ? opts.getLocale : () => 'en';
  const fetchFn = typeof opts.fetch === 'function' ? opts.fetch : globalThis.fetch;
  const historyPath = opts.historyPath ? path.resolve(opts.historyPath) : '';

  let historyLoaded = false;
  let history = [];
  let seq = 1;

  // Per-conversation serialization queues prevent concurrent set-mode/undo/rename races.
  const cidLocks = new Map();

  function withCidLock(cid, fn) {
    const prev = cidLocks.get(cid) || Promise.resolve();
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const tail = prev.then(() => gate);
    cidLocks.set(cid, tail);
    return prev.then(
      () =>
        Promise.resolve()
          .then(fn)
          .finally(() => {
            release();
            if (cidLocks.get(cid) === tail) cidLocks.delete(cid);
          })
    );
  }

  function withCidLocks(cids, fn) {
    const sorted = [...new Set(cids)].sort();
    const runAt = (idx) => {
      if (idx >= sorted.length) return Promise.resolve().then(fn);
      return withCidLock(sorted[idx], () => runAt(idx + 1));
    };
    return runAt(0);
  }

  function isValidSnapshot(s) {
    return Boolean(s && typeof s === 'object');
  }

  function isValidHistoryEntry(entry) {
    if (!entry || typeof entry !== 'object') return false;
    if (typeof entry.id !== 'string' || !entry.id) return false;
    if (entry.kind === 'batch') {
      return Boolean(
        Array.isArray(entry.items) &&
          entry.items.length > 0 &&
          entry.items.every(
            (it) =>
              it &&
              typeof it === 'object' &&
              GUID_RE.test(String(it.cid || '')) &&
              isValidSnapshot(it.prev) &&
              isValidSnapshot(it.next)
          )
      );
    }
    return Boolean(
      GUID_RE.test(String(entry.cid || '')) &&
        isValidSnapshot(entry.prev) &&
        isValidSnapshot(entry.next)
    );
  }

  function loadHistory() {
    if (historyLoaded) return;
    historyLoaded = true;
    if (!historyPath) return;
    const parsed = readJsonSafeSync(historyPath, null);
    if (Array.isArray(parsed)) {
      history = parsed.filter(isValidHistoryEntry).slice(0, MAX_HISTORY);
    }
  }

  function saveHistory() {
    if (!historyPath) return true;
    try {
      writeJsonAtomicSync(historyPath, history.slice(0, MAX_HISTORY));
      return true;
    } catch (err) {
      log(`[conv-bridge] saveHistory failed: ${err?.message || err}`);
      return false;
    }
  }

  function localizeHistory(locale) {
    const msg = getMessages(locale);
    return history.slice(0, MAX_HISTORY).map((entry) => ({
      ...entry,
      label: (entry.labelKey && msg[entry.labelKey]) || entry.label || entry.action,
    }));
  }

  function recordChange(prevSt, nextSt, action, labelKey, label) {
    loadHistory();
    if (
      prevSt.title === nextSt.title &&
      prevSt.pinned === nextSt.pinned &&
      prevSt.archived === nextSt.archived
    ) {
      return null;
    }
    const entry = {
      id: `${Date.now()}-${seq++}`,
      at: Date.now(),
      kind: 'single',
      cid: prevSt.cid,
      action,
      labelKey: labelKey || '',
      label: label || action,
      prev: { title: prevSt.title, pinned: prevSt.pinned, archived: prevSt.archived },
      next: { title: nextSt.title, pinned: nextSt.pinned, archived: nextSt.archived },
      undone: false,
    };
    history.unshift(entry);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    const saved = saveHistory();
    return { entry, saved };
  }

  function recordBatchChange(changedItems, action, labelKey, label) {
    loadHistory();
    if (!Array.isArray(changedItems) || !changedItems.length) return null;
    const items = changedItems.map((it) => ({
      cid: it.cid,
      prev: { title: it.prev.title, pinned: it.prev.pinned, archived: it.prev.archived },
      next: { title: it.next.title, pinned: it.next.pinned, archived: it.next.archived },
    }));
    const entry = {
      id: `${Date.now()}-${seq++}`,
      at: Date.now(),
      kind: 'batch',
      cid: items[0].cid,
      action,
      labelKey: labelKey || '',
      label: label || action,
      items,
      prev: items[0].prev,
      next: items[0].next,
      undone: false,
    };
    history.unshift(entry);
    if (history.length > MAX_HISTORY) history.length = MAX_HISTORY;
    const saved = saveHistory();
    return { entry, saved };
  }

  async function callApi(method, payload) {
    if (/delete/i.test(String(method))) {
      throw new Error('DeleteConversation is strictly forbidden');
    }
    const env = getEnv() || {};
    const addr = String(env.ANTIGRAVITY_LS_ADDRESS || '').trim();
    const csrf = String(env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
    if (!addr || !csrf) {
      throw new Error('NO_LS_ENV');
    }
    if (!isLoopbackAddress(addr)) {
      throw new Error('Refusing non-loopback ConversationService address');
    }
    const url = `http://${addr}/product.v1.ConversationService/${method}`;
    const res = await fetchFn(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-antigravity-csrf-token': csrf,
      },
      body: JSON.stringify(payload || {}),
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`HTTP ${res.status}: ${txt.slice(0, 120)}`);
    }
    return res.json();
  }

  async function listConversations({ includeArchived = true, maxPages = 20 } = {}) {
    const all = [];
    const seenCids = new Set();
    const seenTokens = new Set();
    let pageToken = '';
    let truncated = false;
    for (let i = 0; i < maxPages; i++) {
      const body = { pageSize: 100, includeArchived: Boolean(includeArchived) };
      if (pageToken) body.pageToken = pageToken;
      const data = await callApi('ListConversations', body);
      const batch = Array.isArray(data?.conversations) ? data.conversations : [];
      for (const c of batch) {
        const st = deriveStatus(c);
        if (st.cid && seenCids.has(st.cid)) continue;
        if (st.cid) seenCids.add(st.cid);
        all.push(st);
      }
      pageToken = String(data?.nextPageToken || '');
      if (!pageToken || seenTokens.has(pageToken)) break;
      seenTokens.add(pageToken);
      if (i === maxPages - 1) truncated = true;
    }
    return { items: all, truncated };
  }

  function hasNewerActiveEntryForAny(targetIdx, targetCids) {
    const cidSet = new Set(targetCids);
    for (let idx = 0; idx < targetIdx; idx++) {
      const h = history[idx];
      if (!h || h.undone) continue;
      for (const id of entryAffectedCids(h)) {
        if (cidSet.has(id)) return true;
      }
    }
    return false;
  }

  async function executeSingleUndo(target, locale, msg) {
    const targetIdx = history.indexOf(target);
    if (target.undone) {
      return {
        ok: false,
        conflict: 'already_undone',
        error: msg.toastUndoAlreadyDone,
        history: localizeHistory(locale),
      };
    }
    if (hasNewerActiveEntryForAny(targetIdx, [target.cid])) {
      return {
        ok: false,
        conflict: 'out_of_order',
        error: msg.toastUndoOutOfOrder,
        history: localizeHistory(locale),
      };
    }
    const curData = await callApi('GetConversation', { conversationId: target.cid });
    const curConv = curData?.conversation || curData;
    const curSt = deriveStatus(curConv);
    const expectedTitle = String(target.next?.title || '').trim();
    const expectedPinned = Boolean(target.next?.pinned);
    const expectedArchived = Boolean(target.next?.archived);
    if (
      curSt.title !== expectedTitle ||
      curSt.pinned !== expectedPinned ||
      curSt.archived !== expectedArchived
    ) {
      return {
        ok: false,
        conflict: 'state_changed',
        error: msg.toastUndoConflict,
        status: curSt,
        history: localizeHistory(locale),
      };
    }
    const restorePatch = {
      title: target.prev.title,
      pinned: Boolean(target.prev.pinned),
      archived: Boolean(target.prev.archived),
    };
    const updated = await callApi('UpdateConversation', {
      conversationId: target.cid,
      annotations: restorePatch,
    });
    target.undone = true;
    target.undoneAt = Date.now();
    const saved = saveHistory();
    const nextSt = resolveUpdatedStatus(updated, curConv, restorePatch);
    return {
      ok: true,
      restoredCid: target.cid,
      entry: { ...target, label: (target.labelKey && msg[target.labelKey]) || target.label },
      status: nextSt,
      history: localizeHistory(locale),
      ...(saved ? {} : { historyPersistError: true }),
    };
  }

  async function executeBatchUndo(target, locale, msg) {
    const targetIdx = history.indexOf(target);
    if (target.undone) {
      return {
        ok: false,
        conflict: 'already_undone',
        error: msg.toastUndoAlreadyDone,
        history: localizeHistory(locale),
      };
    }
    const cids = entryAffectedCids(target);
    if (!cids.length) {
      return { ok: false, error: 'invalid_cid', history: localizeHistory(locale) };
    }
    if (hasNewerActiveEntryForAny(targetIdx, cids)) {
      return {
        ok: false,
        conflict: 'out_of_order',
        error: msg.toastUndoOutOfOrder,
        history: localizeHistory(locale),
      };
    }
    const restoredStatuses = [];
    let skippedCount = 0;
    for (const item of target.items) {
      const curData = await callApi('GetConversation', { conversationId: item.cid });
      const curConv = curData?.conversation || curData;
      const curSt = deriveStatus(curConv);
      const expectedTitle = String(item.next?.title || '').trim();
      const expectedPinned = Boolean(item.next?.pinned);
      const expectedArchived = Boolean(item.next?.archived);
      if (
        curSt.title !== expectedTitle ||
        curSt.pinned !== expectedPinned ||
        curSt.archived !== expectedArchived
      ) {
        skippedCount++;
        continue;
      }
      const restorePatch = {
        title: item.prev.title,
        pinned: Boolean(item.prev.pinned),
        archived: Boolean(item.prev.archived),
      };
      const updated = await callApi('UpdateConversation', {
        conversationId: item.cid,
        annotations: restorePatch,
      });
      restoredStatuses.push(resolveUpdatedStatus(updated, curConv, restorePatch));
    }
    if (restoredStatuses.length === 0) {
      return {
        ok: false,
        conflict: 'state_changed',
        error: msg.toastUndoConflict,
        history: localizeHistory(locale),
      };
    }
    target.undone = true;
    target.undoneAt = Date.now();
    const saved = saveHistory();
    return {
      ok: true,
      isBatch: true,
      restoredCount: restoredStatuses.length,
      skippedCount,
      statuses: restoredStatuses,
      entry: { ...target, label: (target.labelKey && msg[target.labelKey]) || target.label },
      history: localizeHistory(locale),
      ...(saved ? {} : { historyPersistError: true }),
    };
  }

  async function handleRpc(action, payload = {}) {
    loadHistory();
    const locale = normalizeLocale(payload?.locale || getLocale());
    const msg = getMessages(locale);

    if (/delete/i.test(String(action || ''))) {
      return { ok: false, error: 'DeleteConversation is strictly forbidden' };
    }

    if (action === 'get-history') {
      return { ok: true, history: localizeHistory(locale) };
    }

    if (action === 'list-conversations') {
      try {
        const { items, truncated } = await listConversations({
          includeArchived: payload?.includeArchived !== false,
        });
        return { ok: true, conversations: items, truncated };
      } catch (err) {
        const em = String(err?.message || err);
        log(`[conv-bridge] list-conversations failed: ${em}`);
        return { ok: false, error: em };
      }
    }

    if (action === 'undo') {
      const entryId = String(payload?.entryId || '').trim();
      const target = entryId
        ? history.find((h) => h.id === entryId)
        : history.find((h) => !h.undone);
      if (!target) {
        return { ok: false, error: msg.histEmpty, history: localizeHistory(locale) };
      }
      if (target.undone) {
        return {
          ok: false,
          conflict: 'already_undone',
          error: msg.toastUndoAlreadyDone,
          history: localizeHistory(locale),
        };
      }
      const cids = entryAffectedCids(target);
      if (!cids.length) {
        return { ok: false, error: 'invalid_cid' };
      }
      try {
        return await withCidLocks(cids, async () => {
          if (target.kind === 'batch') {
            return executeBatchUndo(target, locale, msg);
          }
          return executeSingleUndo(target, locale, msg);
        });
      } catch (err) {
        const em = String(err?.message || err);
        log(`[conv-bridge] undo failed for ${cids[0].slice(0, 8)}: ${em}`);
        return { ok: false, error: em };
      }
    }

    if (action === 'batch-set-mode') {
      const mode = String(payload?.mode || '').trim();
      if (mode !== 'normal' && mode !== 'archive') {
        return { ok: false, error: `Unsupported batch mode: ${mode}` };
      }
      const rawCids = Array.isArray(payload?.cids) ? payload.cids : [];
      const uniqueCids = [];
      const seen = new Set();
      for (const raw of rawCids) {
        const id = String(raw || '').trim();
        if (GUID_RE.test(id) && !seen.has(id)) {
          seen.add(id);
          uniqueCids.push(id);
          if (uniqueCids.length >= MAX_BATCH_SIZE) break;
        }
      }
      if (!uniqueCids.length) {
        return { ok: false, error: 'invalid_cid' };
      }
      try {
        return await withCidLocks(uniqueCids, async () => {
          const changed = [];
          const statuses = [];
          let skippedPermanent = 0;
          let skippedNoop = 0;
          let restoredFromArchive = 0;
          for (const cid of uniqueCids) {
            const data = await callApi('GetConversation', { conversationId: cid });
            const conv = data?.conversation || data;
            const prevSt = deriveStatus(conv);
            const plan = computeModePatch(conv, mode, locale);
            if (plan.blocked === 'permanent_locked') {
              skippedPermanent++;
              continue;
            }
            if (plan.error || !plan.patch) {
              skippedNoop++;
              continue;
            }
            const nextTitle = String(plan.patch.title ?? prevSt.title).trim();
            const nextPinned = Boolean(plan.patch.pinned ?? prevSt.pinned);
            const nextArchived = Boolean(plan.patch.archived ?? prevSt.archived);
            if (
              prevSt.title === nextTitle &&
              prevSt.pinned === nextPinned &&
              prevSt.archived === nextArchived
            ) {
              skippedNoop++;
              continue;
            }
            const updated = await callApi('UpdateConversation', {
              conversationId: cid,
              annotations: plan.patch,
            });
            const nextSt = resolveUpdatedStatus(updated, conv, plan.patch);
            if (prevSt.archived && !nextSt.archived) restoredFromArchive++;
            changed.push({ cid, prev: prevSt, next: nextSt });
            statuses.push(nextSt);
          }
          if (!changed.length) {
            return {
              ok: false,
              error: msg.batchNoEligible,
              skippedPermanent,
              skippedNoop,
            };
          }
          const isBatchRestore = mode === 'normal' && restoredFromArchive === changed.length;
          const labelKey =
            mode === 'archive'
              ? 'labelBatchArchive'
              : isBatchRestore
                ? 'labelBatchRestore'
                : 'labelBatchDone';
          const rec = recordBatchChange(changed, `batch-${mode}`, labelKey, msg[labelKey]);
          return {
            ok: true,
            mode,
            isBatchRestore,
            count: changed.length,
            skippedPermanent,
            skippedNoop,
            statuses,
            entryId: rec?.entry?.id || '',
            historyCount: history.filter((h) => !h.undone).length,
            history: localizeHistory(locale),
            ...(rec && !rec.saved ? { historyPersistError: true } : {}),
          };
        });
      } catch (err) {
        const em = String(err?.message || err);
        log(`[conv-bridge] batch-set-mode failed: ${em}`);
        return { ok: false, error: em };
      }
    }

    const cid = String(payload?.cid || '').trim();
    if (!GUID_RE.test(cid)) {
      return { ok: false, error: 'invalid_cid' };
    }
    try {
      if (action === 'get-status') {
        const data = await callApi('GetConversation', { conversationId: cid });
        const conv = data?.conversation || data;
        return { ok: true, status: deriveStatus(conv) };
      }
      if (action === 'rename') {
        const rawTitle = String(payload?.title ?? '').trim();
        if (!stripAllPrefixes(rawTitle)) {
          return { ok: false, error: msg.toastRenameEmpty };
        }
        return await withCidLock(cid, async () => {
          const data = await callApi('GetConversation', { conversationId: cid });
          const conv = data?.conversation || data;
          const prevSt = deriveStatus(conv);
          const nextTitle = buildRenamedTitle(prevSt, rawTitle);
          if (!nextTitle) {
            return { ok: false, error: msg.toastRenameEmpty, status: prevSt };
          }
          if (nextTitle === prevSt.title) {
            return {
              ok: true,
              unchanged: true,
              status: prevSt,
              entryId: '',
              history: localizeHistory(locale),
            };
          }
          const patch = {
            title: nextTitle,
            pinned: prevSt.pinned,
            archived: prevSt.archived,
          };
          const updated = await callApi('UpdateConversation', {
            conversationId: cid,
            annotations: patch,
          });
          const nextSt = resolveUpdatedStatus(updated, conv, patch);
          const rec = recordChange(prevSt, nextSt, 'rename', 'labelRename', msg.labelRename);
          return {
            ok: true,
            status: nextSt,
            entryId: rec?.entry?.id || '',
            historyCount: history.filter((h) => !h.undone).length,
            history: localizeHistory(locale),
            ...(rec && !rec.saved ? { historyPersistError: true } : {}),
          };
        });
      }
      if (action === 'set-mode') {
        const mode = String(payload?.mode || '').trim();
        return await withCidLock(cid, async () => {
          const data = await callApi('GetConversation', { conversationId: cid });
          const conv = data?.conversation || data;
          const prevSt = deriveStatus(conv);
          const plan = computeModePatch(conv, mode, locale);
          if (plan.blocked || plan.error) {
            return {
              ok: false,
              blocked: plan.blocked || null,
              error: plan.error || 'blocked',
              status: prevSt,
            };
          }
          const updated = await callApi('UpdateConversation', {
            conversationId: cid,
            annotations: plan.patch,
          });
          const nextSt = resolveUpdatedStatus(updated, conv, plan.patch);
          // Record destructive/demoting transitions, archive exits, and permanent shield removal.
          const demotedPerm = Boolean(prevSt.perm && !nextSt.perm);
          const leftArchive = Boolean(prevSt.archived && !nextSt.archived);
          const shouldRecord =
            mode === 'normal' ||
            mode === 'archive' ||
            Boolean(plan.toggledOff) ||
            demotedPerm ||
            leftArchive;
          const rec = shouldRecord
            ? recordChange(prevSt, nextSt, mode, plan.labelKey, plan.label)
            : null;
          const entry = rec?.entry || null;
          return {
            ok: true,
            toggledOff: Boolean(plan.toggledOff),
            wasArchived: Boolean(plan.wasArchived || leftArchive),
            status: nextSt,
            entryId: entry?.id || '',
            historyCount: history.filter((h) => !h.undone).length,
            history: localizeHistory(locale),
            ...(rec && !rec.saved ? { historyPersistError: true } : {}),
          };
        });
      }
      return { ok: false, error: `unknown_action:${action}` };
    } catch (err) {
      const em = String(err?.message || err);
      log(`[conv-bridge] ${action} failed for ${cid.slice(0, 8)}: ${em}`);
      return { ok: false, error: em };
    }
  }

  return {
    handleRpc,
    callApi,
    isConfigured: () => {
      const env = getEnv() || {};
      const addr = String(env.ANTIGRAVITY_LS_ADDRESS || '').trim();
      const csrf = String(env.ANTIGRAVITY_CSRF_TOKEN || '').trim();
      return Boolean(addr && csrf && isLoopbackAddress(addr));
    },
  };
}
