// AGY Tidy — Local ConversationService Bridge & 20-Step Undo History (Zero Dependencies)
// Safety invariant: DeleteConversation is never exposed and hard-blocked at the transport layer.
import path from 'node:path';
import { getMessages, normalizeLocale } from './i18n.mjs';
import { readJsonSafeSync, writeJsonAtomicSync } from './storage.mjs';

export const PERM_PREFIX = '★ ';
export const ACTIVE_PREFIX = '▸ ';
export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MAX_HISTORY = 20;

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
  let mode = 'normal';
  if (archived) mode = 'archived';
  else if (perm) mode = 'star';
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
    runState: String(s.runState || 'RUN_STATE_IDLE'),
  };
}

export function computeModePatch(conv, targetMode, locale = 'en') {
  const msg = getMessages(locale);
  const st = deriveStatus(conv);
  const core = stripAllPrefixes(st.title) || st.title || msg.untitled;

  if (targetMode === 'star') {
    if (st.perm && st.pinned && !st.archived) {
      return {
        patch: { title: core, pinned: false },
        toggledOff: true,
        labelKey: 'labelUnsetStar',
        label: msg.labelUnsetStar,
      };
    }
    return {
      patch: { title: PERM_PREFIX + core, pinned: true, archived: false },
      toggledOff: false,
      labelKey: 'labelSetStar',
      label: msg.labelSetStar,
    };
  }

  if (targetMode === 'active') {
    if (st.mode === 'active') {
      return {
        patch: { title: core, pinned: false },
        toggledOff: true,
        labelKey: 'labelUnsetActive',
        label: msg.labelUnsetActive,
      };
    }
    return {
      patch: { title: ACTIVE_PREFIX + core, pinned: true, archived: false },
      toggledOff: false,
      labelKey: 'labelSetActive',
      label: msg.labelSetActive,
    };
  }

  if (targetMode === 'normal') {
    if (st.perm) {
      return {
        patch: { title: core, pinned: false, archived: false },
        toggledOff: true,
        labelKey: 'labelDone',
        label: msg.labelDone,
      };
    }
    return {
      patch: { title: core, pinned: false, archived: false },
      toggledOff: false,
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
      patch: { title: core, pinned: false, archived: true },
      toggledOff: false,
      labelKey: 'labelArchive',
      label: msg.labelArchive,
    };
  }

  return { error: `Unknown mode: ${targetMode}` };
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

  function isValidHistoryEntry(entry) {
    return Boolean(
      entry &&
        typeof entry === 'object' &&
        typeof entry.id === 'string' &&
        entry.id &&
        GUID_RE.test(String(entry.cid || '')) &&
        entry.prev &&
        typeof entry.prev === 'object' &&
        entry.next &&
        typeof entry.next === 'object'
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
    if (!historyPath) return;
    try {
      writeJsonAtomicSync(historyPath, history.slice(0, MAX_HISTORY));
    } catch (err) {
      log(`[conv-bridge] saveHistory failed: ${err?.message || err}`);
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
    saveHistory();
    return entry;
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
    let pageToken = '';
    let truncated = false;
    for (let i = 0; i < maxPages; i++) {
      const body = { pageSize: 100, includeArchived: Boolean(includeArchived) };
      if (pageToken) body.pageToken = pageToken;
      const data = await callApi('ListConversations', body);
      const batch = Array.isArray(data?.conversations) ? data.conversations : [];
      for (const c of batch) all.push(deriveStatus(c));
      pageToken = String(data?.nextPageToken || '');
      if (!pageToken) break;
      if (i === maxPages - 1) truncated = true;
    }
    return { items: all, truncated };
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
      if (!GUID_RE.test(String(target.cid || ''))) {
        return { ok: false, error: 'invalid_cid' };
      }
      try {
        const updated = await callApi('UpdateConversation', {
          conversationId: target.cid,
          annotations: {
            title: target.prev.title,
            pinned: Boolean(target.prev.pinned),
            archived: Boolean(target.prev.archived),
          },
        });
        target.undone = true;
        target.undoneAt = Date.now();
        saveHistory();
        const nextConv = updated?.conversation || updated;
        return {
          ok: true,
          restoredCid: target.cid,
          entry: { ...target, label: (target.labelKey && msg[target.labelKey]) || target.label },
          status: deriveStatus(nextConv),
          history: localizeHistory(locale),
        };
      } catch (err) {
        const em = String(err?.message || err);
        log(`[conv-bridge] undo failed for ${target.cid.slice(0, 8)}: ${em}`);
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
      if (action === 'set-mode') {
        const mode = String(payload?.mode || '').trim();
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
        const nextConv = updated?.conversation || updated;
        const nextSt = deriveStatus(nextConv);
        // Only record destructive/demoting transitions (Done, Archive, or toggling off Star/Active)
        const shouldRecord = mode === 'normal' || mode === 'archive' || Boolean(plan.toggledOff);
        const entry = shouldRecord
          ? recordChange(prevSt, nextSt, mode, plan.labelKey, plan.label)
          : null;
        return {
          ok: true,
          toggledOff: Boolean(plan.toggledOff),
          status: nextSt,
          entryId: entry?.id || '',
          historyCount: history.filter((h) => !h.undone).length,
          history: localizeHistory(locale),
        };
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
      return Boolean(
        String(env.ANTIGRAVITY_LS_ADDRESS || '').trim() &&
          String(env.ANTIGRAVITY_CSRF_TOKEN || '').trim()
      );
    },
  };
}
