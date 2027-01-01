/* ============================================================
   YouTube Automation Agent console enhancement layer —
   themes, collapsible sidebar, mobile drawer, command palette,
   keyboard shortcuts, and instrumentation.
   Loads after app.js; preserves all existing contracts.
   ============================================================ */
/* global ui, renderNotifications, MutationObserver */
(() => {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const themeMedia = matchMedia('(prefers-color-scheme: light)');

  // Move focus to workspace without modifying the active hash route.
  $('#skip-navigation')?.addEventListener('click', () => $('#workspace')?.focus());

  /* ---------- 0. Theme manager (dark / light / system) ---------- */
  const THEME_KEY = 'yaa_theme';
  const THEME_ICONS = {
    dark: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>',
    light: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>',
    system: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/></svg>'
  };

  function getThemePref() {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light' || saved === 'system') return saved;
    } catch { /* storage unavailable */ }
    return 'dark';
  }

  function resolveTheme(pref) {
    if (pref === 'light') return 'light';
    if (pref === 'dark') return 'dark';
    return themeMedia.matches ? 'light' : 'dark';
  }

  function applyTheme(pref, persist = false) {
    const valid = pref === 'light' || pref === 'system' ? pref : 'dark';
    const resolved = resolveTheme(valid);
    document.documentElement.dataset.theme = resolved;
    document.documentElement.dataset.themePref = valid;
    if (persist) {
      try { localStorage.setItem(THEME_KEY, valid); } catch { /* ignore */ }
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', resolved === 'light' ? '#F8F9FB' : '#09090B');

    const toggle = $('#theme-toggle');
    if (toggle) {
      const next = valid === 'dark' ? 'light' : valid === 'light' ? 'system' : 'dark';
      toggle.innerHTML = THEME_ICONS[valid];
      toggle.setAttribute('aria-label', `Theme: ${valid}. Switch to ${next}`);
      toggle.title = `Theme: ${valid} (click for ${next})`;
    }
    $$('[data-theme-choice]').forEach(btn => {
      const active = btn.dataset.themeChoice === valid;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }

  applyTheme(getThemePref(), false);
  themeMedia.addEventListener?.('change', () => {
    if (getThemePref() === 'system') applyTheme('system', false);
  });

  $('#theme-toggle')?.addEventListener('click', () => {
    const current = getThemePref();
    const next = current === 'dark' ? 'light' : current === 'light' ? 'system' : 'dark';
    applyTheme(next, true);
  });
  $$('[data-theme-choice]').forEach(btn => {
    btn.addEventListener('click', () => applyTheme(btn.dataset.themeChoice, true));
  });

  /* ---------- 1. Collapsible sidebar & mobile drawer ---------- */
  const SIDEBAR_KEY = 'yaa_sidebar_collapsed';
  const collapseBtn = $('#sidebar-collapse-button');
  const mobileMenuBtn = $('#mobile-menu-button');
  const mobileBackdrop = $('#mobile-nav-backdrop');
  const sidebarEl = $('#app-sidebar');

  function syncCollapseButton() {
    if (!collapseBtn) return;
    const collapsed = document.documentElement.classList.contains('sidebar-collapsed');
    collapseBtn.setAttribute('aria-pressed', String(collapsed));
    collapseBtn.setAttribute('aria-label', collapsed ? 'Expand sidebar' : 'Collapse sidebar');
    collapseBtn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
  }

  function setSidebarCollapsed(collapsed) {
    document.documentElement.classList.toggle('sidebar-collapsed', collapsed);
    try { localStorage.setItem(SIDEBAR_KEY, String(collapsed)); } catch { /* ignore */ }
    syncCollapseButton();
  }

  syncCollapseButton();
  collapseBtn?.addEventListener('click', () => {
    setSidebarCollapsed(!document.documentElement.classList.contains('sidebar-collapsed'));
  });

  function setMobileNavOpen(open, restoreFocus = false) {
    const next = Boolean(open);
    document.body.classList.toggle('mobile-nav-open', next);
    mobileBackdrop?.classList.toggle('hidden', !next);
    mobileMenuBtn?.setAttribute('aria-expanded', String(next));
    if (next) {
      const first = sidebarEl?.querySelector('.nav-item.active, .nav-item');
      requestAnimationFrame(() => first?.focus());
    } else if (restoreFocus && mobileMenuBtn && mobileMenuBtn.getClientRects().length) {
      mobileMenuBtn.focus();
    }
  }

  mobileMenuBtn?.addEventListener('click', () => {
    setMobileNavOpen(!document.body.classList.contains('mobile-nav-open'));
  });
  mobileBackdrop?.addEventListener('click', () => setMobileNavOpen(false, true));
  sidebarEl?.addEventListener('click', event => {
    if (event.target.closest('.nav-item') && window.innerWidth <= 900) {
      setMobileNavOpen(false, false);
    }
  });
  window.addEventListener('resize', () => {
    if (window.innerWidth > 900 && document.body.classList.contains('mobile-nav-open')) {
      setMobileNavOpen(false, false);
    }
  });

  /* ---------- 2. View choreography ---------- */
  const VIEW_META = {
    overview: ['Channel home', 'Find the next story.', 'Home'],
    references: ['Channel intelligence', 'Learn from the pattern.', 'Competitor Research'],
    visuals: ['Visual production', 'Make the story visible.', 'Visual Production'],
    studio: ['Creator tools', 'Write, design, caption, and export locally.', 'Creator Tools'],
    operator: ['AI operator', 'Give YouTube Automation Agent the strategy.', 'AI Operator'],
    pipeline: ['Content operations', 'From idea to published.', 'Pipeline'],
    calendar: ['Editorial planning', 'Plan before you generate.', 'Calendar'],
    analytics: ['Performance', 'Turn results into the next move.', 'Analytics'],
    engagement: ['Audience engagement', 'Talk with the people watching.', 'Engagement'],
    readiness: ['System readiness', 'Verify before autonomy runs.', 'System Readiness'],
    settings: ['Channel settings', 'Make every agent sound like you.', 'Settings']
  };
  for (const item of $$('.nav-item')) {
    item.dataset.title = VIEW_META[item.dataset.view]?.[2] || item.dataset.view;
  }
  let currentView = ui.currentView;
  const baseSwitchView = window.switchView;
  if (typeof baseSwitchView === 'function') {
    window.switchView = function (view, updateHash = true) {
      if (!VIEW_META[view]) return baseSwitchView(view, updateHash);
      const changed = view !== currentView;
      currentView = view;
      baseSwitchView(view, updateHash);
      recordRecentView(view);
      closeNotifDrawer();
      if (window.innerWidth <= 900 && document.body.classList.contains('mobile-nav-open')) {
        setMobileNavOpen(false, false);
      }
      if (changed) window.scrollTo({ top: 0, behavior: reduceMotion ? 'auto' : 'smooth' });
    };
  }

  /* ---------- 2b. Density & appearance reset ---------- */
  const DENSITY_KEY = 'yaa_density';
  function applyDensity(density, persist = false) {
    const valid = density === 'compact' ? 'compact' : 'comfortable';
    document.documentElement.dataset.density = valid;
    if (persist) {
      try { localStorage.setItem(DENSITY_KEY, valid); } catch { /* ignore */ }
    }
    $$('[data-density-choice]').forEach(btn => {
      const active = btn.dataset.densityChoice === valid;
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', String(active));
    });
  }
  applyDensity((() => {
    try { return localStorage.getItem(DENSITY_KEY) || 'comfortable'; } catch { return 'comfortable'; }
  })(), false);
  $$('[data-density-choice]').forEach(btn => {
    btn.addEventListener('click', () => applyDensity(btn.dataset.densityChoice, true));
  });
  $('#reset-appearance-btn')?.addEventListener('click', () => {
    applyTheme('dark', true);
    applyDensity('comfortable', true);
    setSidebarCollapsed(false);
    if (typeof window.showToast === 'function') window.showToast('Appearance reset to studio defaults.');
  });

  /* ---------- 2c. Recently visited views ---------- */
  const RECENT_VIEWS_KEY = 'yaa_recent_views';
  function recordRecentView(view) {
    if (!VIEW_META[view]) return;
    try {
      const prev = JSON.parse(localStorage.getItem(RECENT_VIEWS_KEY) || '[]');
      const next = [view, ...(Array.isArray(prev) ? prev.filter(v => v !== view && VIEW_META[v]) : [])].slice(0, 4);
      localStorage.setItem(RECENT_VIEWS_KEY, JSON.stringify(next));
    } catch { /* ignore */ }
  }
  recordRecentView(currentView);

  /* ---------- 2d. Smart Creator Home command bar ---------- */
  function updateSmartHome(state) {
    const titleEl = $('#smart-next-title');
    const detailEl = $('#smart-next-detail');
    const ctaEl = $('#smart-next-cta');
    const contEl = $('#smart-continue-cta');
    if (!titleEl || !detailEl || !ctaEl) return;

    const failed = (state?.jobs || []).filter(j => ['failed', 'interrupted'].includes(j.status));
    const pendingReviews = (state?.pipeline || []).filter(i => ['needs_review', 'needs_attention'].includes(i.review_status) && i.schedule_status !== 'published');
    const scheduled = (state?.schedule || []).filter(i => i.status === 'scheduled');
    let nextView = 'overview';
    let nextActionFn = null;

    if (failed.length) {
      titleEl.textContent = `${failed.length} failed job${failed.length === 1 ? ' needs' : 's need'} attention`;
      detailEl.textContent = `Inspect "${failed[0].topic || 'recent run'}" to resume from its saved checkpoint.`;
      ctaEl.textContent = 'Review failed job';
      nextView = 'overview';
      nextActionFn = () => { $('#job-list')?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'center' }); };
    } else if (pendingReviews.length) {
      titleEl.textContent = `${pendingReviews.length} production${pendingReviews.length === 1 ? '' : 's'} awaiting approval`;
      detailEl.textContent = `Open "${pendingReviews[0].title || 'Untitled'}" to inspect checks, narration, and artwork.`;
      ctaEl.textContent = 'Review next video';
      nextActionFn = () => {
        if (typeof window.openContent === 'function') window.openContent(pendingReviews[0].id);
      };
    } else if (state?.system?.setupRequired) {
      titleEl.textContent = 'Setup Mode active — ready for manual planning';
      detailEl.textContent = 'No paid credentials required to explore storyboards, Visual Studio, and local settings.';
      ctaEl.textContent = 'Open onboarding guide';
      nextActionFn = () => openOnboardingDialog();
    } else if (scheduled.length) {
      titleEl.textContent = `${scheduled.length} upcoming release${scheduled.length === 1 ? '' : 's'} scheduled`;
      detailEl.textContent = 'Everything awaiting review is clear. Check the publishing calendar or plan the next story.';
      ctaEl.textContent = 'Open calendar';
      nextView = 'calendar';
    } else {
      titleEl.textContent = 'Workspace clear — start your next video';
      detailEl.textContent = 'Use the guided 8-stage flow to plan a topic, draft scripts, and review manual artwork.';
      ctaEl.textContent = 'Create video';
      nextActionFn = () => { if (!$('#generate-button')?.disabled) $('#generate-dialog')?.showModal(); };
    }
    ctaEl.onclick = () => {
      if (nextActionFn) return nextActionFn();
      window.switchView(nextView);
    };

    if (contEl) {
      let lastId = null;
      try { lastId = localStorage.getItem('yaa_last_project'); } catch { /* ignore */ }
      const match = lastId ? (state?.pipeline || []).find(i => String(i.id) === lastId) : null;
      if (match) {
        contEl.classList.remove('hidden');
        contEl.textContent = 'Continue last project';
        contEl.title = match.title || lastId;
        contEl.onclick = () => { if (typeof window.openContent === 'function') window.openContent(match.id); };
      } else {
        contEl.classList.add('hidden');
      }
    }
  }

  /* ---------- 2e. Notification Center ---------- */
  const READ_NOTIFS_KEY = 'yaa_read_notifs';
  const notifBtn = $('#notif-button');
  const notifDrawer = $('#notif-drawer');
  const notifBadge = $('#notif-unread-badge');
  const notifBody = $('#notif-drawer-body');

  function getReadNotifs() {
    try {
      const list = JSON.parse(localStorage.getItem(READ_NOTIFS_KEY) || '[]');
      return new Set(Array.isArray(list) ? list : []);
    } catch { return new Set(); }
  }
  function saveReadNotifs(set) {
    try { localStorage.setItem(READ_NOTIFS_KEY, JSON.stringify([...set].slice(-120))); } catch { /* ignore */ }
  }
  function buildNotificationItems(state) {
    const items = [];
    const seen = new Set();
    const push = item => {
      if (seen.has(item.key)) return;
      seen.add(item.key);
      items.push(item);
    };
    (state?.jobs || []).filter(j => ['failed', 'interrupted'].includes(j.status)).forEach(j => {
      push({
        key: `job:${j.id}:${j.status}:${j.completed_at || j.updated_at || j.error || ''}`,
        group: 'Needs attention',
        level: 'error',
        title: `Job ${j.status}`,
        message: j.topic || j.error || 'Inspect generation checkpoint.',
        ts: j.updated_at || j.created_at,
        view: 'overview'
      });
    });
    (state?.pipeline || []).filter(i => ['needs_review', 'needs_attention'].includes(i.review_status) && i.schedule_status !== 'published').slice(0, 5).forEach(i => {
      push({
        key: `rev:${i.id}`,
        group: 'Needs attention',
        level: 'warning',
        title: 'Approval pending',
        message: i.title || 'Untitled production',
        ts: i.updated_at || i.created_at,
        contentId: i.id
      });
    });
    (state?.notifications || []).slice(0, 12).forEach(n => {
      push({
        key: `notif:${n.id || `${n.title}:${n.created_at}`}`,
        group: 'Activity',
        level: n.level || n.severity || 'info',
        title: n.title || 'Workspace update',
        message: n.message || '',
        ts: n.created_at,
        view: n.view || 'overview'
      });
    });
    return items;
  }
  function renderNotifCenter(state) {
    if (!notifBody || !notifBadge) return;
    const readSet = getReadNotifs();
    const items = buildNotificationItems(state);
    const unread = items.filter(i => !readSet.has(i.key)).length;
    notifBadge.classList.toggle('hidden', unread === 0);
    if (!items.length) {
      notifBody.innerHTML = '<p class="empty-inline">All caught up. No alerts or pending approvals.</p>';
      return;
    }
    let lastGroup = '';
    notifBody.innerHTML = items.map(item => {
      const head = item.group !== lastGroup ? `<div class="notif-group-label">${item.group}</div>` : '';
      lastGroup = item.group;
      const isRead = readSet.has(item.key);
      const timeText = item.ts && typeof window.timeAgo === 'function' ? window.timeAgo(item.ts) : '';
      const safeTitle = String(item.title || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
      const safeMsg = String(item.message || '').replace(/[<>&"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]));
      return `${head}<button type="button" class="notif-item ${item.level}${isRead ? ' read' : ''}" data-notif-key="${item.key.replace(/"/g, '&quot;')}" data-notif-view="${item.view || ''}" data-notif-content="${item.contentId || ''}">
        <span class="notif-item-dot" aria-hidden="true"></span>
        <span class="notif-item-copy"><strong>${safeTitle}</strong><span>${safeMsg}</span>${timeText ? `<small>${timeText}</small>` : ''}</span>
      </button>`;
    }).join('');
  }
  function closeNotifDrawer() {
    if (!notifDrawer || notifDrawer.classList.contains('hidden')) return;
    notifDrawer.classList.add('hidden');
    notifBtn?.setAttribute('aria-expanded', 'false');
  }
  notifBtn?.addEventListener('click', event => {
    event.stopPropagation();
    const opening = notifDrawer?.classList.contains('hidden');
    notifDrawer?.classList.toggle('hidden', !opening);
    notifBtn.setAttribute('aria-expanded', String(Boolean(opening)));
    if (opening) renderNotifCenter(ui.state || {});
  });
  $('#notif-mark-read')?.addEventListener('click', () => {
    const readSet = getReadNotifs();
    buildNotificationItems(ui.state || {}).forEach(i => readSet.add(i.key));
    saveReadNotifs(readSet);
    renderNotifCenter(ui.state || {});
  });
  notifBody?.addEventListener('click', event => {
    const btn = event.target.closest('[data-notif-key]');
    if (!btn) return;
    const readSet = getReadNotifs();
    readSet.add(btn.dataset.notifKey);
    saveReadNotifs(readSet);
    closeNotifDrawer();
    if (btn.dataset.notifContent && typeof window.openContent === 'function') {
      window.openContent(btn.dataset.notifContent);
    } else if (btn.dataset.notifView) {
      window.switchView(btn.dataset.notifView);
    }
    renderNotifCenter(ui.state || {});
  });
  document.addEventListener('click', event => {
    if (!notifDrawer?.classList.contains('hidden') && !event.target.closest('.notif-anchor')) {
      closeNotifDrawer();
    }
  });

  /* ---------- 2f. First-time optional onboarding ---------- */
  const ONBOARDING_KEY = 'yaa_onboarding_v1';
  const ONBOARDING_STEPS = [
    { id: 'theme', title: 'Choose Dark, Light, or System theme & density', detail: 'Available in the topbar or Settings → Appearance & layout.' },
    { id: 'settings', title: 'Review local channel identity & guardrails', detail: 'Set your channel name, pillars, timezone, and blocked topics without touching YouTube.' },
    { id: 'readiness', title: 'Inspect local system readiness', detail: 'See which local tools (SQLite, FFmpeg) are ready and which external credentials are optional.' },
    { id: 'storyboard', title: 'Try importing a storyboard JSON or manual shot', detail: 'Use the Overview storyboard drawer or open Visual Studio to inspect manual QC checks.' },
    { id: 'create', title: 'Plan your first video via the 8-stage workflow', detail: 'Understand which stages run automatically and where human approval gates keep control.' }
  ];
  function loadOnboarding() {
    try {
      const parsed = JSON.parse(localStorage.getItem(ONBOARDING_KEY) || '{}');
      return { dismissed: Boolean(parsed.dismissed), done: Array.isArray(parsed.done) ? parsed.done : [] };
    } catch { return { dismissed: false, done: [] }; }
  }
  function saveOnboarding(data) {
    try { localStorage.setItem(ONBOARDING_KEY, JSON.stringify(data)); } catch { /* ignore */ }
  }
  function renderOnboarding() {
    const data = loadOnboarding();
    const banner = $('#onboarding-banner');
    const prog = $('#onboarding-banner-progress');
    const list = $('#onboarding-checklist');
    if (prog) prog.textContent = `${data.done.length} of ${ONBOARDING_STEPS.length} steps checked · Optional & saved locally`;
    if (banner) banner.classList.toggle('hidden', data.dismissed || data.done.length >= ONBOARDING_STEPS.length);
    if (list) {
      list.innerHTML = ONBOARDING_STEPS.map(step => {
        const checked = data.done.includes(step.id);
        return `<label class="onboarding-step${checked ? ' done' : ''}">
          <input type="checkbox" data-onboarding-step="${step.id}" ${checked ? 'checked' : ''}>
          <span class="onboarding-step-copy"><strong>${step.title}</strong><small>${step.detail}</small></span>
        </label>`;
      }).join('');
    }
  }
  function openOnboardingDialog() {
    renderOnboarding();
    const dlg = $('#onboarding-dialog');
    if (dlg && !dlg.open) dlg.showModal();
  }
  renderOnboarding();
  $('#open-onboarding-btn')?.addEventListener('click', openOnboardingDialog);
  $('#dismiss-onboarding-btn')?.addEventListener('click', () => {
    const data = loadOnboarding();
    data.dismissed = true;
    saveOnboarding(data);
    renderOnboarding();
  });
  $('#restart-onboarding-btn')?.addEventListener('click', () => {
    saveOnboarding({ dismissed: false, done: [] });
    openOnboardingDialog();
  });
  $('#onboarding-go-settings')?.addEventListener('click', () => {
    $('#onboarding-dialog')?.close();
    window.switchView('settings');
  });
  $('#onboarding-checklist')?.addEventListener('change', event => {
    const box = event.target.closest('[data-onboarding-step]');
    if (!box) return;
    const data = loadOnboarding();
    const id = box.dataset.onboardingStep;
    data.done = box.checked ? [...new Set([...data.done, id])] : data.done.filter(x => x !== id);
    saveOnboarding(data);
    renderOnboarding();
  });

  /* ---------- 2g. Settings search, jump nav & discard ---------- */
  $('#settings-search')?.addEventListener('input', event => {
    const q = event.currentTarget.value.trim().toLowerCase();
    $$('[data-settings-card]').forEach(card => {
      const hay = `${card.dataset.settingsCard || ''} ${card.textContent || ''}`.toLowerCase();
      card.classList.toggle('search-hidden', Boolean(q) && !hay.includes(q));
    });
  });
  $$('[data-settings-jump]').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = document.querySelector(btn.dataset.settingsJump);
      if (target) target.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    });
  });
  const profileForm = $('#profile-form');
  const discardBtn = $('#discard-settings-button');
  if (profileForm && discardBtn) {
    const syncDirty = () => {
      discardBtn.classList.toggle('hidden', profileForm.dataset.dirty !== 'true');
    };
    profileForm.addEventListener('input', () => requestAnimationFrame(syncDirty));
    profileForm.addEventListener('change', () => requestAnimationFrame(syncDirty));
    discardBtn.addEventListener('click', () => {
      profileForm.dataset.dirty = 'false';
      if (typeof window.populateSettings === 'function') {
        window.populateSettings(ui.state?.profile || {}, ui.state?.settings || {}, ui.state?.system?.videoProviders || []);
      }
      discardBtn.classList.add('hidden');
      $('#unsaved-indicator')?.classList.add('hidden');
      if (typeof window.showToast === 'function') window.showToast('Unsaved changes discarded.');
    });
  }

  /* ---------- 2h. Restore saved pipeline filter & sort ---------- */
  try {
    const savedFilter = localStorage.getItem('yaa_pipeline_filter');
    if (savedFilter && $('#pipeline-filter')) $('#pipeline-filter').value = savedFilter;
    const savedSort = localStorage.getItem('yaa_pipeline_sort');
    if (savedSort && $('#pipeline-sort')) {
      $('#pipeline-sort').value = savedSort;
      ui.pipelineSort = savedSort;
    }
  } catch { /* ignore */ }

  /* ---------- 2i. Live character counters on maxlength inputs ---------- */
  const counterUpdaters = new WeakMap();
  function attachCharCounters(root = document) {
    root.querySelectorAll('textarea[maxlength], input[maxlength]').forEach(field => {
      if (field.dataset.counterBound === 'true') {
        counterUpdaters.get(field)?.();
        return;
      }
      const max = Number(field.getAttribute('maxlength'));
      if (!max || max < 80) return;
      field.dataset.counterBound = 'true';
      const counter = document.createElement('small');
      counter.className = 'char-counter';
      counter.setAttribute('aria-hidden', 'true');
      const update = () => {
        const len = field.value.length;
        counter.textContent = `${len} / ${max}`;
        counter.classList.toggle('near-limit', len >= max * 0.85 && len < max);
        counter.classList.toggle('at-limit', len >= max);
      };
      counterUpdaters.set(field, update);
      field.addEventListener('input', update);
      field.insertAdjacentElement('afterend', counter);
      update();
    });
  }
  window.refreshCharCounters = attachCharCounters;
  attachCharCounters(document);

  /* ---------- 2j. Studio Focus Mode, Audio Speed & Timeline Zoom ---------- */
  const contentDialog = $('#content-dialog');
  function enhanceContentDialog() {
    if (!contentDialog || !contentDialog.open) return;
    attachCharCounters(contentDialog);
    const heading = contentDialog.querySelector('.dialog-heading');
    if (heading && !heading.querySelector('[data-focus-mode-btn]')) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'button secondary small focus-mode-toggle';
      btn.dataset.focusModeBtn = 'true';
      btn.setAttribute('aria-pressed', String(document.body.classList.contains('studio-focus-mode')));
      btn.textContent = document.body.classList.contains('studio-focus-mode') ? 'Exit focus' : 'Focus mode';
      btn.addEventListener('click', () => {
        const next = !document.body.classList.contains('studio-focus-mode');
        document.body.classList.toggle('studio-focus-mode', next);
        btn.setAttribute('aria-pressed', String(next));
        btn.textContent = next ? 'Exit focus' : 'Focus mode';
      });
      const closeBtn = heading.querySelector('.close-button');
      heading.insertBefore(btn, closeBtn);
    }
    const timeline = contentDialog.querySelector('.manual-shot-timeline');
    if (timeline && !contentDialog.querySelector('.studio-controls-bar')) {
      const bar = document.createElement('div');
      bar.className = 'studio-controls-bar';
      bar.innerHTML = `<label><span>Audio speed</span><select data-studio-speed><option value="0.75">0.75×</option><option value="1" selected>1×</option><option value="1.25">1.25×</option><option value="1.5">1.5×</option><option value="2">2×</option></select></label><label><span>Timeline zoom</span><input type="range" min="100" max="240" step="20" value="100" data-studio-zoom></label><span data-studio-zoom-val>100%</span>`;
      timeline.insertAdjacentElement('afterend', bar);
      bar.querySelector('[data-studio-speed]').addEventListener('change', e => {
        const rate = Number(e.currentTarget.value) || 1;
        contentDialog.querySelectorAll('audio, video').forEach(media => { media.playbackRate = rate; });
      });
      bar.querySelector('[data-studio-zoom]').addEventListener('input', e => {
        const zoom = Number(e.currentTarget.value) || 100;
        bar.querySelector('[data-studio-zoom-val]').textContent = `${zoom}%`;
        const track = contentDialog.querySelector('.manual-timeline-track');
        if (track) track.style.transform = zoom === 100 ? '' : `scaleX(${zoom / 100})`;
        if (track) track.style.transformOrigin = 'left center';
      });
    }
  }
  if (contentDialog) {
    new MutationObserver(() => requestAnimationFrame(enhanceContentDialog)).observe(contentDialog, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });
    contentDialog.addEventListener('close', () => document.body.classList.remove('studio-focus-mode'));
  }

  /* ---------- 2k. Keyboard shortcuts dialog ---------- */
  const shortcutsDlg = $('#shortcuts-dialog');
  $('#shortcuts-button')?.addEventListener('click', () => shortcutsDlg?.showModal());

  /* ---------- 3. Count-up instrumentation ---------- */
  const easeOut = t => 1 - Math.pow(1 - t, 3);
  function countUp(el) {
    if (!el || reduceMotion) return;
    const raw = (el.textContent || '').trim();
    const match = raw.match(/^(\d[\d,]*)(.*)$/);
    if (!match) return;
    const target = Number(match[1].replaceAll(',', ''));
    if (!Number.isFinite(target) || target === 0 || target > 100000) return;
    if (el.dataset.counted === String(target)) return;
    el.dataset.counted = String(target);
    const suffix = match[2];
    const dur = 600;
    const start = performance.now();
    function frame(now) {
      const t = Math.min(1, (now - start) / dur);
      el.textContent = `${Math.round(target * easeOut(t)).toLocaleString()}${suffix}`;
      if (t < 1) requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
  const origRenderDashboard = window.renderDashboard;
  if (typeof origRenderDashboard === 'function') {
    window.renderDashboard = function (...args) {
      origRenderDashboard.apply(this, args);
      document.body.dataset.automationPaused = String(Boolean(ui.state?.system?.automationPaused));
      const versionLabel = $('.console-version');
      if (versionLabel && ui.state?.system?.version) versionLabel.textContent = `v${ui.state.system.version}`;
      updateSmartHome(ui.state || {});
      renderNotifCenter(ui.state || {});
      renderOnboarding();
      requestAnimationFrame(() => {
        ['#stat-review', '#stat-scheduled', '#stat-published', '#analytics-total'].forEach(s => countUp($(s)));
        const score = $('#stat-score');
        if (score && /\d/.test(score.textContent)) {
          score.dataset.counted = '';
          score.classList.remove('score-pop');
          void score.offsetWidth;
          score.classList.add('score-pop');
        }
      });
    };
  }

  /* ---------- 4. Command palette ---------- */
  const palette = document.createElement('div');
  palette.className = 'cmdk-backdrop hidden';
  palette.innerHTML = `
    <div class="cmdk" role="dialog" aria-modal="true" aria-label="Command palette">
      <div class="cmdk-head">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
        <input class="cmdk-input" type="text" placeholder="Jump to a view, change theme, or run a command…" aria-label="Command input" autocomplete="off" spellcheck="false">
        <kbd>esc</kbd>
      </div>
      <div class="cmdk-list" role="listbox" aria-label="Commands"></div>
      <div class="cmdk-foot"><span><kbd>↑</kbd><kbd>↓</kbd> navigate</span><span><kbd>↵</kbd> run</span><span class="cmdk-brand">YouTube Automation Agent</span></div>
    </div>`;
  document.body.appendChild(palette);
  const listEl = palette.querySelector('.cmdk-list');
  const inputEl = palette.querySelector('.cmdk-input');

  function buildCommands() {
    const cmds = Object.entries(VIEW_META).map(([id, meta]) => ({
      group: 'Navigate', icon: 'view', label: meta[2],
      hint: meta[1], keywords: `${id} ${meta[0]}`, run: () => window.switchView(id)
    }));
    const action = (label, hint, selector, keywords) => ({
      group: 'Actions', icon: 'action', label, hint, keywords,
      run: () => { const el = $(selector); if (el) el.click(); }
    });
    cmds.push(
      action('Create video', 'Queue a new generation job', '#generate-button', 'generate new video create'),
      action('Add backlog idea', 'Save a topic for later', '#add-idea-button', 'idea backlog topic'),
      action('Run verified readiness check', 'Prove the production path', '#run-readiness-button', 'readiness verify dry run check'),
      ui.state?.system?.automationPaused
        ? action('Resume automation', 'Unpause the scheduler', '#automation-toggle', 'resume unpause automation play')
        : action('Pause automation', 'Halt scheduled generation', '#automation-toggle', 'pause halt automation stop'),
      action('Refresh dashboard data', 'Pull latest state now', '#refresh-button', 'refresh reload sync data'),
      action('Set dashboard API key', 'Store access key in this browser', '#api-key-button', 'api key auth credentials'),
      {
        group: 'Appearance & layout', icon: 'layout', label: 'Toggle sidebar',
        hint: 'Expand or collapse the left navigation rail', keywords: 'sidebar rail collapse expand compact',
        run: () => setSidebarCollapsed(!document.documentElement.classList.contains('sidebar-collapsed'))
      },
      {
        group: 'Appearance & layout', icon: 'layout', label: 'Density: Compact',
        hint: 'Tighten card and table spacing', keywords: 'density compact dense',
        run: () => applyDensity('compact', true)
      },
      {
        group: 'Appearance & layout', icon: 'layout', label: 'Density: Comfortable',
        hint: 'Standard spacious workspace rhythm', keywords: 'density comfortable normal',
        run: () => applyDensity('comfortable', true)
      },
      {
        group: 'Appearance & layout', icon: 'action', label: 'Keyboard shortcuts',
        hint: 'Show shortcut reference (?)', keywords: 'shortcuts keys help hotkeys',
        run: () => shortcutsDlg?.showModal()
      },
      {
        group: 'Appearance & layout', icon: 'action', label: 'Open onboarding guide',
        hint: 'Review the optional 5-step checklist', keywords: 'onboarding guide welcome checklist',
        run: () => openOnboardingDialog()
      },
      {
        group: 'Appearance & layout', icon: 'theme', label: 'Theme: Dark',
        hint: 'Switch to dark workspace surface', keywords: 'theme dark mode night',
        run: () => applyTheme('dark', true)
      },
      {
        group: 'Appearance & layout', icon: 'theme', label: 'Theme: Light',
        hint: 'Switch to crisp light workspace surface', keywords: 'theme light mode day',
        run: () => applyTheme('light', true)
      },
      {
        group: 'Appearance & layout', icon: 'theme', label: 'Theme: System',
        hint: 'Match your operating system appearance', keywords: 'theme system auto os',
        run: () => applyTheme('system', true)
      }
    );
    try {
      const recent = JSON.parse(localStorage.getItem(RECENT_VIEWS_KEY) || '[]');
      if (Array.isArray(recent) && recent.length) {
        cmds.unshift(...recent.filter(v => VIEW_META[v]).map(v => ({
          group: 'Recent', icon: 'view', label: VIEW_META[v][2],
          hint: 'Recently visited', keywords: `recent ${v} ${VIEW_META[v][2]}`, run: () => window.switchView(v)
        })));
      }
    } catch { /* ignore */ }
    return cmds;
  }

  let filtered = [];
  let selected = 0;

  function icon(kind) {
    if (kind === 'view') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14M13 6l6 6-6 6"/></svg>';
    }
    if (kind === 'theme') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/></svg>';
    }
    if (kind === 'layout') {
      return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2 4.5 13.5H11l-1 8.5 9-12h-6.5z"/></svg>';
  }

  function renderList() {
    const q = inputEl.value.trim().toLowerCase();
    const cmds = buildCommands();
    filtered = q ? cmds.filter(c => `${c.label} ${c.hint} ${c.keywords}`.toLowerCase().includes(q)) : cmds;
    selected = Math.min(selected, Math.max(0, filtered.length - 1));
    if (!filtered.length) {
      listEl.innerHTML = '<div class="cmdk-empty">No matching commands.</div>';
      return;
    }
    let lastGroup = '';
    listEl.innerHTML = filtered.map((c, i) => {
      const head = c.group !== lastGroup ? `<p class="cmdk-group">${c.group}</p>` : '';
      lastGroup = c.group;
      return `${head}<div class="cmdk-row ${i === selected ? 'selected' : ''}" role="option" aria-selected="${i === selected}" data-cmd="${i}">
        <span class="cmdk-icon">${icon(c.icon)}</span>
        <span class="cmdk-label">${c.label}</span>
        <span class="cmdk-hint">${c.hint}</span>
      </div>`;
    }).join('');
    listEl.querySelector('.cmdk-row.selected')?.scrollIntoView({ block: 'nearest' });
  }

  let returnFocus = null;
  function openPalette() {
    if (document.body.classList.contains('mobile-nav-open')) setMobileNavOpen(false, false);
    const active = document.activeElement;
    returnFocus = active instanceof window.HTMLElement && active !== document.body ? active : null;
    palette.classList.remove('hidden');
    document.body.classList.add('cmdk-open');
    inputEl.value = '';
    selected = 0;
    renderList();
    requestAnimationFrame(() => inputEl.focus());
  }
  function closePalette({ restoreFocus = true } = {}) {
    palette.classList.add('hidden');
    document.body.classList.remove('cmdk-open');
    const target = returnFocus;
    returnFocus = null;
    if (restoreFocus && target && target.isConnected && !target.disabled) target.focus();
    if (palette.contains(document.activeElement)) document.activeElement.blur();
  }
  function runCommand(index) {
    const cmd = filtered[index];
    if (!cmd) return;
    closePalette({ restoreFocus: false });
    setTimeout(() => cmd.run(), 60);
  }

  palette.addEventListener('click', event => {
    if (event.target === palette) return closePalette();
    const row = event.target.closest('[data-cmd]');
    if (row) runCommand(Number(row.dataset.cmd));
  });
  inputEl.addEventListener('input', () => { selected = 0; renderList(); });

  document.addEventListener('keydown', event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      return palette.classList.contains('hidden') ? openPalette() : closePalette();
    }
    if (!palette.classList.contains('hidden')) {
      if (event.key === 'Tab') {
        const focusable = Array.from(palette.querySelectorAll('input, button, a[href], select, textarea, [tabindex]:not([tabindex="-1"])'))
          .filter(el => !el.disabled && el.getClientRects().length > 0);
        event.preventDefault();
        if (!focusable.length) return;
        const current = focusable.indexOf(document.activeElement);
        const step = event.shiftKey ? -1 : 1;
        const next = current === -1
          ? (event.shiftKey ? focusable.length - 1 : 0)
          : (current + step + focusable.length) % focusable.length;
        focusable[next].focus();
        return;
      }
      if (event.key === 'Escape') { event.preventDefault(); return closePalette(); }
      if (event.key === 'ArrowDown') { event.preventDefault(); selected = Math.min(filtered.length - 1, selected + 1); return renderList(); }
      if (event.key === 'ArrowUp') { event.preventDefault(); selected = Math.max(0, selected - 1); return renderList(); }
      if (event.key === 'Enter') { event.preventDefault(); return runCommand(selected); }
      return;
    }
    if (event.key === 'Escape' && document.body.classList.contains('studio-focus-mode')) {
      document.body.classList.remove('studio-focus-mode');
      return;
    }
    if (event.key === 'Escape' && notifDrawer && !notifDrawer.classList.contains('hidden')) {
      event.preventDefault();
      return closeNotifDrawer();
    }
    if (event.key === 'Escape' && document.body.classList.contains('mobile-nav-open')) {
      event.preventDefault();
      return setMobileNavOpen(false, true);
    }
    // Typing guard: chords only outside form fields
    const tag = event.target.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || event.target.isContentEditable;
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;

    if (event.key === '?') { event.preventDefault(); return shortcutsDlg?.showModal(); }
    if (event.key === '[') {
      const prevBtn = contentDialog?.querySelector('[data-manual-action="previous"]');
      if (prevBtn && !prevBtn.disabled) { event.preventDefault(); prevBtn.click(); }
      return;
    }
    if (event.key === ']') {
      const nextBtn = contentDialog?.querySelector('[data-manual-action="next"]');
      if (nextBtn && !nextBtn.disabled) { event.preventDefault(); nextBtn.click(); }
      return;
    }
    if (event.key === '/') { event.preventDefault(); return openPalette(); }
    if (event.key.toLowerCase() === 'n') {
      event.preventDefault();
      if (!$('#generate-button').disabled) $('#generate-dialog').showModal();
      return;
    }
    if (event.key.toLowerCase() === 'g') {
      chordArmed = true;
      clearTimeout(chordTimer);
      chordTimer = setTimeout(() => { chordArmed = false; }, 1200);
      return;
    }
    if (chordArmed) {
      const map = { o: 'overview', p: 'pipeline', c: 'calendar', a: 'analytics', e: 'engagement', v: 'visuals', t: 'studio', r: 'readiness', s: 'settings', d: 'operator' };
      const view = map[event.key.toLowerCase()];
      chordArmed = false;
      clearTimeout(chordTimer);
      if (view) { event.preventDefault(); window.switchView(view); }
    }
  });
  let chordArmed = false;
  let chordTimer = null;

  // Visible trigger in the topbar
  const trigger = document.createElement('button');
  trigger.className = 'kbd-trigger';
  trigger.type = 'button';
  trigger.setAttribute('aria-label', 'Open command palette');
  trigger.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span>Search</span><kbd>Ctrl K</kbd>';
  trigger.addEventListener('click', () => openPalette());
  $('.top-actions')?.prepend(trigger);

  /* ---------- 5. Sticky topbar elevation ---------- */
  window.addEventListener('scroll', () => {
    document.body.classList.toggle('scrolled', window.scrollY > 10);
  }, { passive: true });

  /* ---------- 6. Toast v2 (icon + slide, keeps API) ---------- */
  const origShowToast = window.showToast;
  if (typeof origShowToast === 'function') {
    window.showToast = function (message, type = 'success') {
      const toast = $('#toast');
      const iconPath = type === 'error'
        ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="9.5"/><path d="M12 7.5v5.5M12 16.5v.5"/></svg>'
        : type === 'warning'
          ? '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 2.5 20h19z"/><path d="M12 10v4M12 17v.5"/></svg>'
          : '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9.5"/><path d="m8 12.5 2.8 2.8L16.5 9"/></svg>';
      toast.innerHTML = `<span class="toast-icon ${type}">${iconPath}</span><span class="toast-msg"></span>`;
      toast.querySelector('.toast-msg').textContent = message;
      toast.className = `toast ${type}`;
      void toast.offsetWidth;
      toast.classList.add('armed');
      clearTimeout(ui.toastTimer);
      ui.toastTimer = setTimeout(() => toast.classList.add('hidden'), 4200);
    };
  }

  /* ---------- 7. Live relative-time ticker ---------- */
  setInterval(() => {
    if (ui.state && !ui.refreshing && !document.hidden) {
      try {
        renderNotifications(ui.state.notifications || [], ui.state.events || []);
      } catch { /* next tick */ }
    }
  }, 30000);

  /* ---------- 8. Sidebar status cluster (clock + version) ---------- */
  const footer = $('.sidebar-footer');
  if (footer) {
    const cluster = document.createElement('div');
    cluster.className = 'console-meta';
    cluster.innerHTML = `
      <div class="console-clock"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg><span>--:--</span></div>
      <span class="console-version">local</span>`;
    footer.prepend(cluster);
    const clockLabel = cluster.querySelector('.console-clock span');
    const tickClock = () => {
      clockLabel.textContent = new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    };
    tickClock();
    setInterval(tickClock, 15000);
  }

  /* ---------- 9. First-paint boot sequence ---------- */
  requestAnimationFrame(() => requestAnimationFrame(() => {
    document.documentElement.classList.remove('preboot');
  }));
})();
