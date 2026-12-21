// AGY Tidy — Injected Conversation Topbar Status Capsule (Zero External Dependencies)
(function (W) {
  'use strict';
  if (!W || W.__agyTidyTopbar?.alive) return;
  const D = W.document;
  const ROOT_ID = 'agy-tidy-topbar';
  const STYLE_ID = 'agy-tidy-topbar-css';

  let alive = false;
  let msg = {};
  let locale = 'en';
  const pending = new Map();
  let seq = 1;

  W.__agyTidyConvResolve = (id, resp) => {
    const e = pending.get(Number(id));
    if (!e) return;
    pending.delete(Number(id));
    clearTimeout(e.timer);
    e.resolve(resp || { ok: false });
  };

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

  const ARCHIVE_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="4" width="20" height="5" rx="1"/><path d="M4 9v9a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/></svg>';
  const HISTORY_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>';

  function detectTheme() {
    const html = D.documentElement;
    const explicit = html?.getAttribute('data-ag-cs-theme');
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

  function getActiveConvId() {
    const cv = D.querySelector('[data-testid="conversation-view"]');
    const attr = cv?.getAttribute('data-cascade-id') || '';
    if (/^[0-9a-f-]{36}$/i.test(attr)) return attr;
    const m = /\/c\/([0-9a-f-]{36})/i.exec(W.location?.pathname || '');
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
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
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
      ttl.textContent = it.prev?.title || it.next?.title || it.cid?.slice(0, 8) || msg.untitled || 'Untitled';
      ttl.title = `${it.prev?.title || ''} → ${it.next?.title || ''}`;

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
        if (res.restoredCid === curCid && res.status) {
          curStatus = res.status;
          lastFetchAt = Date.now();
          renderState();
        }
        if (popOpen && Array.isArray(res.history)) renderHistory(res.history);
        const ttl = res.entry?.prev?.title || '';
        showToast(`${msg.toastRestored || 'Restored: '}${ttl.slice(0, 16)}`);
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
    if (!moreBtn) {
      if (!hasValidPos) root.style.display = 'none';
      return false;
    }
    const r = moreBtn.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0 || r.top < 0 || r.top >= 80 || r.left <= 0 || r.left > winW) {
      if (!hasValidPos) root.style.display = 'none';
      return false;
    }
    const top = Math.max(5, Math.round(r.top + (r.height - 26) / 2));
    const right = Math.max(12, Math.round(winW - r.left + 8));
    const key = `${top}|${right}`;
    let moved = false;
    if (key !== lastPosKey) {
      lastPosKey = key;
      root.style.top = `${top}px`;
      root.style.right = `${right}px`;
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
    if (!alive) return;
    positionBar();
    stableFrames = 0;
    const deadline = performance.now() + ms;
    if (deadline > trackUntil) trackUntil = deadline;
    if (trackRaf) return;
    const step = (now) => {
      trackRaf = 0;
      if (!alive) return;
      const moved = positionBar();
      stableFrames = moved ? 0 : stableFrames + 1;
      if (now < trackUntil && stableFrames < 3) {
        trackRaf = W.requestAnimationFrame(step);
      }
    };
    trackRaf = W.requestAnimationFrame(step);
  }

  function syncLayoutObservers() {
    if (!layoutRo || !alive) return;
    const targets = new Set();
    const cv = D.querySelector('[data-testid="conversation-view"]');
    lastConvView = cv || null;
    if (cv) {
      targets.add(cv);
      if (cv.parentElement) targets.add(cv.parentElement);
    }
    const moreBtn = D.querySelector('[data-testid="titlebar-more-actions"]');
    lastMoreBtn = moreBtn || null;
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
      doneBtn.textContent = msg.btnDone || 'Done';
      doneBtn.title = msg.tipDone || 'Done';
    }
    if (histBtn) histBtn.title = msg.tipHistory || 'History';
    if (popHead) popHead.textContent = msg.histHeader || 'Recent status changes';
    if (!archArmed && archBtn) archBtn.title = msg.tipArchive || 'Archive';
    root.setAttribute('data-busy', busy ? '1' : '0');
  }

  async function refreshStatus(force = false) {
    if (!alive) return;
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
    if (!alive || cid !== curCid) return;
    if (res?.ok && res.status) {
      curStatus = res.status;
      renderState();
    }
  }

  function scheduleSync(force = false) {
    if (syncTimer) clearTimeout(syncTimer);
    syncTimer = setTimeout(() => {
      syncTimer = 0;
      if (alive) void refreshStatus(force);
    }, force ? 60 : 140);
  }

  async function applyMode(mode) {
    if (busy || !curCid) return;
    setPopOpen(false);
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
      if (!alive || cid !== curCid) return;
      if (res?.ok && res.status) {
        curStatus = res.status;
        lastFetchAt = Date.now();
        renderState();
        const eid = res.entryId || '';
        if (mode === 'star') {
          showToast(res.toggledOff ? msg.toastStarOff : msg.toastStarOn, false, res.toggledOff ? eid : '');
        } else if (mode === 'active') {
          showToast(res.toggledOff ? msg.toastActiveOff : msg.toastActiveOn, false, res.toggledOff ? eid : '');
        } else if (mode === 'normal') {
          showToast(msg.toastDone, false, eid);
        } else if (mode === 'archive') {
          showToast(msg.toastArchived, false, eid);
        }
      } else {
        showToast(res?.error === 'NO_LS_ENV' ? msg.toastNoLsEnv : (res?.error || msg.toastFailed), true);
      }
    } finally {
      busy = false;
      renderState();
    }
  }

  function mount() {
    if (!D.body || root?.isConnected) return;
    D.getElementById(ROOT_ID)?.remove();

    const wrap = D.createElement('div');
    wrap.id = ROOT_ID;
    wrap.setAttribute('data-hist-open', '0');

    const pill = D.createElement('div');
    pill.className = 'agyt-pill';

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

    pill.append(starBtn, activeBtn, doneBtn, archBtn, histBtn);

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

  const onResize = () => { if (alive) trackPositionFor(320); };
  const onFocus = () => { if (alive) { syncLayoutObservers(); trackPositionFor(240); scheduleSync(true); } };
  const onClick = (e) => {
    if (root && root.contains(e.target)) return;
    if (e.target?.closest?.('[data-testid="conversation-row-sidebar"],[data-testid="new-conversation-button"],.agy-sidebar-row,aside')) {
      setTimeout(() => { if (alive) { syncLayoutObservers(); trackPositionFor(360); scheduleSync(true); } }, 80);
    } else if (e.target?.closest?.('header, [data-testid="title-menu-bar"], [data-testid="titlebar-more-actions"], [aria-label*="sidebar" i], [title*="sidebar" i]')) {
      trackPositionFor(360);
    }
  };
  const onScheme = () => { if (alive) syncTheme(); };

  function bindEvents() {
    W.addEventListener('resize', onResize);
    W.addEventListener('focus', onFocus);
    D.addEventListener('click', onClick, true);
    if (typeof ResizeObserver === 'function') {
      layoutRo = new ResizeObserver(() => {
        if (alive) trackPositionFor(360);
      });
      syncLayoutObservers();
    }
    try {
      colorMql = W.matchMedia?.('(prefers-color-scheme: dark)');
      colorMql?.addEventListener?.('change', onScheme);
    } catch {}
    themeObs = new MutationObserver(() => { if (alive) syncTheme(); });
    if (D.documentElement) themeObs.observe(D.documentElement, { attributes: true, attributeFilter: ['class', 'style', 'data-ag-cs-theme'] });
    if (D.body) themeObs.observe(D.body, { attributes: true, attributeFilter: ['class'] });
    const watchRoot = D.getElementById('root') || D.body;
    if (watchRoot) {
      obs = new MutationObserver(() => {
        if (!alive) return;
        const cidChanged = getActiveConvId() !== curCid;
        const curMore = D.querySelector('[data-testid="titlebar-more-actions"]');
        const curCv = D.querySelector('[data-testid="conversation-view"]');
        const anchorChanged = curMore !== lastMoreBtn || curCv !== lastConvView;
        if (!cidChanged && !anchorChanged) return;
        syncLayoutObservers();
        if (cidChanged) scheduleSync(true);
        trackPositionFor(300);
      });
      obs.observe(watchRoot, { childList: true, subtree: true });
    }
  }

  function applyState(payload) {
    if (!alive || !payload) return;
    if (payload.enabled === false) {
      destroy();
      return;
    }
    if (payload.locale) locale = payload.locale;
    if (payload.messages) msg = payload.messages;
    if (payload.css) ensureStyle(payload.css);
    mount();
    syncTheme();
    renderState();
    syncLayoutObservers();
    trackPositionFor(320);
  }

  function init(payload) {
    if (alive) {
      applyState(payload);
      return;
    }
    alive = true;
    applyState(payload);
    bindEvents();
  }

  function destroy() {
    if (!alive) return;
    alive = false;
    setPopOpen(false);
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = 0; }
    if (archTimer) { clearTimeout(archTimer); archTimer = 0; }
    if (toastTimer) { clearTimeout(toastTimer); toastTimer = 0; }
    if (trackRaf) { W.cancelAnimationFrame(trackRaf); trackRaf = 0; }
    trackUntil = 0;
    stableFrames = 0;
    for (const p of pending.values()) {
      clearTimeout(p.timer);
      try { p.resolve({ ok: false, destroyed: true }); } catch {}
    }
    pending.clear();
    try { delete W.__agyTidyConvResolve; } catch {}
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
    hasValidPos = false;
    lastPosKey = '';
    try { root?.remove(); } catch {}
    try { D.getElementById(STYLE_ID)?.remove(); } catch {}
    root = starBtn = activeBtn = doneBtn = archBtn = histBtn = pop = popHead = popList = toast = toastMsg = toastUndo = null;
    curCid = '';
    curStatus = null;
  }

  W.__agyTidyTopbar = {
    get alive() { return alive; },
    init,
    applyState,
    refresh: () => scheduleSync(true),
    destroy,
  };
})(typeof window !== 'undefined' ? window : globalThis);
