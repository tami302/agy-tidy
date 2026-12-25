// AGY Tidy — Injected Conversation Topbar Status Capsule (Zero External Dependencies)
(function (W) {
  'use strict';
  if (!W || W.__agyTidyTopbar?.alive) return;
  const D = W.document;
  const ROOT_ID = 'agy-tidy-topbar';
  const STYLE_ID = 'agy-tidy-topbar-css';
  const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  let alive = false;
  let showCapsule = true;
  let autoSortPinned = 'off';
  let eventsBound = false;
  let msg = {};
  let locale = 'en';
  const pending = new Map();
  let seq = 1;

  function bindConvResolve() {
    W.__agyTidyConvResolve = (id, resp) => {
      const e = pending.get(Number(id));
      if (!e) return;
      pending.delete(Number(id));
      clearTimeout(e.timer);
      e.resolve(resp || { ok: false });
    };
  }
  bindConvResolve();

  function callConv(action, payload = {}) {
    if (typeof W.__agyTidyConvCall !== 'function') {
      return Promise.resolve({ ok: false, offline: true });
    }
    const id = seq++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pending.delete(id)) resolve({ ok: false, timeout: true });
      }, 18000);
      pending.set(id, { resolve, timer });
      try {
        W.__agyTidyConvCall(JSON.stringify({ id, action, payload: { ...payload, locale } }));
      } catch {
        pending.delete(id);
        clearTimeout(timer);
        resolve({ ok: false });
      }
    });
  }

  let root = null;
  let settingsBtn = null;
  let starBtn = null;
  let activeBtn = null;
  let doneBtn = null;
  let archBtn = null;
  let histBtn = null;
  let pop = null;
  let popHead = null;
  let popList = null;
  let toast = null;
  let toastMsg = null;
  let toastUndo = null;
  let toastEntryId = '';
  let popOpen = false;
  let popDismissBound = false;
  let curCid = '';
  let curStatus = null;
  let busy = false;
  let syncTimer = 0;
  let moTimer = 0;
  let clickTimer = 0;
  let archArmed = false;
  let archTimer = 0;
  let toastTimer = 0;
  let lastFetchCid = '';
  let lastFetchAt = 0;
  let lastTitle = '';
  let obs = null;
  let themeObs = null;
  let layoutRo = null;
  let observedEls = new Set();
  let lastConvView = null;
  let lastMoreBtn = null;
  let trackRaf = 0;
  let trackUntil = 0;
  let stableFrames = 0;
  let lastPosKey = '';
  let hasValidPos = false;
  let colorMql = null;

  const SETTINGS_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>';
  const ARCHIVE_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="5" rx="1"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/></svg>';
  const HISTORY_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>';

  function clipText(str, maxChars) {
    return Array.from(String(str || '')).slice(0, maxChars).join('');
  }

  function fmtTpl(tpl, vars = {}) {
    return String(tpl || '').replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
  }

  function detectTheme() {
    const html = D.documentElement;
    const explicit = html?.getAttribute?.('data-ag-cs-theme') || html?.getAttribute?.('data-theme');
    if (explicit === 'light' || explicit === 'dark') return explicit;
    for (const el of [D.body, html]) {
      const cl = el?.classList;
      if (!cl) continue;
      if (cl.contains('theme-light') || cl.contains('light-theme') || cl.contains('light')) return 'light';
      if (cl.contains('theme-dark') || cl.contains('dark-theme') || cl.contains('dark')) return 'dark';
    }
    const cs = html?.style?.colorScheme;
    if (cs === 'light' || cs === 'dark') return cs;
    try {
      if (W.matchMedia?.('(prefers-color-scheme: light)').matches) return 'light';
    } catch {}
    return 'dark';
  }

  function syncTheme() {
    if (root) root.setAttribute('data-theme', detectTheme());
  }

  function ensureStyle(cssText) {
    if (!cssText || !D.head) return;
    let st = D.getElementById(STYLE_ID);
    if (!st) {
      st = D.createElement('style');
      st.id = STYLE_ID;
      D.head.appendChild(st);
    }
    if (st.textContent !== cssText) st.textContent = cssText;
  }

  function getActiveConvId(cvEl) {
    const cv = cvEl !== undefined ? cvEl : D.querySelector('[data-testid="conversation-view"]');
    const attr = cv?.getAttribute?.('data-cascade-id') || '';
    if (GUID_RE.test(attr)) return attr;
    const m = /\/c\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(
      W.location?.pathname || ''
    );
    return m ? m[1] : '';
  }

  function clearArchArm() {
    archArmed = false;
    if (archTimer) { clearTimeout(archTimer); archTimer = 0; }
    if (archBtn) {
      archBtn.removeAttribute('data-armed');
      archBtn.title = msg.tipArchive || 'Archive';
      archBtn.innerHTML = ARCHIVE_SVG;
    }
  }

  function showToast(text, isWarn = false, undoEntryId = '') {
    if (!toast) return;
    toastEntryId = undoEntryId || '';
    if (toastMsg) toastMsg.textContent = text;
    if (toastUndo) {
      toastUndo.textContent = msg.btnUndo || 'Undo';
      toastUndo.style.display = toastEntryId ? 'inline-flex' : 'none';
    }
    toast.setAttribute('data-warn', isWarn ? '1' : '0');
    toast.setAttribute('data-show', '1');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastTimer = 0;
      toast?.setAttribute('data-show', '0');
      toastEntryId = '';
    }, toastEntryId ? 4800 : 1800);
  }

  function onPopOutside(e) {
    if (popOpen && root && !root.contains(e.target)) setPopOpen(false);
  }

  function onPopKey(e) {
    if (popOpen && e.key === 'Escape') setPopOpen(false);
  }

  function setPopOpen(next) {
    popOpen = Boolean(next);
    if (root) root.setAttribute('data-hist-open', popOpen ? '1' : '0');
    if (popOpen !== popDismissBound) {
      popDismissBound = popOpen;
      const fn = popDismissBound ? 'addEventListener' : 'removeEventListener';
      D[fn]('pointerdown', onPopOutside, true);
      D[fn]('keydown', onPopKey, true);
    }
  }

  function fmtTime(ms) {
    const d = new Date(Number(ms) || Date.now());
    const now = new Date();
    const hh = String(d.getHours()).padStart(2, '0');
    const mi = String(d.getMinutes()).padStart(2, '0');
    if (
      d.getFullYear() !== now.getFullYear() ||
      d.getMonth() !== now.getMonth() ||
      d.getDate() !== now.getDate()
    ) {
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');
      return `${mm}-${dd} ${hh}:${mi}`;
    }
    return `${hh}:${mi}`;
  }

  function renderHistory(list) {
    if (!popList) return;
    popList.textContent = '';
    const items = Array.isArray(list) ? list : [];
    if (!items.length) {
      const emp = D.createElement('div');
      emp.className = 'agyt-empty';
      emp.textContent = msg.histEmpty || 'No history';
      popList.appendChild(emp);
      return;
    }
    for (const it of items) {
      const row = D.createElement('div');
      row.className = 'agyt-hrow';
      if (it.undone) row.setAttribute('data-undone', '1');
      const meta = D.createElement('div');
      meta.className = 'agyt-hmeta';
      const tag = D.createElement('span');
      tag.className = 'agyt-htag';
      tag.textContent = it.label || it.action;
      const tm = D.createElement('span');
      tm.className = 'agyt-htime';
      tm.textContent = fmtTime(it.at);
      meta.append(tag, tm);

      const ttl = D.createElement('span');
      ttl.className = 'agyt-htitle';
      if (it.kind === 'batch' && Array.isArray(it.items)) {
        ttl.textContent = fmtTpl(msg.histBatchSummary || '{n} conversations', { n: it.items.length });
        ttl.title = it.items
          .slice(0, 5)
          .map((x) => x.prev?.title || x.next?.title || x.cid?.slice(0, 8))
          .join(', ');
      } else {
        ttl.textContent = it.prev?.title || it.next?.title || it.cid?.slice(0, 8) || msg.untitled || 'Untitled';
        ttl.title = `${it.prev?.title || ''} → ${it.next?.title || ''}`;
      }

      const left = D.createElement('div');
      left.className = 'agyt-hleft';
      left.append(meta, ttl);

      const btn = D.createElement('button');
      btn.type = 'button';
      btn.className = 'agyt-hundo';
      btn.disabled = Boolean(it.undone);
      btn.textContent = it.undone ? (msg.btnUndone || 'Undone') : (msg.btnUndo || 'Undo');
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        void runUndo(it.id);
      });
      row.append(left, btn);
      popList.appendChild(row);
    }
  }

  async function openHistory() {
    if (popOpen) { setPopOpen(false); return; }
    setPopOpen(true);
    if (popList) {
      popList.textContent = '';
      const ld = D.createElement('div');
      ld.className = 'agyt-empty';
      ld.textContent = msg.histLoading || 'Loading…';
      popList.appendChild(ld);
    }
    const res = await callConv('get-history', {});
    if (!alive || !popOpen) return;
    renderHistory(res?.ok ? res.history : []);
  }

  async function runUndo(entryId) {
    if (busy) return;
    busy = true;
    renderState();
    try {
      const res = await callConv('undo', { entryId: entryId || '' });
      if (!alive) return;
      if (res?.ok) {
        if (res.isBatch && Array.isArray(res.statuses)) {
          const mine = res.statuses.find((s) => s.cid === curCid);
          if (mine) {
            curStatus = mine;
            lastFetchAt = Date.now();
            renderState();
          }
        } else if (res.restoredCid === curCid && res.status) {
          curStatus = res.status;
          lastFetchAt = Date.now();
          renderState();
        }
        if (autoSortPinned !== 'off') {
          reorderPinned({ mutatedStatus: res.status || null, promoted: false });
        }
        if (popOpen && Array.isArray(res.history)) renderHistory(res.history);
        if (res.historyPersistError) {
          showToast(msg.toastHistorySaveWarn || 'Undo history failed to save', true);
        } else if (res.isBatch) {
          const text = res.skippedCount
            ? fmtTpl(msg.toastBatchPartialConflict || 'Restored {ok}, skipped {skip}', {
                ok: res.restoredCount,
                skip: res.skippedCount,
              })
            : fmtTpl(msg.toastBatchUndoRestored || 'Restored {n} chats', { n: res.restoredCount });
          showToast(text, Boolean(res.skippedCount));
        } else {
          const ttl = clipText(res.entry?.prev?.title || '', 16);
          showToast(`${msg.toastRestored || 'Restored: '}${ttl}`);
        }
      } else {
        showToast(res?.error || msg.toastUndoFailed || 'Undo failed', true);
      }
    } finally {
      busy = false;
      renderState();
    }
  }

  function positionBar() {
    if (!root) return false;
    const cid = getActiveConvId();
    if (!cid) {
      const wasShown = root.style.display !== 'none';
      root.style.display = 'none';
      hasValidPos = false;
      lastPosKey = '';
      setPopOpen(false);
      return wasShown;
    }
    const moreBtn = D.querySelector('[data-testid="titlebar-more-actions"]');
    const winW = W.innerWidth || 1280;
    const r = moreBtn?.getBoundingClientRect?.();
    const invalidAnchor =
      !moreBtn ||
      !r ||
      r.width <= 0 ||
      r.height <= 0 ||
      r.top < 0 ||
      r.top >= 80 ||
      r.left <= 0 ||
      r.left > winW;
    if (invalidAnchor) {
      const wasShown = root.style.display !== 'none';
      root.style.display = 'none';
      hasValidPos = false;
      lastPosKey = '';
      setPopOpen(false);
      return wasShown;
    }
    const top = Math.max(5, Math.round(r.top + (r.height - 26) / 2));
    const desiredRight = Math.max(12, Math.round(winW - r.left + 8));
    const pillRect = root.getBoundingClientRect?.();
    const estWidth = pillRect && pillRect.width > 60 ? Math.ceil(pillRect.width) : 230;
    const maxRight = Math.max(8, winW - estWidth - 8);
    const right = Math.min(desiredRight, maxRight);
    const key = `${top}|${right}|${winW}`;
    let moved = false;
    if (key !== lastPosKey) {
      lastPosKey = key;
      root.style.top = `${top}px`;
      root.style.right = `${right}px`;
      if (pop) {
        const popW = Math.min(296, winW - 16);
        const spaceToLeft = winW - right;
        if (spaceToLeft < popW + 8) {
          pop.style.right = `${Math.round(spaceToLeft - popW - 8)}px`;
        } else {
          pop.style.right = '0';
        }
      }
      moved = true;
    }
    hasValidPos = true;
    if (root.style.display !== 'inline-flex') {
      root.style.display = 'inline-flex';
      moved = true;
    }
    return moved;
  }

  function trackPositionFor(ms = 360) {
    if (!alive || !showCapsule) return;
    positionBar();
    stableFrames = 0;
    const deadline = performance.now() + ms;
    if (deadline > trackUntil) trackUntil = deadline;
    if (trackRaf) return;
    const step = (now) => {
      trackRaf = 0;
      if (!alive || !showCapsule) return;
      const moved = positionBar();
      stableFrames = moved ? 0 : stableFrames + 1;
      if (now < trackUntil && stableFrames < 3) {
        trackRaf = W.requestAnimationFrame(step);
      }
    };
    trackRaf = W.requestAnimationFrame(step);
  }

  function syncLayoutObservers(cvHint, moreHint) {
    if (!alive) return;
    const cv = cvHint !== undefined ? cvHint : D.querySelector('[data-testid="conversation-view"]');
    const moreBtn = moreHint !== undefined ? moreHint : D.querySelector('[data-testid="titlebar-more-actions"]');
    lastConvView = cv || null;
    lastMoreBtn = moreBtn || null;
    if (!layoutRo) return;
    const targets = new Set();
    if (cv) {
      targets.add(cv);
      if (cv.parentElement) targets.add(cv.parentElement);
    }
    if (moreBtn) {
      targets.add(moreBtn);
      if (moreBtn.parentElement) targets.add(moreBtn.parentElement);
      if (moreBtn.parentElement?.parentElement) targets.add(moreBtn.parentElement.parentElement);
    }
    for (const el of observedEls) {
      if (!targets.has(el) || !el.isConnected) {
        try { layoutRo.unobserve(el); } catch {}
        observedEls.delete(el);
      }
    }
    for (const el of targets) {
      if (!observedEls.has(el)) {
        try {
          layoutRo.observe(el);
          observedEls.add(el);
        } catch {}
      }
    }
  }

  function renderState() {
    if (!root) return;
    const st = curStatus;
    const mode = st?.mode || '';
    const isStar = mode === 'star';
    const isActive = mode === 'active';
    const isNormal = mode === 'normal';
    const isArchived = mode === 'archived';

    if (starBtn) {
      starBtn.setAttribute('data-on', isStar ? '1' : '0');
      starBtn.textContent = st?.slashLocked ? (msg.btnStarSlash || '// Pin') : (msg.btnStar || '★ Pin');
      starBtn.title = isStar
        ? (st?.slashLocked ? msg.tipStarSlashOn : msg.tipStarOn)
        : msg.tipStarOff;
    }
    if (activeBtn) {
      activeBtn.setAttribute('data-on', isActive ? '1' : '0');
      activeBtn.textContent = msg.btnActive || '▸ Active';
      activeBtn.title = isActive ? msg.tipActiveOn : msg.tipActiveOff;
    }
    if (doneBtn) {
      doneBtn.setAttribute('data-on', isNormal ? '1' : '0');
      doneBtn.textContent = isArchived ? (msg.btnRestore || 'Restore') : (msg.btnDone || 'Done');
      doneBtn.title = isArchived ? (msg.tipRestore || 'Restore') : (msg.tipDone || 'Done');
    }
    if (settingsBtn) {
      const tip = msg.tipSettings || 'Open AGY Tidy panel & settings';
      settingsBtn.title = tip;
      settingsBtn.setAttribute('aria-label', tip);
    }
    if (histBtn) histBtn.title = msg.tipHistory || 'History';
    if (popHead) popHead.textContent = msg.histHeader || 'Recent status changes';
    if (!archArmed && archBtn) archBtn.title = msg.tipArchive || 'Archive';
    root.setAttribute('data-busy', busy ? '1' : '0');
  }

  async function refreshStatus(force = false) {
    if (!alive || !showCapsule) return;
    const cid = getActiveConvId();
    if (!cid) {
      curCid = '';
      curStatus = null;
      clearArchArm();
      syncLayoutObservers();
      trackPositionFor(240);
      return;
    }
    const changed = cid !== curCid;
    if (changed) {
      curCid = cid;
      curStatus = null;
      clearArchArm();
      renderState();
    }
    syncLayoutObservers();
    trackPositionFor(320);
    const now = Date.now();
    const titleNow = D.title || '';
    if (!force && !changed && cid === lastFetchCid && titleNow === lastTitle && now - lastFetchAt < 4000) {
      return;
    }
    lastFetchCid = cid;
    lastFetchAt = now;
    lastTitle = titleNow;
    const res = await callConv('get-status', { cid });
    if (!alive || !showCapsule || cid !== curCid) return;
    if (res?.ok && res.status) {
      curStatus = res.status;
      renderState();
    }
  }

  function scheduleSync(force = false) {
    if (!showCapsule) return;
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = 0;
      if (alive && showCapsule) void refreshStatus(force);
    }, force ? 60 : 140);
  }

  async function applyMode(mode) {
    if (busy || !curCid) return;
    setPopOpen(false);
    if (mode === 'normal' && curStatus && curStatus.mode === 'normal') {
      clearArchArm();
      showToast(msg.toastAlreadyNormal || 'Already open');
      return;
    }
    if (mode === 'archive') {
      if (curStatus?.perm) {
        showToast(msg.toastPermanentBlocked || 'Permanent pin locked', true);
        return;
      }
      if (!archArmed) {
        archArmed = true;
        if (archBtn) {
          archBtn.setAttribute('data-armed', '1');
          archBtn.textContent = msg.btnConfirm || 'Sure?';
          archBtn.title = msg.tipArchiveArmed || 'Click again to archive';
        }
        if (curStatus?.isRunning) {
          showToast(msg.toastRunningArchiveWarn || 'Chat is running! Click again to archive', true);
        }
        if (archTimer) clearTimeout(archTimer);
        archTimer = setTimeout(clearArchArm, 2600);
        return;
      }
      clearArchArm();
    } else {
      clearArchArm();
    }

    busy = true;
    renderState();
    try {
      const cid = curCid;
      const res = await callConv('set-mode', { cid, mode });
      if (!alive) return;
      if (res?.ok && res.status) {
        if (autoSortPinned !== 'off') {
          reorderPinned({
            mutatedStatus: res.status,
            promoted: !res.toggledOff && (mode === 'star' || mode === 'active'),
          });
        }
        if (cid !== curCid) return;
        curStatus = res.status;
        lastFetchAt = Date.now();
        renderState();
        if (res.historyPersistError) {
          showToast(msg.toastHistorySaveWarn || 'Undo history failed to save', true);
          return;
        }
        const eid = res.entryId || '';
        if (mode === 'star') {
          showToast(res.toggledOff ? msg.toastStarOff : msg.toastStarOn, false, eid);
        } else if (mode === 'active') {
          showToast(res.toggledOff ? msg.toastActiveOff : msg.toastActiveOn, false, eid);
        } else if (mode === 'normal') {
          showToast(res.wasArchived ? msg.toastUnarchived : msg.toastDone, false, eid);
        } else if (mode === 'archive') {
          showToast(msg.toastArchived, false, eid);
        }
      } else if (cid === curCid) {
        showToast(res?.error === 'NO_LS_ENV' ? msg.toastNoLsEnv : (res?.error || msg.toastFailed), true);
      }
    } finally {
      busy = false;
      renderState();
    }
  }

  function findHostHandles() {
    const anchors = [
      D.querySelector('[data-testid="toggle-aux-sidebar"]'),
      D.querySelector('[data-testid="conversation-view"]'),
      D.querySelector('[data-testid="conversation-list-sidebar"]'),
      D.getElementById('root'),
    ];
    let store = null;
    let ext = null;
    for (const el of anchors) {
      if (!el) continue;
      const fk = Object.keys(el).find((k) => k.startsWith('__reactFiber$'));
      if (!fk) continue;
      let f = el[fk];
      for (let i = 0; i < 320 && f && (!store || !ext); i++) {
        const v = f.memoizedProps?.value;
        if (v && typeof v === 'object') {
          if (!store) {
            if (typeof v.dispatch === 'function' && typeof v.getState === 'function') store = v;
            else if (v.store && typeof v.store.dispatch === 'function' && typeof v.store.getState === 'function') store = v.store;
          }
          if (!ext && typeof v.get === 'function') {
            try {
              const cand = v.get('extensibility');
              if (cand && typeof cand === 'object') ext = cand;
            } catch {}
          }
        }
        f = f.return;
      }
      if (store && ext) break;
    }
    return { store, ext };
  }

  function stripConvQuery(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return '';
    try {
      const u = new URL(rawUrl);
      u.searchParams.delete('conversationId');
      return u.toString();
    } catch {
      return rawUrl.replace(/([?&])conversationId=[^&]*&?/g, '$1').replace(/[?&]$/, '');
    }
  }

  function resolvePanelSidecarView(store, ext) {
    const fallback = { sidecarId: 'agy-tidy/panel', path: '/', url: '', title: msg.appName || 'AGY Tidy' };
    try {
      const raw = ext?.provider?.getState?.();
      const list = Array.isArray(raw) ? raw : Array.isArray(raw?.sidecars) ? raw.sidecars : [];
      const item =
        list.find((s) => s?.sidecarId === 'agy-tidy/panel') ||
        list.find((s) => /agy-tidy/i.test(String(s?.sidecarId || '')) && s?.config?.uiConfig?.views?.length);
      if (item) {
        const views = item.config?.uiConfig?.views || [];
        const v =
          views.find((x) => x?.entrypoint === 1 || x?.entrypoint === 'SIDECAR_UI_ENTRYPOINT_AUX_PANE') ||
          views[0] ||
          {};
        const viewPath = v.path || '/';
        let url = '';
        if (item.baseUrl && typeof ext?.resolveSidecarUrl === 'function') {
          try {
            url = ext.resolveSidecarUrl(item.baseUrl, viewPath) || '';
          } catch {}
        }
        return {
          sidecarId: item.sidecarId || fallback.sidecarId,
          path: viewPath,
          url,
          title: v.title || item.config?.uiConfig?.displayName || item.config?.displayName || fallback.title,
        };
      }
    } catch {}

    try {
      const panes = store?.getState?.()?.sidePanelV2?.conversationPanes || {};
      for (const pane of Object.values(panes)) {
        const candidates = [
          ...(Array.isArray(pane?.tabs) ? pane.tabs : []),
          ...(Array.isArray(pane?.closedTabs) ? pane.closedTabs.map((c) => c?.tab) : []),
        ];
        for (const tab of candidates) {
          const sv = tab?.content?.type === 'sidecarView' ? tab.content.sidecarView : null;
          if (sv && /agy-tidy/i.test(String(sv.sidecarId || '')) && sv.url) {
            return {
              sidecarId: sv.sidecarId || fallback.sidecarId,
              path: sv.path || '/',
              url: stripConvQuery(sv.url),
              title: sv.title || fallback.title,
            };
          }
        }
      }
    } catch {}

    try {
      const frames = D.querySelectorAll?.('iframe[data-testid="sidecar-iframe"]') || [];
      for (const fr of frames) {
        const src = fr.getAttribute?.('src') || fr.src || '';
        const title = fr.getAttribute?.('title') || fr.title || '';
        if (/agy-tidy/i.test(src) || /agy\s*tidy/i.test(title)) {
          return {
            ...fallback,
            url: stripConvQuery(src),
            title: title || fallback.title,
          };
        }
      }
    } catch {}

    return fallback;
  }

  function classifyPinnedTitle(title) {
    const t = String(title || '').trimStart();
    if (t.startsWith('★') || t.startsWith('//')) return 'star';
    if (t.startsWith('▸')) return 'active';
    return 'other';
  }

  function parseModSec(val) {
    if (!val) return 0;
    if (typeof val === 'number') return Number.isFinite(val) ? (val > 1e12 ? Math.floor(val / 1000) : val) : 0;
    if (typeof val === 'string') {
      const ms = Date.parse(val);
      return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
    }
    if (typeof val === 'object' && val.seconds != null) {
      const n = Number(val.seconds);
      return Number.isFinite(n) ? n : 0;
    }
    return 0;
  }

  function computeNextPinnedOrder(prevOrder, pinnedItems, sortMode, promotedCid = '') {
    const prevIndex = new Map();
    if (Array.isArray(prevOrder)) {
      for (let i = 0; i < prevOrder.length; i++) {
        const id = prevOrder[i];
        if (typeof id === 'string' && id && !prevIndex.has(id)) prevIndex.set(id, i);
      }
    }
    const buckets = { star: [], active: [], other: [] };
    for (const item of pinnedItems) {
      buckets[classifyPinnedTitle(item.title)].push(item);
    }
    const compareWithin = (a, b) => {
      if (promotedCid) {
        if (a.cid === promotedCid && b.cid !== promotedCid) return -1;
        if (b.cid === promotedCid && a.cid !== promotedCid) return 1;
      }
      const aPrev = prevIndex.has(a.cid) ? prevIndex.get(a.cid) : -1;
      const bPrev = prevIndex.has(b.cid) ? prevIndex.get(b.cid) : -1;
      if (aPrev >= 0 && bPrev >= 0) return aPrev - bPrev;
      if (aPrev < 0 && bPrev >= 0) return -1;
      if (aPrev >= 0 && bPrev < 0) return 1;
      const aDom = typeof a.domIdx === 'number' && a.domIdx >= 0 ? a.domIdx : -1;
      const bDom = typeof b.domIdx === 'number' && b.domIdx >= 0 ? b.domIdx : -1;
      if (aDom >= 0 && bDom >= 0) return aDom - bDom;
      if (aDom >= 0 && bDom < 0) return -1;
      if (aDom < 0 && bDom >= 0) return 1;
      if (a.modSec !== b.modSec) return (b.modSec || 0) - (a.modSec || 0);
      return a.cid.localeCompare(b.cid);
    };
    buckets.star.sort(compareWithin);
    buckets.active.sort(compareWithin);
    buckets.other.sort(compareWithin);
    const ordered =
      sortMode === 'active-first'
        ? [...buckets.active, ...buckets.star, ...buckets.other]
        : [...buckets.star, ...buckets.active, ...buckets.other];
    return ordered.map((item) => item.cid);
  }

  function findPinnedOrderHandles() {
    const listEl = D.querySelector?.('[data-testid="conversation-list-sidebar"]');
    if (!listEl) return { setPinnedOrder: null, setPinnedSortMode: null };
    const fk = Object.keys(listEl).find((k) => k.startsWith('__reactFiber$'));
    if (!fk) return { setPinnedOrder: null, setPinnedSortMode: null };
    let f = listEl[fk];
    let setPinnedOrder = null;
    let setPinnedSortMode = null;
    for (let depth = 0; depth < 64 && f && (!setPinnedOrder || !setPinnedSortMode); depth++) {
      let h = f.memoizedState;
      for (let hi = 0; hi < 2400 && h && (!setPinnedOrder || !setPinnedSortMode); hi++) {
        const ms = h.memoizedState;
        if (
          Array.isArray(ms) &&
          ms.length === 2 &&
          typeof ms[0] === 'function' &&
          Array.isArray(ms[1]) &&
          ms[1].length >= 2 &&
          typeof ms[1][0] === 'boolean' &&
          typeof ms[1][1] === 'string'
        ) {
          if (!setPinnedOrder && ms[1][1] === 'pinned_conversations_order') {
            setPinnedOrder = ms[0];
          } else if (!setPinnedSortMode && ms[1][1] === 'pinned_conversations_sort') {
            setPinnedSortMode = ms[0];
          }
        }
        h = h.next;
      }
      f = f.return;
    }
    return { setPinnedOrder, setPinnedSortMode };
  }

  function reorderPinned(opts = {}) {
    const mode = opts?.mode || autoSortPinned;
    if (mode !== 'star-first' && mode !== 'active-first') return false;
    const { store } = findHostHandles();
    const { setPinnedOrder, setPinnedSortMode } = findPinnedOrderHandles();
    if (!store || typeof setPinnedOrder !== 'function') return false;
    const ts = store.getState?.()?.trajectorySummaries;
    const summaries = ts?.summaries;
    if (!summaries || typeof summaries !== 'object') return false;

    const domIndex = new Map();
    try {
      const rows = D.querySelectorAll?.('[data-testid="conversation-row-sidebar"][data-pinned="true"]') || [];
      let idx = 0;
      for (const r of rows) {
        const cid = r.getAttribute?.('data-cascade-id') || '';
        if (cid && !domIndex.has(cid)) domIndex.set(cid, idx++);
      }
    } catch {}

    const pinnedMap = new Map();
    for (const [cid, s] of Object.entries(summaries)) {
      const a = s?.annotations || {};
      if (!a.pinned || a.archived) continue;
      const title = String(a.title || s?.summary || '').trim();
      const modSec = parseModSec(s?.lastModifiedTime || s?.updateTime);
      pinnedMap.set(cid, {
        cid,
        title,
        domIdx: domIndex.has(cid) ? domIndex.get(cid) : -1,
        modSec,
      });
    }

    const mut = opts?.mutatedStatus;
    if (mut && typeof mut === 'object' && mut.cid) {
      if (mut.pinned && !mut.archived) {
        const existing = pinnedMap.get(mut.cid);
        pinnedMap.set(mut.cid, {
          cid: mut.cid,
          title: String(mut.title || existing?.title || '').trim(),
          domIdx: existing ? existing.domIdx : (domIndex.has(mut.cid) ? domIndex.get(mut.cid) : -1),
          modSec: existing ? existing.modSec : Math.floor(Date.now() / 1000),
        });
      } else {
        pinnedMap.delete(mut.cid);
      }
    }

    if (!pinnedMap.size) {
      if (mut && !mut.pinned) {
        try {
          setPinnedOrder((prevOrder) => (Array.isArray(prevOrder) && prevOrder.length ? [] : prevOrder));
          return true;
        } catch {
          return false;
        }
      }
      return false;
    }

    const pinnedItems = [...pinnedMap.values()];
    const promotedCid = opts?.promoted && mut?.cid && pinnedMap.has(mut.cid) ? mut.cid : '';

    try {
      if (typeof setPinnedSortMode === 'function') {
        setPinnedSortMode((prev) => (prev === 'custom' ? prev : 'custom'));
      }
      setPinnedOrder((prevOrder) => {
        const base = Array.isArray(prevOrder) ? prevOrder : [];
        const next = computeNextPinnedOrder(base, pinnedItems, mode, promotedCid);
        if (next.length === base.length && next.every((id, i) => id === base[i])) {
          return prevOrder;
        }
        return next;
      });
      return true;
    } catch {
      return false;
    }
  }

  function dispatchPanelView(store, panelScope, tabId, view) {
    store.dispatch({
      type: 'sidePanelV2/setContent',
      payload: {
        panelScope,
        tabId,
        content: {
          type: 'sidecarView',
          sidecarView: {
            sidecarId: view.sidecarId,
            path: view.path,
            url: view.url,
            title: view.title,
          },
        },
      },
    });
    store.dispatch({
      type: 'sidePanel/setSidePanelOpen',
      payload: { panelScope, isOpen: true },
    });
  }

  function openSettingsPanel() {
    setPopOpen(false);
    clearArchArm();
    const cid = curCid || getActiveConvId();
    const { store, ext } = findHostHandles();
    if (!cid || !store) {
      showToast(msg.toastPanelUnavailable || 'Open AGY Tidy from the right side panel', true);
      return false;
    }
    const view = resolvePanelSidecarView(store, ext);
    const panelScope = { kind: 'cascadeId', cascadeId: cid };
    const tabId = `sidecar__${view.sidecarId}__${view.path}`;
    try {
      const st = store.getState?.() || {};
      const paneOpen = Boolean(st.sidePanel?.conversationPanes?.[cid]?.isPaneOpen);
      const activeTabId = st.sidePanelV2?.conversationPanes?.[cid]?.activeTabId || '';
      if (paneOpen && activeTabId === tabId) {
        store.dispatch({
          type: 'sidePanel/setSidePanelOpen',
          payload: { panelScope, isOpen: false },
        });
        return true;
      }
      if (!view.url) {
        if (typeof ext?.ensureSidecarStarted === 'function') {
          Promise.resolve(ext.ensureSidecarStarted(view.sidecarId, cid))
            .then(() => {
              if (!alive) return;
              const hydrated = resolvePanelSidecarView(store, ext);
              if (hydrated.url) {
                dispatchPanelView(store, panelScope, `sidecar__${hydrated.sidecarId}__${hydrated.path}`, hydrated);
              } else {
                showToast(msg.toastPanelUnavailable || 'Open AGY Tidy from the right side panel', true);
              }
            })
            .catch(() => {
              showToast(msg.toastPanelUnavailable || 'Open AGY Tidy from the right side panel', true);
            });
          return true;
        }
        showToast(msg.toastPanelUnavailable || 'Open AGY Tidy from the right side panel', true);
        return false;
      }
      dispatchPanelView(store, panelScope, tabId, view);
      return true;
    } catch {
      showToast(msg.toastPanelUnavailable || 'Open AGY Tidy from the right side panel', true);
      return false;
    }
  }

  async function focusConversation(cid) {
    const cleanCid = String(cid || '').trim();
    if (!GUID_RE.test(cleanCid)) return { ok: false, reason: 'invalid_cid' };
    if (getActiveConvId() === cleanCid) return { ok: true, via: 'already-active' };
    try {
      const rows = D.querySelectorAll?.('[data-testid="conversation-row-sidebar"]') || [];
      for (const r of rows) {
        if (r.getAttribute?.('data-cascade-id') === cleanCid && typeof r.click === 'function') {
          r.click();
          return { ok: true, via: 'sidebar-click' };
        }
      }
    } catch {}
    try {
      const prevHref = W.location?.pathname ? `${W.location.pathname}${W.location.search || ''}${W.location.hash || ''}` : '';
      if (typeof W.history?.pushState === 'function' && typeof W.dispatchEvent === 'function') {
        W.history.pushState(null, '', `/c/${cleanCid}`);
        if (typeof W.PopStateEvent === 'function') {
          W.dispatchEvent(new W.PopStateEvent('popstate'));
        } else if (typeof W.Event === 'function') {
          W.dispatchEvent(new W.Event('popstate'));
        }
        await new Promise((r) => setTimeout(r, 80));
        if (getActiveConvId() === cleanCid) {
          return { ok: true, via: 'pushstate' };
        }
        if (prevHref && typeof W.history?.replaceState === 'function') {
          W.history.replaceState(null, '', prevHref);
        }
      }
    } catch {}
    return { ok: false, reason: 'not_found' };
  }

  function mount() {
    if (!D.body || root?.isConnected) return;
    D.getElementById(ROOT_ID)?.remove();

    const wrap = D.createElement('div');
    wrap.id = ROOT_ID;
    wrap.setAttribute('data-hist-open', '0');

    const pill = D.createElement('div');
    pill.className = 'agyt-pill';

    settingsBtn = D.createElement('button');
    settingsBtn.type = 'button';
    settingsBtn.className = 'agyt-btn agyt-settings';
    settingsBtn.innerHTML = SETTINGS_SVG;
    settingsBtn.addEventListener('click', (e) => { e.stopPropagation(); openSettingsPanel(); });

    starBtn = D.createElement('button');
    starBtn.type = 'button';
    starBtn.className = 'agyt-btn agyt-star';
    starBtn.addEventListener('click', (e) => { e.stopPropagation(); void applyMode('star'); });

    activeBtn = D.createElement('button');
    activeBtn.type = 'button';
    activeBtn.className = 'agyt-btn agyt-active';
    activeBtn.addEventListener('click', (e) => { e.stopPropagation(); void applyMode('active'); });

    doneBtn = D.createElement('button');
    doneBtn.type = 'button';
    doneBtn.className = 'agyt-btn agyt-done';
    doneBtn.addEventListener('click', (e) => { e.stopPropagation(); void applyMode('normal'); });

    archBtn = D.createElement('button');
    archBtn.type = 'button';
    archBtn.className = 'agyt-btn agyt-arch';
    archBtn.addEventListener('click', (e) => { e.stopPropagation(); void applyMode('archive'); });

    histBtn = D.createElement('button');
    histBtn.type = 'button';
    histBtn.className = 'agyt-btn agyt-hist';
    histBtn.innerHTML = HISTORY_SVG;
    histBtn.addEventListener('click', (e) => { e.stopPropagation(); void openHistory(); });

    pill.append(settingsBtn, starBtn, activeBtn, doneBtn, archBtn, histBtn);

    pop = D.createElement('div');
    pop.className = 'agyt-pop';
    popHead = D.createElement('div');
    popHead.className = 'agyt-hhead';
    popList = D.createElement('div');
    popList.className = 'agyt-hlist';
    pop.append(popHead, popList);

    toast = D.createElement('div');
    toast.className = 'agyt-toast';
    toast.setAttribute('data-show', '0');
    toastMsg = D.createElement('span');
    toastUndo = D.createElement('button');
    toastUndo.type = 'button';
    toastUndo.className = 'agyt-tundo';
    toastUndo.style.display = 'none';
    toastUndo.addEventListener('click', (e) => {
      e.stopPropagation();
      if (toastEntryId) void runUndo(toastEntryId);
    });
    toast.append(toastMsg, toastUndo);

    wrap.append(pill, pop, toast);
    D.body.appendChild(wrap);
    root = wrap;

    clearArchArm();
    syncTheme();
    renderState();
    syncLayoutObservers();
    trackPositionFor(320);
    scheduleSync(true);
  }

  const onResize = () => { if (alive && showCapsule) trackPositionFor(320); };
  const onFocus = () => { if (alive && showCapsule) { syncLayoutObservers(); trackPositionFor(240); scheduleSync(true); } };
  const onClick = (e) => {
    if (!alive || !showCapsule) return;
    if (root && root.contains(e.target)) return;
    if (e.target?.closest?.('[data-testid="conversation-row-sidebar"],[data-testid="new-conversation-button"],.agy-sidebar-row,aside')) {
      if (clickTimer) clearTimeout(clickTimer);
      clickTimer = setTimeout(() => {
        clickTimer = 0;
        if (alive && showCapsule) { syncLayoutObservers(); trackPositionFor(360); scheduleSync(true); }
      }, 80);
    } else if (e.target?.closest?.('header, [data-testid="title-menu-bar"], [data-testid="titlebar-more-actions"], [aria-label*="sidebar" i], [title*="sidebar" i]')) {
      trackPositionFor(360);
    }
  };
  const onScheme = () => { if (alive && showCapsule) syncTheme(); };

  function runMutationCheck() {
    if (!alive || !showCapsule) return;
    const curCv = D.querySelector('[data-testid="conversation-view"]');
    const curMore = D.querySelector('[data-testid="titlebar-more-actions"]');
    const cidChanged = getActiveConvId(curCv) !== curCid;
    const anchorChanged = curMore !== lastMoreBtn || curCv !== lastConvView;
    if (!cidChanged && !anchorChanged) return;
    syncLayoutObservers(curCv, curMore);
    if (cidChanged) scheduleSync(true);
    trackPositionFor(300);
  }

  function bindEvents() {
    if (eventsBound) return;
    eventsBound = true;
    W.addEventListener('resize', onResize);
    W.addEventListener('focus', onFocus);
    D.addEventListener('click', onClick, true);
    if (typeof ResizeObserver === 'function') {
      layoutRo = new ResizeObserver(() => {
        if (alive && showCapsule) trackPositionFor(360);
      });
      syncLayoutObservers();
    }
    try {
      colorMql = W.matchMedia?.('(prefers-color-scheme: dark)');
      colorMql?.addEventListener?.('change', onScheme);
    } catch {}
    themeObs = new MutationObserver(() => { if (alive && showCapsule) syncTheme(); });
    if (D.documentElement) themeObs.observe(D.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-ag-cs-theme', 'data-theme'] });
    if (D.body) themeObs.observe(D.body, { attributes: true, attributeFilter: ['class'] });
    const watchRoot = D.getElementById('root') || D.body;
    if (watchRoot) {
      obs = new MutationObserver(() => {
        if (!alive || !showCapsule || moTimer) return;
        moTimer = setTimeout(() => {
          moTimer = 0;
          runMutationCheck();
        }, 60);
      });
      obs.observe(watchRoot, { childList: true, subtree: true });
    }
  }

  function unbindEvents() {
    if (!eventsBound) return;
    eventsBound = false;
    W.removeEventListener('resize', onResize);
    W.removeEventListener('focus', onFocus);
    D.removeEventListener('click', onClick, true);
    try { colorMql?.removeEventListener?.('change', onScheme); } catch {}
    try { obs?.disconnect(); } catch {}
    try { themeObs?.disconnect(); } catch {}
    try { layoutRo?.disconnect(); } catch {}
    observedEls.clear();
    lastConvView = lastMoreBtn = null;
    obs = themeObs = layoutRo = colorMql = null;
  }

  function unmountCapsule() {
    setPopOpen(false);
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = 0; }
    if (moTimer) { clearTimeout(moTimer); moTimer = 0; }
    if (clickTimer) { clearTimeout(clickTimer); clickTimer = 0; }
    if (archTimer) { clearTimeout(archTimer); archTimer = 0; }
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0; }
    if (trackRaf) { W.cancelAnimationFrame(trackRaf); trackRaf = 0; }
    trackUntil = 0;
    stableFrames = 0;
    unbindEvents();
    hasValidPos = false;
    lastPosKey = '';
    try { root?.remove(); } catch {}
    try { D.getElementById(STYLE_ID)?.remove(); } catch {}
    root = settingsBtn = starBtn = activeBtn = doneBtn = archBtn = histBtn = pop = popHead = popList = toast = toastMsg = toastUndo = null;
    curCid = '';
    curStatus = null;
  }

  function applyState(payload) {
    if (!alive || !payload) return { sorted: false };
    const nextShowCapsule =
      payload.showCapsule !== undefined ? Boolean(payload.showCapsule) : payload.enabled !== false;
    const nextAutoSort =
      payload.autoSortPinned === 'star-first' || payload.autoSortPinned === 'active-first'
        ? payload.autoSortPinned
        : 'off';
    showCapsule = nextShowCapsule;
    autoSortPinned = nextAutoSort;
    if (!showCapsule && autoSortPinned === 'off') {
      destroy();
      return { sorted: false };
    }
    if (payload.locale) locale = payload.locale;
    if (payload.messages) msg = payload.messages;
    if (showCapsule) {
      if (payload.css) ensureStyle(payload.css);
      mount();
      bindEvents();
      syncTheme();
      renderState();
      syncLayoutObservers();
      trackPositionFor(320);
    } else {
      unmountCapsule();
    }
    let sorted = false;
    if (payload.triggerSort && autoSortPinned !== 'off') {
      sorted = reorderPinned();
    }
    return { sorted };
  }

  function init(payload) {
    bindConvResolve();
    if (alive) {
      return applyState(payload);
    }
    alive = true;
    return applyState(payload);
  }

  function destroy() {
    if (!alive) return;
    alive = false;
    showCapsule = false;
    autoSortPinned = 'off';
    unmountCapsule();
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      try { p.resolve({ ok: false, destroyed: true }); } catch {}
    }
    pending.clear();
    try { delete W.__agyTidyConvResolve; } catch {}
  }

  W.__agyTidyTopbar = {
    get alive() { return alive; },
    init,
    applyState,
    reorderPinned,
    focusConversation,
    refresh: (opts = {}) => {
      if (showCapsule) scheduleSync(true);
      if (opts?.triggerSort && autoSortPinned !== 'off') {
        reorderPinned({
          mutatedStatus: opts.mutatedStatus || null,
          promoted: Boolean(opts.promoted),
        });
      }
    },
    destroy,
  };
})(typeof window !== 'undefined' ? window : globalThis);
