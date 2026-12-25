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
  let sortBy = 'recent'; // 'recent' | 'title'
  let showArchivedMatches = false;
  let batchMode = false;
  let selectedCids = new Set();
  let batchArchArmed = false;
  let batchArchTimer = 0;
  let renamingCid = '';
  let renameDraft = '';
  let guideOpen = false;
  let armedCid = '';
  let armedTimer = 0;
  let toastTimer = 0;
  let toastEntryId = '';
  let copyTimer = 0;
  let copyFeedback = '';
  let busy = false;
  let prefBusy = false;
  let lastConvSig = '';
  let lastHistSig = '';

  function clipText(str, maxChars) {
    return Array.from(String(str || '')).slice(0, maxChars).join('');
  }

  function fmtTpl(tpl, vars = {}) {
    return String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  }

  function stripPrefixes(title) {
    let s = String(title || '').trim();
    while (true) {
      if (s.startsWith('★')) s = s.slice(1).trimStart();
      else if (s.startsWith('//')) s = s.slice(2).trimStart();
      else if (s.startsWith('▸')) s = s.slice(1).trimStart();
      else break;
    }
    return s;
  }

  function hasExactToken(tokens, candidates) {
    for (const c of candidates) {
      if (tokens.includes(c)) return true;
    }
    return false;
  }

  function syncHostTheme() {
    const html = document.documentElement;
    const explicit = (
      html.getAttribute?.('data-ag-cs-theme') ||
      html.getAttribute?.('data-theme') ||
      ''
    ).toLowerCase();
    if (explicit === 'light' || explicit === 'dark') {
      html.setAttribute('data-at-theme', explicit);
      return;
    }
    const tokens = `${html.className || ''} ${document.body?.className || ''}`
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const cs = (html.style?.colorScheme || '').toLowerCase();
    if (hasExactToken(tokens, ['theme-light', 'light-theme', 'light']) || cs === 'light') {
      html.setAttribute('data-at-theme', 'light');
      return;
    }
    if (hasExactToken(tokens, ['theme-dark', 'dark-theme', 'dark']) || cs === 'dark') {
      html.setAttribute('data-at-theme', 'dark');
      return;
    }
    html.removeAttribute('data-at-theme');
  }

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

  async function copyText(txt) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(txt);
        return true;
      }
    } catch {}
    try {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.setAttribute('readonly', '');
      ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;opacity:0;pointer-events:none';
      document.body.appendChild(ta);
      ta.select();
      const ok = Boolean(document.execCommand?.('copy'));
      ta.remove();
      return ok;
    } catch {
      return false;
    }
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
    }, toastEntryId ? 4800 : 2200);
  }

  function clearArm() {
    armedCid = '';
    if (armedTimer) {
      clearTimeout(armedTimer);
      armedTimer = 0;
    }
  }

  function clearBatchArm() {
    batchArchArmed = false;
    if (batchArchTimer) {
      clearTimeout(batchArchTimer);
      batchArchTimer = 0;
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

  function stateLabel(snap) {
    if (!snap || typeof snap !== 'object') return msg.stateNormal || 'Open';
    if (snap.archived) return msg.stateArchived || 'Archived';
    const t = String(snap.title || '').trimStart();
    if (snap.pinned && (t.startsWith('★') || t.startsWith('//'))) return msg.stateStar || '★ Pin';
    if (snap.pinned) return msg.stateActive || '▸ Active';
    return msg.stateNormal || 'Open';
  }

  function setSegButtonContent(btn, label, count) {
    if (!btn) return;
    btn.textContent = '';
    const txt = document.createElement('span');
    txt.textContent = label;
    btn.appendChild(txt);
    if (initialLoaded && state?.apiConfigured && typeof count === 'number') {
      const cnt = document.createElement('span');
      cnt.className = 'seg-cnt';
      cnt.textContent = String(count);
      btn.appendChild(cnt);
    }
  }

  function computeCounts() {
    let openCount = 0;
    let permCount = 0;
    let activeCount = 0;
    let archivedCount = 0;
    for (const c of conversations) {
      if (c.archived) {
        archivedCount++;
      } else {
        openCount++;
        if (c.mode === 'star') permCount++;
        else if (c.mode === 'active') activeCount++;
      }
    }
    return { openCount, permCount, activeCount, archivedCount };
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
    $('app-ver').textContent = state.version ? `v${state.version}` : '';
    $('app-sub').textContent = msg.subtitle || '';
    $('lang-btn').textContent = msg.langSwitch || 'EN';
    $('lang-btn').title = msg.langSwitchTitle || '';
    $('refresh-btn').title = msg.refresh || 'Refresh';
    $('refresh-btn').setAttribute('aria-label', msg.refresh || 'Refresh');
    $('tab-chats').textContent = msg.tabConversations || 'Chats';
    $('tab-history-label').textContent = msg.tabHistory || 'Undo History';
    $('safe-badge').textContent = msg.safeBadge || '';

    const counts = computeCounts();
    setSegButtonContent($('flt-all'), msg.filterAll || 'All', counts.openCount);
    setSegButtonContent($('flt-permanent'), msg.filterPermanent || '★ Pin', counts.permCount);
    setSegButtonContent($('flt-active'), msg.filterActive || '▸ Active', counts.activeCount);
    setSegButtonContent($('flt-archived'), msg.filterArchived || 'Archived', counts.archivedCount);

    $('search-input').placeholder = msg.searchPlaceholder || 'Filter…';
    const sortBtn = $('sort-toggle-btn');
    if (sortBtn) {
      sortBtn.textContent = sortBy === 'title' ? (msg.sortTitle || 'A–Z') : (msg.sortRecent || 'Recent');
      sortBtn.title = msg.tipSortToggle || 'Toggle sort order';
      sortBtn.setAttribute('data-active', sortBy === 'title' ? '1' : '0');
    }
    const batchBtn = $('batch-toggle-btn');
    if (batchBtn) {
      batchBtn.textContent = batchMode ? (msg.btnBatchExit || 'Done') : (msg.btnBatch || 'Batch');
      batchBtn.setAttribute('data-active', batchMode ? '1' : '0');
    }

    const cap = state.capsule || { state: 'no-debug-port', enabled: true };
    const card = $('capsule-card');
    card.setAttribute('data-state', cap.state || 'no-debug-port');
    let statusText = msg.capsuleStatusNoDebug;
    if (cap.state === 'connected') statusText = msg.capsuleStatusConnected;
    else if (cap.state === 'waiting-page') statusText = msg.capsuleStatusWaiting;
    else if (cap.state === 'disabled') statusText = msg.capsuleStatusDisabled;
    else if (cap.state === 'error') statusText = msg.capsuleStatusError;
    $('capsule-status-text').textContent = statusText || '';

    const toggleBtn = $('capsule-toggle-btn');
    toggleBtn.textContent = cap.enabled ? (msg.capsuleToggleOff || 'Hide') : (msg.capsuleToggleOn || 'Enable');

    const portOpenWaiting = cap.state === 'waiting-page';
    const needsGuide =
      (cap.enabled && cap.state !== 'connected' && !portOpenWaiting) ||
      (state.preferences?.autoSortPinned !== 'off' && !cap.cdpConnected && !portOpenWaiting);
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
    const cdpReady = Boolean(cap.cdpConnected || cap.state === 'connected' || portOpenWaiting);
    sortHint.textContent = msg.autoSortNeedDebug || '';
    sortHint.hidden = autoSort === 'off' || cdpReady;

    const guideBox = $('guide-box');
    guideBox.hidden = !guideOpen;
    $('guide-title').textContent = msg.capsuleGuideTitle || '';
    $('guide-intro').textContent = msg.capsuleGuideIntro || '';
    $('flag-code').textContent = cap.debugFlags || '--remote-debugging-port=0 --remote-debugging-address=127.0.0.1';
    if (!copyFeedback) {
      $('copy-flag-btn').textContent = msg.capsuleGuideCopy || 'Copy';
    }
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

  function sortList(list) {
    const arr = [...list];
    if (sortBy === 'title') {
      const loc = state?.preferences?.locale || 'en';
      arr.sort((a, b) =>
        stripPrefixes(a.title || '').localeCompare(stripPrefixes(b.title || ''), loc, { sensitivity: 'base' })
      );
      return arr;
    }
    arr.sort((a, b) => {
      const ta = Date.parse(a.updateTime || '') || 0;
      const tb = Date.parse(b.updateTime || '') || 0;
      return tb - ta;
    });
    return arr;
  }

  function getFilteredConversations() {
    const q = searchQuery.trim().toLowerCase();
    const matchesQuery = (c) => !q || (c.title || '').toLowerCase().includes(q);
    const primary = conversations.filter((c) => {
      if (filterMode === 'all' && c.archived) return false;
      if (filterMode === 'permanent' && c.mode !== 'star') return false;
      if (filterMode === 'active' && c.mode !== 'active') return false;
      if (filterMode === 'archived' && !c.archived) return false;
      return matchesQuery(c);
    });
    const archivedMatches =
      filterMode === 'all' && q
        ? conversations.filter((c) => c.archived && matchesQuery(c))
        : [];
    return { primary, archivedMatches };
  }

  function renderBatchBar(visibleItems) {
    const bar = $('batch-bar');
    if (!bar) return;
    if (!batchMode || activeTab !== 'chats' || !state?.apiConfigured) {
      bar.hidden = true;
      return;
    }
    // Prune stale selections no longer in conversations
    const existing = new Set(conversations.map((c) => c.cid));
    for (const id of [...selectedCids]) {
      if (!existing.has(id)) selectedCids.delete(id);
    }
    bar.hidden = false;
    const count = selectedCids.size;
    $('batch-count').textContent = fmtTpl(msg.batchSelected || '{n} selected', { n: count });
    $('batch-select-all').textContent = msg.batchSelectAll || 'Select visible';
    $('batch-clear').textContent = msg.batchSelectNone || 'Clear';

    const selectedList = conversations.filter((c) => selectedCids.has(c.cid));
    const allSelectedArchived = count > 0 && selectedList.every((c) => c.archived);
    const showRestore = filterMode === 'archived' || allSelectedArchived;

    const doneBtn = $('batch-done-btn');
    const restoreBtn = $('batch-restore-btn');
    const archBtn = $('batch-archive-btn');
    doneBtn.hidden = showRestore;
    restoreBtn.hidden = !showRestore;
    archBtn.hidden = filterMode === 'archived';

    doneBtn.textContent = msg.batchDone || 'Batch Done';
    restoreBtn.textContent = msg.batchRestore || 'Batch Restore';
    if (batchArchArmed) {
      archBtn.setAttribute('data-armed', '1');
      archBtn.textContent = fmtTpl(msg.batchConfirmArchive || 'Archive ({n})?', { n: count });
    } else {
      archBtn.removeAttribute('data-armed');
      archBtn.textContent = msg.batchArchive || 'Batch Archive';
    }
    doneBtn.disabled = busy || count === 0;
    restoreBtn.disabled = busy || count === 0;
    archBtn.disabled = busy || count === 0;
    $('batch-select-all').disabled = busy || !visibleItems.length;
    $('batch-clear').disabled = busy || count === 0;
  }

  async function doFocusChat(item) {
    if (!item?.cid) return;
    try {
      const res = await apiPost('/api/focus', { cid: item.cid });
      if (res?.ok) {
        showToast(msg.toastJumped || 'Switched conversation');
        return;
      }
    } catch {}
    const copied = await copyText(item.title || item.cid);
    showToast(
      copied ? (msg.toastCopiedTitle || 'Title copied') : (msg.toastCopyFailed || 'Copy failed'),
      !copied
    );
  }

  async function doRename(item, nextRaw) {
    if (busy) return;
    const trimmed = String(nextRaw || '').trim();
    if (!stripPrefixes(trimmed)) {
      showToast(msg.toastRenameEmpty || 'Title cannot be empty', true);
      return;
    }
    refreshSeq++;
    busy = true;
    try {
      const res = await apiPost('/api/rename', { cid: item.cid, title: trimmed });
      if (res?.ok && res.status) {
        renamingCid = '';
        renameDraft = '';
        const idx = conversations.findIndex((c) => c.cid === item.cid);
        if (idx >= 0) conversations[idx] = res.status;
        if (Array.isArray(res.history)) historyItems = res.history;
        if (res.historyPersistError) {
          showToast(msg.toastHistorySaveWarn || 'Undo history failed to save', true);
        } else if (!res.unchanged) {
          showToast(msg.toastRenamed || 'Title updated', false, res.entryId || '');
        }
      } else {
        showToast(res?.error || msg.toastFailed || 'Failed', true);
      }
    } catch {
      showToast(msg.toastFailed || 'Failed', true);
    } finally {
      busy = false;
      renderChrome();
      renderConversations(true);
      renderHistory(true);
    }
  }

  function makeConvRow(item) {
    const card = document.createElement('div');
    card.className = 'row-card';
    const isSelected = batchMode && selectedCids.has(item.cid);
    if (isSelected) card.setAttribute('data-selected', '1');

    if (renamingCid === item.cid) {
      const row = document.createElement('div');
      row.className = 'rename-row';
      const inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'rename-input';
      inp.value = renameDraft;
      inp.placeholder = msg.renamePlaceholder || 'New title…';
      inp.addEventListener('input', (e) => { renameDraft = e.target.value; });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); void doRename(item, renameDraft); }
        else if (e.key === 'Escape') {
          e.preventDefault();
          renamingCid = '';
          renameDraft = '';
          renderConversations(true);
        }
      });
      const bSave = document.createElement('button');
      bSave.type = 'button';
      bSave.className = 'mini-btn primary';
      bSave.disabled = busy;
      bSave.textContent = msg.btnSave || 'Save';
      bSave.addEventListener('click', () => void doRename(item, renameDraft));

      const bCancel = document.createElement('button');
      bCancel.type = 'button';
      bCancel.className = 'mini-btn';
      bCancel.disabled = busy;
      bCancel.textContent = msg.btnCancel || 'Cancel';
      bCancel.addEventListener('click', () => {
        renamingCid = '';
        renameDraft = '';
        renderConversations(true);
      });
      row.append(inp, bSave, bCancel);
      card.appendChild(row);
      setTimeout(() => { try { inp.focus?.(); inp.select?.(); } catch {} }, 0);
      return card;
    }

    const top = document.createElement('div');
    top.className = 'row-top';

    if (batchMode) {
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'row-check';
      chk.checked = isSelected;
      chk.addEventListener('change', (e) => {
        e.stopPropagation();
        clearBatchArm();
        if (chk.checked) selectedCids.add(item.cid);
        else selectedCids.delete(item.cid);
        renderConversations(true);
      });
      top.appendChild(chk);
    }

    const displayTitle = item.title || msg.untitled || 'Untitled';
    const ttl = document.createElement('button');
    ttl.type = 'button';
    ttl.className = 'row-title-btn';
    ttl.textContent = displayTitle;
    ttl.title = batchMode ? displayTitle : `${displayTitle}\n${msg.tipOpenChat || 'Click to open'}`;
    ttl.addEventListener('click', () => {
      if (batchMode) {
        clearBatchArm();
        if (selectedCids.has(item.cid)) selectedCids.delete(item.cid);
        else selectedCids.add(item.cid);
        renderConversations(true);
        return;
      }
      void doFocusChat(item);
    });
    top.appendChild(ttl);

    if (item.isRunning) {
      const rp = document.createElement('span');
      rp.className = 'run-pill';
      rp.title = msg.tipRunning || 'Running';
      const dot = document.createElement('span');
      dot.className = 'run-dot';
      const lbl = document.createElement('span');
      lbl.textContent = msg.badgeRunning || 'Running';
      rp.append(dot, lbl);
      top.appendChild(rp);
    }

    const meta = document.createElement('span');
    meta.className = 'row-meta';
    meta.textContent = fmtTime(item.updateTime);
    top.appendChild(meta);

    if (batchMode) {
      card.appendChild(top);
      return card;
    }

    const acts = document.createElement('div');
    acts.className = 'row-actions';

    const isStar = item.mode === 'star';
    const isActive = item.mode === 'active';

    const bStar = document.createElement('button');
    bStar.type = 'button';
    bStar.className = 'act-btn star';
    bStar.setAttribute('data-on', isStar ? '1' : '0');
    bStar.textContent = item.slashLocked ? (msg.btnStarSlash || '// Pin') : (msg.btnStar || '★ Pin');
    bStar.title = isStar
      ? (item.slashLocked ? (msg.tipStarSlashOn || '') : (msg.tipStarOn || ''))
      : (msg.tipStarOff || '');
    bStar.disabled = busy;
    bStar.addEventListener('click', () => void doSetMode(item, 'star'));

    const bAct = document.createElement('button');
    bAct.type = 'button';
    bAct.className = 'act-btn active';
    bAct.setAttribute('data-on', isActive ? '1' : '0');
    bAct.textContent = msg.btnActive || '▸ Active';
    bAct.title = isActive ? (msg.tipActiveOn || '') : (msg.tipActiveOff || '');
    bAct.disabled = busy;
    bAct.addEventListener('click', () => void doSetMode(item, 'active'));

    const bDone = document.createElement('button');
    bDone.type = 'button';
    bDone.className = 'act-btn';
    bDone.textContent = item.archived ? (msg.btnRestore || 'Restore') : (msg.btnDone || 'Done');
    bDone.title = item.archived ? (msg.tipRestore || '') : (msg.tipDone || '');
    bDone.disabled = busy || item.mode === 'normal';
    bDone.addEventListener('click', () => void doSetMode(item, 'normal'));

    const bArch = document.createElement('button');
    bArch.type = 'button';
    bArch.className = 'act-btn arch';
    const isArmed = armedCid === item.cid;
    if (isArmed) bArch.setAttribute('data-armed', '1');
    bArch.textContent = isArmed ? (msg.btnConfirm || 'Sure?') : (msg.btnArchive || 'Archive');
    bArch.title = isArmed ? (msg.tipArchiveArmed || '') : (msg.tipArchive || '');
    bArch.disabled = busy || item.archived;
    bArch.addEventListener('click', () => void doSetMode(item, 'archive'));

    const bRen = document.createElement('button');
    bRen.type = 'button';
    bRen.className = 'act-btn';
    bRen.textContent = msg.btnRename || 'Rename';
    bRen.title = msg.tipRename || 'Rename';
    bRen.disabled = busy;
    bRen.addEventListener('click', () => {
      clearArm();
      renamingCid = item.cid;
      renameDraft = stripPrefixes(item.title || '');
      renderConversations(true);
    });

    acts.append(bStar, bAct, bDone, bArch, bRen);
    card.append(top, acts);
    return card;
  }

  function computeConvSignature() {
    return JSON.stringify([
      initialLoaded,
      Boolean(state?.apiConfigured),
      state?.preferences?.locale || 'en',
      filterMode,
      searchQuery,
      sortBy,
      showArchivedMatches,
      batchMode,
      [...selectedCids].sort(),
      batchArchArmed,
      renamingCid,
      armedCid,
      busy,
      conversationsTruncated,
      conversations.map((c) => [c.cid, c.title, c.mode, c.archived, c.isRunning, c.updateTime]),
    ]);
  }

  function renderConversations(force = false) {
    if (!force && renamingCid) return;
    const sig = computeConvSignature();
    if (!force && sig === lastConvSig) return;
    lastConvSig = sig;

    const wrap = $('chats-list');
    wrap.textContent = '';

    if (!initialLoaded) {
      const box = document.createElement('div');
      box.className = 'empty-state';
      box.textContent = msg.convLoading || 'Loading conversations…';
      wrap.appendChild(box);
      renderBatchBar([]);
      return;
    }

    if (state && !state.apiConfigured) {
      const box = document.createElement('div');
      box.className = 'empty-state';
      box.textContent = msg.convOffline || 'Offline';
      wrap.appendChild(box);
      renderBatchBar([]);
      return;
    }

    const { primary, archivedMatches } = getFilteredConversations();
    const visibleForBatch = showArchivedMatches ? [...primary, ...archivedMatches] : primary;

    if (!primary.length && !archivedMatches.length) {
      const box = document.createElement('div');
      box.className = 'empty-state';
      box.textContent = msg.convEmpty || 'No matching conversations';
      wrap.appendChild(box);
      renderBatchBar([]);
      return;
    }

    const groups = [
      { key: 'star', label: msg.sectionPermanent || 'Permanent', items: [] },
      { key: 'active', label: msg.sectionActive || 'Active', items: [] },
      { key: 'normal', label: msg.sectionNormal || 'Open', items: [] },
      { key: 'archived', label: msg.sectionArchived || 'Archived', items: [] },
    ];
    const byKey = new Map(groups.map((g) => [g.key, g]));
    for (const item of primary) {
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
      for (const item of sortList(g.items)) wrap.appendChild(makeConvRow(item));
    }

    if (archivedMatches.length) {
      const banner = document.createElement('div');
      banner.className = 'archived-banner';
      const info = document.createElement('span');
      info.textContent = fmtTpl(msg.searchArchivedBanner || '{n} more matches in Archived', {
        n: archivedMatches.length,
      });
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'link-btn';
      toggle.textContent = showArchivedMatches
        ? (msg.searchArchivedHide || 'Hide')
        : (msg.searchArchivedShow || 'Show');
      toggle.addEventListener('click', () => {
        showArchivedMatches = !showArchivedMatches;
        renderConversations(true);
      });
      banner.append(info, toggle);
      wrap.appendChild(banner);
      if (showArchivedMatches) {
        for (const item of sortList(archivedMatches)) wrap.appendChild(makeConvRow(item));
      }
    }

    if (conversationsTruncated) {
      const note = document.createElement('div');
      note.className = 'trunc-note';
      note.textContent = msg.convTruncated || 'Showing the most recent 2,000 conversations; older items are omitted.';
      wrap.appendChild(note);
    }
    renderBatchBar(visibleForBatch);
  }

  function renderHistory(force = false) {
    const sig = JSON.stringify([
      state?.preferences?.locale || 'en',
      busy,
      historyItems.map((h) => [h.id, h.undone, h.label]),
    ]);
    if (!force && sig === lastHistSig) return;
    lastHistSig = sig;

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

      const diff = document.createElement('div');
      diff.className = 'hist-arrow';

      if (it.kind === 'batch' && Array.isArray(it.items)) {
        ttl.textContent = fmtTpl(msg.histBatchSummary || '{n} conversations', { n: it.items.length });
        const preview = it.items
          .slice(0, 3)
          .map((x) => x.prev?.title || x.next?.title || x.cid?.slice(0, 8))
          .join(' · ');
        diff.textContent = it.items.length > 3 ? `${preview} …` : preview;
        diff.title = it.items.map((x) => x.prev?.title || x.next?.title || x.cid).join('\n');
      } else {
        ttl.textContent = it.prev?.title || it.next?.title || msg.untitled || 'Untitled';
        const prevState = stateLabel(it.prev);
        const nextState = stateLabel(it.next);
        const prevTitle = it.prev?.title || '';
        const nextTitle = it.next?.title || '';
        if (prevState !== nextState) {
          diff.textContent = `${prevState} → ${nextState}`;
        } else if (prevTitle !== nextTitle) {
          diff.textContent = `${prevTitle} → ${nextTitle}`;
        } else {
          diff.textContent = `${prevState} → ${nextState}`;
        }
        diff.title = `[${prevState}] ${prevTitle} → [${nextState}] ${nextTitle}`;
      }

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
        renderConversations(true);
        if (item.isRunning) {
          showToast(msg.toastRunningArchiveWarn || 'Chat is currently running! Click again to archive', true);
        }
        armedTimer = setTimeout(() => {
          clearArm();
          renderConversations(true);
        }, 2600);
        return;
      }
      clearArm();
    } else {
      clearArm();
    }

    refreshSeq++;
    busy = true;
    renderConversations(true);
    try {
      const res = await apiPost('/api/set-mode', { cid: item.cid, mode });
      if (res?.ok && res.status) {
        const idx = conversations.findIndex((c) => c.cid === item.cid);
        if (idx >= 0) conversations[idx] = res.status;
        if (Array.isArray(res.history)) historyItems = res.history;
        if (res.historyPersistError) {
          showToast(msg.toastHistorySaveWarn || 'Undo history failed to save', true);
        } else {
          const eid = res.entryId || '';
          if (mode === 'star') showToast(res.toggledOff ? msg.toastStarOff : msg.toastStarOn, false, eid);
          else if (mode === 'active') showToast(res.toggledOff ? msg.toastActiveOff : msg.toastActiveOn, false, eid);
          else if (mode === 'normal') showToast(res.wasArchived ? msg.toastUnarchived : msg.toastDone, false, eid);
          else if (mode === 'archive') showToast(msg.toastArchived, false, eid);
        }
      } else {
        showToast(res?.error || msg.toastFailed || 'Failed', true);
      }
    } catch {
      showToast(msg.toastFailed || 'Failed', true);
    } finally {
      busy = false;
      renderChrome();
      renderConversations(true);
      renderHistory(true);
    }
  }

  async function doBatch(mode) {
    if (busy || selectedCids.size === 0) return;
    if (mode === 'archive') {
      if (!batchArchArmed) {
        batchArchArmed = true;
        renderConversations(true);
        const hasRunning = conversations.some((c) => selectedCids.has(c.cid) && c.isRunning);
        if (hasRunning) {
          showToast(msg.toastRunningArchiveWarn || 'Running chat selected! Click again to archive', true);
        }
        batchArchTimer = setTimeout(() => {
          clearBatchArm();
          renderConversations(true);
        }, 3200);
        return;
      }
      clearBatchArm();
    } else {
      clearBatchArm();
    }

    refreshSeq++;
    busy = true;
    renderConversations(true);
    try {
      const res = await apiPost('/api/batch-set-mode', { cids: [...selectedCids], mode });
      if (res?.ok) {
        if (Array.isArray(res.statuses)) {
          for (const st of res.statuses) {
            const idx = conversations.findIndex((c) => c.cid === st.cid);
            if (idx >= 0) conversations[idx] = st;
          }
        }
        if (Array.isArray(res.history)) historyItems = res.history;
        selectedCids.clear();
        if (res.historyPersistError) {
          showToast(msg.toastHistorySaveWarn || 'Undo history failed to save', true);
        } else {
          const tpl =
            mode === 'archive'
              ? msg.toastBatchArchived
              : res.isBatchRestore
                ? msg.toastBatchRestored
                : msg.toastBatchDone;
          let text = fmtTpl(tpl || 'Updated {n}', { n: res.count });
          if (res.skippedPermanent > 0) {
            text += ` · ${fmtTpl(msg.batchSkippedPerm || 'Skipped {n}', { n: res.skippedPermanent })}`;
          }
          showToast(text, false, res.entryId || '');
        }
      } else {
        showToast(res?.error || msg.batchNoEligible || msg.toastFailed || 'Failed', true);
      }
    } catch {
      showToast(msg.toastFailed || 'Failed', true);
    } finally {
      busy = false;
      renderChrome();
      renderConversations(true);
      renderHistory(true);
    }
  }

  async function doUndo(entryId) {
    if (busy) return;
    refreshSeq++;
    busy = true;
    renderHistory(true);
    try {
      const res = await apiPost('/api/undo', { entryId: entryId || '' });
      if (res?.ok) {
        if (Array.isArray(res.history)) historyItems = res.history;
        if (res.isBatch && Array.isArray(res.statuses)) {
          for (const st of res.statuses) {
            const idx = conversations.findIndex((c) => c.cid === st.cid);
            if (idx >= 0) conversations[idx] = st;
            else conversations.unshift(st);
          }
          if (res.historyPersistError) {
            showToast(msg.toastHistorySaveWarn || 'Undo history failed to save', true);
          } else {
            const text = res.skippedCount
              ? fmtTpl(msg.toastBatchPartialConflict || 'Restored {ok}, skipped {skip}', {
                  ok: res.restoredCount,
                  skip: res.skippedCount,
                })
              : fmtTpl(msg.toastBatchUndoRestored || 'Restored batch of {n}', { n: res.restoredCount });
            showToast(text, Boolean(res.skippedCount));
          }
        } else {
          if (res.status && res.restoredCid) {
            const idx = conversations.findIndex((c) => c.cid === res.restoredCid);
            if (idx >= 0) conversations[idx] = res.status;
            else conversations.unshift(res.status);
          }
          if (res.historyPersistError) {
            showToast(msg.toastHistorySaveWarn || 'Undo history failed to save', true);
          } else {
            showToast(`${msg.toastRestored || 'Restored: '}${clipText(res.entry?.prev?.title || '', 18)}`);
          }
        }
      } else {
        showToast(res?.error || msg.toastUndoFailed || 'Undo failed', true);
      }
    } catch {
      showToast(msg.toastUndoFailed || 'Undo failed', true);
    } finally {
      busy = false;
      renderChrome();
      renderConversations(true);
      renderHistory(true);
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
    if (seq !== refreshSeq) return { ok: true, stale: true };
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
      refreshSeq++;
      try {
        const cur = state?.preferences?.locale || 'en';
        const next = cur === 'zh-CN' ? 'en' : 'zh-CN';
        const res = await apiPost('/api/preferences', { locale: next }).catch(() => null);
        if (res?.ok && res.state) {
          state = res.state;
          const histRes = await apiGet('/api/history').catch(() => null);
          if (histRes?.ok && Array.isArray(histRes.history)) historyItems = histRes.history;
          renderChrome();
          renderConversations(true);
          renderHistory(true);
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
      refreshSeq++;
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
      refreshSeq++;
      try {
        const res = await apiPost('/api/preferences', {
          autoSortPinned: nextMode,
          sortNow: nextMode !== 'off',
        }).catch(() => null);
        if (res?.ok && res.state) {
          state = res.state;
          renderChrome();
          if (nextMode !== 'off' && (state.capsule?.cdpConnected || state.capsule?.state === 'connected')) {
            if (res.sorted) {
              showToast(msg.toastAutoSorted || 'Reordered native pinned sidebar');
            } else {
              showToast(msg.toastAutoSortFailed || 'Could not reorder native sidebar', true);
            }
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
      const ok = await copyText(txt);
      copyFeedback = ok
        ? (msg.capsuleGuideCopied || 'Copied')
        : (msg.capsuleGuideCopyFailed || 'Copy failed');
      $('copy-flag-btn').textContent = copyFeedback;
      if (!ok) showToast(msg.toastCopyFailed || 'Copy failed', true);
      if (copyTimer) clearTimeout(copyTimer);
      copyTimer = setTimeout(() => {
        copyTimer = 0;
        copyFeedback = '';
        $('copy-flag-btn').textContent = msg.capsuleGuideCopy || 'Copy';
      }, 1500);
    });

    $('sort-toggle-btn').addEventListener('click', () => {
      sortBy = sortBy === 'recent' ? 'title' : 'recent';
      renderChrome();
      renderConversations(true);
    });

    $('batch-toggle-btn').addEventListener('click', () => {
      clearArm();
      clearBatchArm();
      renamingCid = '';
      batchMode = !batchMode;
      if (!batchMode) selectedCids.clear();
      renderChrome();
      renderConversations(true);
    });

    $('batch-select-all').addEventListener('click', () => {
      clearBatchArm();
      const { primary, archivedMatches } = getFilteredConversations();
      const list = showArchivedMatches ? [...primary, ...archivedMatches] : primary;
      for (const item of list) selectedCids.add(item.cid);
      renderConversations(true);
    });

    $('batch-clear').addEventListener('click', () => {
      clearBatchArm();
      selectedCids.clear();
      renderConversations(true);
    });

    $('batch-done-btn').addEventListener('click', () => void doBatch('normal'));
    $('batch-restore-btn').addEventListener('click', () => void doBatch('normal'));
    $('batch-archive-btn').addEventListener('click', () => void doBatch('archive'));

    $('tab-chats').addEventListener('click', () => { clearArm(); clearBatchArm(); activeTab = 'chats'; renderTabs(); renderConversations(true); });
    $('tab-history').addEventListener('click', () => { clearArm(); clearBatchArm(); activeTab = 'history'; renderTabs(); renderHistory(true); });
    $('flt-all').addEventListener('click', () => { clearArm(); clearBatchArm(); filterMode = 'all'; showArchivedMatches = false; renderTabs(); renderConversations(true); });
    $('flt-permanent').addEventListener('click', () => { clearArm(); clearBatchArm(); filterMode = 'permanent'; showArchivedMatches = false; renderTabs(); renderConversations(true); });
    $('flt-active').addEventListener('click', () => { clearArm(); clearBatchArm(); filterMode = 'active'; showArchivedMatches = false; renderTabs(); renderConversations(true); });
    $('flt-archived').addEventListener('click', () => { clearArm(); clearBatchArm(); filterMode = 'archived'; showArchivedMatches = false; renderTabs(); renderConversations(true); });
    $('search-input').addEventListener('input', (e) => {
      searchQuery = e.target.value || '';
      if (!searchQuery.trim()) showArchivedMatches = false;
      renderConversations(true);
    });
    $('toast-undo').addEventListener('click', () => {
      if (toastEntryId) void doUndo(toastEntryId);
    });
  }

  syncHostTheme();
  try {
    const themeMo = new MutationObserver(syncHostTheme);
    themeMo.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-ag-cs-theme', 'data-theme'] });
    if (document.body) themeMo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
  } catch {}
  bindEvents();
  renderConversations();
  void refreshAll();
  setInterval(() => {
    if (!document.hidden && !busy && !renamingCid) void refreshAll();
  }, 15000);
})();
