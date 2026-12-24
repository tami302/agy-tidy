// AGY Tidy — Official Sidecar Panel Frontend (Classic Self-Contained Script, Zero Dependencies)
(function () {
  'use strict';
  const host = window.sidecar;
  const transportFetch = (url, init) => (host && typeof host.fetch === 'function' ? host.fetch(url, init) : fetch(url, init));

  const $ = (id) => document.getElementById(id);

  let state = null;
  let msg = {};
  let conversations = [];
  let conversationsTruncated = false;
  let historyItems = [];
  let initialLoaded = false;
  let refreshSeq = 0;
  let activeTab = 'chats';
  let filterMode = 'all';
  let searchQuery = '';

  function syncHostTheme() {
    const html = document.documentElement;
    const cls = `${html.className || ''} ${document.body?.className || ''}`.toLowerCase();
    const cs = (html.style?.colorScheme || '').toLowerCase();
    if (cls.includes('light') || cs === 'light') {
      html.setAttribute('data-at-theme', 'light');
      return;
    }
    if (cls.includes('dark') || cs === 'dark') {
      html.setAttribute('data-at-theme', 'dark');
      return;
    }
    html.removeAttribute('data-at-theme');
  }
  let guideOpen = false;
  let armedCid = '';
  let armedTimer = 0;
  let toastTimer = 0;
  let toastEntryId = '';
  let busy = false;
  let prefBusy = false;

  async function apiGet(url) {
    const res = await transportFetch(url, { method: 'GET' });
    return res.json();
  }

  async function apiPost(url, body) {
    const res = await transportFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body || {}),
    });
    return res.json();
  }

  function showToast(text, isWarn = false, undoId = '') {
    const el = $('toast');
    if (!el) return;
    toastEntryId = undoId || '';
    $('toast-msg').textContent = text;
    const uBtn = $('toast-undo');
    uBtn.textContent = msg.btnUndo || 'Undo';
    uBtn.hidden = !toastEntryId;
    el.setAttribute('data-warn', isWarn ? '1' : '0');
    el.setAttribute('data-show', '1');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = 0;
      el.setAttribute('data-show', '0');
      toastEntryId = '';
    }, toastEntryId ? 4800 : 2000);
  }

  function clearArm() {
    armedCid = '';
    if (armedTimer) {
      clearTimeout(armedTimer);
      armedTimer = 0;
    }
  }

  function fmtTime(val) {
    if (!val) return '';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return '';
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    return `${mm}-${dd} ${hh}:${mi}`;
  }

  function renderChrome() {
    if (!state) return;
    msg = state.messages || {};
    document.documentElement.lang = state.preferences?.locale || 'en';
    if (state.hostFonts?.sans) {
      document.documentElement.style.setProperty('--at-font-sans', state.hostFonts.sans);
    }
    if (state.hostFonts?.mono) {
      document.documentElement.style.setProperty('--at-font-mono', state.hostFonts.mono);
    }
    $('app-name').textContent = msg.appName || 'AGY Tidy';
    $('app-ver').textContent = `v${state.version || '0.1.0'}`;
    $('app-sub').textContent = msg.subtitle || '';
    $('lang-btn').textContent = msg.langSwitch || 'EN';
    $('lang-btn').title = msg.langSwitchTitle || '';
    $('refresh-btn').title = msg.refresh || 'Refresh';
    $('refresh-btn').setAttribute('aria-label', msg.refresh || 'Refresh');
    $('tab-chats').textContent = msg.tabConversations || 'Chats';
    $('tab-history-label').textContent = msg.tabHistory || 'Undo History';
    $('safe-badge').textContent = msg.safeBadge || '';
    $('flt-all').textContent = msg.filterAll || 'All';
    $('flt-permanent').textContent = msg.filterPermanent || '★ Pin';
    $('flt-active').textContent = msg.filterActive || '▸ Active';
    $('flt-archived').textContent = msg.filterArchived || 'Archived';
    $('search-input').placeholder = msg.searchPlaceholder || 'Filter…';

    const cap = state.capsule || { state: 'no-debug-port', enabled: true };
    const card = $('capsule-card');
    card.setAttribute('data-state', cap.state || 'no-debug-port');
    let statusText = msg.capsuleStatusNoDebug;
    if (cap.state === 'connected') statusText = msg.capsuleStatusConnected;
    else if (cap.state === 'disabled') statusText = msg.capsuleStatusDisabled;
    else if (cap.state === 'error') statusText = msg.capsuleStatusError;
    $('capsule-status-text').textContent = statusText || '';

    const toggleBtn = $('capsule-toggle-btn');
    toggleBtn.textContent = cap.enabled ? (msg.capsuleToggleOff || 'Hide') : (msg.capsuleToggleOn || 'Enable');

    const needsGuide = (cap.enabled && cap.state !== 'connected') || (state.preferences?.autoSortPinned !== 'off' && !cap.cdpConnected);
    const guideBtn = $('capsule-guide-btn');
    guideBtn.hidden = !needsGuide;
    guideBtn.textContent = guideOpen ? (msg.capsuleGuideHide || 'Hide guide') : (msg.capsuleGuideBtn || 'How to enable');
    if (!needsGuide) guideOpen = false;

    const autoSort = state.preferences?.autoSortPinned || 'off';
    const sortRow = $('autosort-row');
    if (sortRow) sortRow.title = msg.autoSortTip || '';
    $('autosort-label').textContent = msg.autoSortLabel || 'Auto-sort native sidebar';
    $('sort-off').textContent = msg.autoSortOff || 'Off';
    $('sort-star').textContent = msg.autoSortStarFirst || '★ Pin first';
    $('sort-active').textContent = msg.autoSortActiveFirst || '▸ Active first';
    $('sort-off').setAttribute('data-active', autoSort === 'off' ? '1' : '0');
    $('sort-star').setAttribute('data-active', autoSort === 'star-first' ? '1' : '0');
    $('sort-active').setAttribute('data-active', autoSort === 'active-first' ? '1' : '0');
    const sortHint = $('autosort-hint');
    const cdpReady = Boolean(cap.cdpConnected || cap.state === 'connected');
    sortHint.textContent = msg.autoSortNeedDebug || '';
    sortHint.hidden = autoSort === 'off' || cdpReady;

    const guideBox = $('guide-box');
    guideBox.hidden = !guideOpen;
    $('guide-title').textContent = msg.capsuleGuideTitle || '';
    $('guide-intro').textContent = msg.capsuleGuideIntro || '';
    $('flag-code').textContent = cap.debugFlags || '--remote-debugging-port=0 --remote-debugging-address=127.0.0.1';
    $('copy-flag-btn').textContent = msg.capsuleGuideCopy || 'Copy';
    $('guide-win').textContent = msg.capsuleGuideWin || '';
    $('guide-mac').textContent = msg.capsuleGuideMac || '';
    $('guide-linux').textContent = msg.capsuleGuideLinux || '';
    $('guide-tip').textContent = msg.capsuleGuideTip || '';

    const activeUndoCount = historyItems.filter((h) => !h.undone).length;
    const badge = $('history-badge');
    badge.textContent = String(activeUndoCount);
    badge.hidden = activeUndoCount === 0;
  }

  function renderTabs() {
    $('tab-chats').setAttribute('aria-selected', activeTab === 'chats' ? 'true' : 'false');
    $('tab-history').setAttribute('aria-selected', activeTab === 'history' ? 'true' : 'false');
    $('pane-chats').hidden = activeTab !== 'chats';
    $('pane-history').hidden = activeTab !== 'history';
    $('flt-all').setAttribute('data-active', filterMode === 'all' ? '1' : '0');
    $('flt-permanent').setAttribute('data-active', filterMode === 'permanent' ? '1' : '0');
    $('flt-active').setAttribute('data-active', filterMode === 'active' ? '1' : '0');
    $('flt-archived').setAttribute('data-active', filterMode === 'archived' ? '1' : '0');
  }

  function makeConvRow(item) {
    const card = document.createElement('div');
    card.className = 'row-card';

    const top = document.createElement('div');
    top.className = 'row-top';
    const ttl = document.createElement('div');
    ttl.className = 'row-title';
    ttl.textContent = item.title || msg.untitled || 'Untitled';
    ttl.title = ttl.textContent;
    const meta = document.createElement('span');
    meta.className = 'row-meta';
    meta.textContent = fmtTime(item.updateTime);
    top.append(ttl, meta);

    const acts = document.createElement('div');
    acts.className = 'row-actions';

    const bStar = document.createElement('button');
    bStar.type = 'button';
    bStar.className = 'act-btn star';
    bStar.setAttribute('data-on', item.mode === 'star' ? '1' : '0');
    bStar.textContent = item.slashLocked ? (msg.btnStarSlash || '// Pin') : (msg.btnStar || '★ Pin');
    bStar.disabled = busy;
    bStar.addEventListener('click', () => void doSetMode(item, 'star'));

    const bAct = document.createElement('button');
    bAct.type = 'button';
    bAct.className = 'act-btn active';
    bAct.setAttribute('data-on', item.mode === 'active' ? '1' : '0');
    bAct.textContent = msg.btnActive || '▸ Active';
    bAct.disabled = busy;
    bAct.addEventListener('click', () => void doSetMode(item, 'active'));

    const bDone = document.createElement('button');
    bDone.type = 'button';
    bDone.className = 'act-btn';
    bDone.textContent = msg.btnDone || 'Done';
    bDone.disabled = busy || item.mode === 'normal';
    bDone.addEventListener('click', () => void doSetMode(item, 'normal'));

    const bArch = document.createElement('button');
    bArch.type = 'button';
    bArch.className = 'act-btn arch';
    const isArmed = armedCid === item.cid;
    if (isArmed) bArch.setAttribute('data-armed', '1');
    bArch.textContent = isArmed ? (msg.btnConfirm || 'Sure?') : (msg.btnArchive || 'Archive');
    bArch.disabled = busy || item.archived;
    bArch.addEventListener('click', () => void doSetMode(item, 'archive'));

    acts.append(bStar, bAct, bDone, bArch);
    card.append(top, acts);
    return card;
  }

  function renderConversations() {
    const wrap = $('chats-list');
    wrap.textContent = '';

    if (!initialLoaded) {
      const box = document.createElement('div');
      box.className = 'empty-state';
      box.textContent = msg.convLoading || 'Loading conversations…';
      wrap.appendChild(box);
      return;
    }

    if (state && !state.apiConfigured) {
      const box = document.createElement('div');
      box.className = 'empty-state';
      box.textContent = msg.convOffline || 'Offline';
      wrap.appendChild(box);
      return;
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = conversations.filter((c) => {
      if (filterMode === 'all' && c.archived) return false;
      if (filterMode === 'permanent' && c.mode !== 'star') return false;
      if (filterMode === 'active' && c.mode !== 'active') return false;
      if (filterMode === 'archived' && !c.archived) return false;
      if (q && !(c.title || '').toLowerCase().includes(q)) return false;
      return true;
    });

    if (!filtered.length) {
      const box = document.createElement('div');
      box.className = 'empty-state';
      box.textContent = msg.convEmpty || 'No matching conversations';
      wrap.appendChild(box);
      return;
    }

    const groups = [
      { key: 'star', label: msg.sectionPermanent || 'Permanent', items: [] },
      { key: 'active', label: msg.sectionActive || 'Active', items: [] },
      { key: 'normal', label: msg.sectionNormal || 'Open', items: [] },
      { key: 'archived', label: msg.sectionArchived || 'Archived', items: [] },
    ];
    const byKey = new Map(groups.map((g) => [g.key, g]));
    for (const item of filtered) {
      (byKey.get(item.mode) || byKey.get('normal')).items.push(item);
    }

    for (const g of groups) {
      if (!g.items.length) continue;
      const hd = document.createElement('div');
      hd.className = 'sec-head';
      const left = document.createElement('span');
      left.textContent = g.label;
      const right = document.createElement('span');
      right.textContent = String(g.items.length);
      hd.append(left, right);
      wrap.appendChild(hd);
      for (const item of g.items) wrap.appendChild(makeConvRow(item));
    }

    if (conversationsTruncated) {
      const note = document.createElement('div');
      note.className = 'trunc-note';
      note.textContent = msg.convTruncated || 'Showing the most recent 2,000 conversations; older items are omitted.';
      wrap.appendChild(note);
    }
  }

  function renderHistory() {
    const wrap = $('history-list');
    wrap.textContent = '';
    if (!historyItems.length) {
      const box = document.createElement('div');
      box.className = 'empty-state';
      box.textContent = msg.histEmpty || 'No recent history';
      wrap.appendChild(box);
      return;
    }
    for (const it of historyItems) {
      const card = document.createElement('div');
      card.className = 'row-card';
      if (it.undone) card.setAttribute('data-undone', '1');

      const top = document.createElement('div');
      top.className = 'row-top';
      const metaLeft = document.createElement('div');
      metaLeft.style.display = 'flex';
      metaLeft.style.alignItems = 'center';
      metaLeft.style.gap = '6px';
      const tag = document.createElement('span');
      tag.className = 'hist-tag';
      tag.textContent = it.label || it.action;
      const tm = document.createElement('span');
      tm.className = 'row-meta';
      tm.textContent = fmtTime(it.at);
      metaLeft.append(tag, tm);

      const uBtn = document.createElement('button');
      uBtn.type = 'button';
      uBtn.className = 'mini-btn';
      uBtn.disabled = busy || Boolean(it.undone);
      uBtn.textContent = it.undone ? (msg.btnUndone || 'Undone') : (msg.btnUndo || 'Undo');
      uBtn.addEventListener('click', () => void doUndo(it.id));
      top.append(metaLeft, uBtn);

      const ttl = document.createElement('div');
      ttl.className = 'row-title';
      ttl.textContent = it.prev?.title || it.next?.title || msg.untitled || 'Untitled';

      const diff = document.createElement('div');
      diff.className = 'hist-arrow';
      diff.textContent = `${it.prev?.title || ''} → ${it.next?.title || ''}`;

      card.append(top, ttl, diff);
      wrap.appendChild(card);
    }
  }

  async function doSetMode(item, mode) {
    if (busy) return;
    if (mode === 'archive') {
      if (item.perm) {
        showToast(msg.toastPermanentBlocked || 'Permanent pin locked', true);
        return;
      }
      if (armedCid !== item.cid) {
        clearArm();
        armedCid = item.cid;
        renderConversations();
        armedTimer = setTimeout(() => {
          clearArm();
          renderConversations();
        }, 2600);
        return;
      }
      clearArm();
    } else {
      clearArm();
    }

    busy = true;
    renderConversations();
    try {
      const res = await apiPost('/api/set-mode', { cid: item.cid, mode });
      if (res?.ok && res.status) {
        const idx = conversations.findIndex((c) => c.cid === item.cid);
        if (idx >= 0) conversations[idx] = res.status;
        if (Array.isArray(res.history)) historyItems = res.history;
        const eid = res.entryId || '';
        if (mode === 'star') showToast(res.toggledOff ? msg.toastStarOff : msg.toastStarOn, false, res.toggledOff ? eid : '');
        else if (mode === 'active') showToast(res.toggledOff ? msg.toastActiveOff : msg.toastActiveOn, false, res.toggledOff ? eid : '');
        else if (mode === 'normal') showToast(msg.toastDone, false, eid);
        else if (mode === 'archive') showToast(msg.toastArchived, false, eid);
      } else {
        showToast(res?.error || msg.toastFailed || 'Failed', true);
      }
    } catch {
      showToast(msg.toastFailed || 'Failed', true);
    } finally {
      busy = false;
      renderChrome();
      renderConversations();
      renderHistory();
    }
  }

  async function doUndo(entryId) {
    if (busy) return;
    busy = true;
    renderHistory();
    try {
      const res = await apiPost('/api/undo', { entryId: entryId || '' });
      if (res?.ok) {
        if (Array.isArray(res.history)) historyItems = res.history;
        if (res.status && res.restoredCid) {
          const idx = conversations.findIndex((c) => c.cid === res.restoredCid);
          if (idx >= 0) conversations[idx] = res.status;
          else conversations.unshift(res.status);
        }
        showToast(`${msg.toastRestored || 'Restored: '}${(res.entry?.prev?.title || '').slice(0, 18)}`);
      } else {
        showToast(res?.error || msg.toastUndoFailed || 'Undo failed', true);
      }
    } catch {
      showToast(msg.toastUndoFailed || 'Undo failed', true);
    } finally {
      busy = false;
      renderChrome();
      renderConversations();
      renderHistory();
    }
  }

  async function refreshAll() {
    const seq = ++refreshSeq;
    let ok = true;
    try {
      const st = await apiGet('/api/state');
      if (seq !== refreshSeq) return { ok: true, stale: true };
      if (st?.ok) state = st;
      else ok = false;
      renderChrome();

      const [histRes, convRes] = await Promise.all([
        apiGet('/api/history').catch(() => null),
        state?.apiConfigured ? apiGet('/api/conversations').catch(() => null) : Promise.resolve(null),
      ]);
      if (seq !== refreshSeq) return { ok: true, stale: true };
      if (histRes?.ok && Array.isArray(histRes.history)) historyItems = histRes.history;
      else ok = false;
      if (state?.apiConfigured) {
        if (convRes?.ok && Array.isArray(convRes.conversations)) {
          conversations = convRes.conversations;
          conversationsTruncated = Boolean(convRes.truncated);
        } else {
          ok = false;
        }
      } else {
        conversationsTruncated = false;
      }
    } catch {
      ok = false;
    }
    initialLoaded = true;
    renderChrome();
    renderTabs();
    renderConversations();
    renderHistory();
    return { ok };
  }

  function bindEvents() {
    $('lang-btn').addEventListener('click', async () => {
      if (prefBusy) return;
      prefBusy = true;
      try {
        const cur = state?.preferences?.locale || 'en';
        const next = cur === 'zh-CN' ? 'en' : 'zh-CN';
        const res = await apiPost('/api/preferences', { locale: next }).catch(() => null);
        if (res?.ok && res.state) {
          state = res.state;
          const histRes = await apiGet('/api/history').catch(() => null);
          if (histRes?.ok && Array.isArray(histRes.history)) historyItems = histRes.history;
          renderChrome();
          renderConversations();
          renderHistory();
        } else {
          showToast(res?.error || msg.toastFailed || 'Update failed', true);
        }
      } finally {
        prefBusy = false;
      }
    });

    let refreshing = false;
    $('refresh-btn').addEventListener('click', async () => {
      if (refreshing) return;
      refreshing = true;
      const btn = $('refresh-btn');
      btn.setAttribute('data-spinning', '1');
      btn.disabled = true;
      const started = Date.now();
      let ok = true;
      try {
        const probeRes = await apiPost('/api/probe', {}).catch(() => null);
        if (!probeRes?.ok) ok = false;
        const refRes = await refreshAll();
        if (!refRes?.ok) ok = false;
      } catch {
        ok = false;
      } finally {
        const wait = Math.max(0, 420 - (Date.now() - started));
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        btn.removeAttribute('data-spinning');
        btn.disabled = false;
        refreshing = false;
        showToast(ok ? (msg.toastRefreshed || 'Refreshed') : (msg.toastFailed || 'Failed'), !ok);
      }
    });

    $('capsule-toggle-btn').addEventListener('click', async () => {
      if (prefBusy) return;
      prefBusy = true;
      try {
        const curOn = state?.preferences?.topbarCapsule !== false;
        const res = await apiPost('/api/preferences', { topbarCapsule: !curOn }).catch(() => null);
        if (res?.ok && res.state) {
          state = res.state;
          renderChrome();
        } else {
          showToast(res?.error || msg.toastFailed || 'Update failed', true);
        }
      } finally {
        prefBusy = false;
      }
    });

    async function setAutoSortMode(nextMode) {
      if (prefBusy) return;
      prefBusy = true;
      try {
        const res = await apiPost('/api/preferences', {
          autoSortPinned: nextMode,
          sortNow: nextMode !== 'off',
        }).catch(() => null);
        if (res?.ok && res.state) {
          state = res.state;
          renderChrome();
          if (nextMode !== 'off' && (state.capsule?.cdpConnected || state.capsule?.state === 'connected')) {
            showToast(msg.toastAutoSorted || 'Reordered native pinned sidebar');
          }
        } else {
          showToast(res?.error || msg.toastFailed || 'Update failed', true);
        }
      } finally {
        prefBusy = false;
      }
    }
    $('sort-off').addEventListener('click', () => void setAutoSortMode('off'));
    $('sort-star').addEventListener('click', () => void setAutoSortMode('star-first'));
    $('sort-active').addEventListener('click', () => void setAutoSortMode('active-first'));

    $('capsule-guide-btn').addEventListener('click', () => {
      guideOpen = !guideOpen;
      renderChrome();
    });

    $('copy-flag-btn').addEventListener('click', async () => {
      const txt = $('flag-code').textContent || '';
      try {
        await navigator.clipboard.writeText(txt);
      } catch {
        const ta = document.createElement('textarea');
        ta.value = txt;
        ta.setAttribute('readonly', '');
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      $('copy-flag-btn').textContent = msg.capsuleGuideCopied || 'Copied';
      setTimeout(() => {
        $('copy-flag-btn').textContent = msg.capsuleGuideCopy || 'Copy';
      }, 1500);
    });

    $('tab-chats').addEventListener('click', () => { clearArm(); activeTab = 'chats'; renderTabs(); renderConversations(); });
    $('tab-history').addEventListener('click', () => { clearArm(); activeTab = 'history'; renderTabs(); });
    $('flt-all').addEventListener('click', () => { clearArm(); filterMode = 'all'; renderTabs(); renderConversations(); });
    $('flt-permanent').addEventListener('click', () => { clearArm(); filterMode = 'permanent'; renderTabs(); renderConversations(); });
    $('flt-active').addEventListener('click', () => { clearArm(); filterMode = 'active'; renderTabs(); renderConversations(); });
    $('flt-archived').addEventListener('click', () => { clearArm(); filterMode = 'archived'; renderTabs(); renderConversations(); });
    $('search-input').addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      renderConversations();
    });
    $('toast-undo').addEventListener('click', () => {
      if (toastEntryId) void doUndo(toastEntryId);
    });
  }

  syncHostTheme();
  try {
    const themeMo = new MutationObserver(syncHostTheme);
    themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style'] });
    if (document.body) themeMo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  } catch {}
  bindEvents();
  renderConversations();
  void refreshAll();
  setInterval(() => {
    if (!document.hidden && !busy) void refreshAll();
  }, 15000);
})();
