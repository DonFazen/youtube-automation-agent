/* ============================================================
   Phase 4 Creator Tools Workspace
   - Professional Script Editor (versions, diff, Unicode/RTL, autosave)
   - Canvas Thumbnail Studio (layers, drag/resize/rotate, presets, previews, export)
   - Centralized Media Asset Library (grid/list, filters, dedupe, reuse, protection)
   - Audio & Voiceover Workspace (decoded waveform, seek, speed, volume, scene markers)
   - Advanced Subtitle Editor (SRT/VTT, split/merge/offset, overlap/CPS, styling)
   - Export Center & Free/Local Capability Matrix
   - Enhanced 8-Stage Creation Wizard Summary & Draft Save
   ============================================================ */
/* global ui, api, escapeHTML, showToast, Blob, Image, AudioContext, URLSearchParams, navigator */
(() => {
  'use strict';

  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const DEFAULT_PROJECT_ID = 'local_workspace';

  const state = {
    initialized: false,
    activeTab: 'script',
    projectId: DEFAULT_PROJECT_ID,
    projects: [],
    capabilities: null,
    // Script Studio
    script: {
      loadedProjectId: null,
      loadFailed: false,
      title: '',
      body: '',
      language: 'en',
      direction: 'auto',
      paceWpm: 150,
      revisions: [],
      baseRevision: 0,
      approvedRevision: null,
      undoStack: [],
      redoStack: [],
      dirty: false,
      saveTimer: null,
      pendingDraft: null,
      compareRev: null,
      recoveryDraft: null
    },
    // Thumbnail Studio
    thumb: {
      id: null,
      ownerProjectId: DEFAULT_PROJECT_ID,
      loadedProjectId: null,
      loadSeq: 0,
      loadFailed: false,
      revision: 0,
      dirty: false,
      editSeq: 0,
      explicitBlank: false,
      conflict: null,
      missingAssetIds: [],
      title: 'Episode Thumbnail',
      preset: 'youtube_16_9',
      width: 1280,
      height: 720,
      bgColor: '#13141A',
      safeGuides: true,
      compareMode: false,
      selectedId: null,
      layers: [],
      imagesCache: new Map(),
      loadingImages: new Map(),
      undoStack: [],
      redoStack: [],
      dragging: null,
      savedList: [],
      exportHistory: []
    },
    // Asset Library
    assets: {
      items: [],
      total: 0,
      offset: 0,
      layout: 'grid',
      search: '',
      kind: '',
      uploadKind: 'image',
      sort: 'newest',
      favOnly: false
    },
    // Audio & Subtitles
    audio: {
      assetId: '',
      url: '',
      duration: 0,
      peaks: [],
      peakSource: 'none',
      currentTime: 0,
      rate: 1,
      volume: 1,
      timingSource: 'estimated'
    },
    subs: {
      loadedProjectId: null,
      loading: false,
      loadFailed: false,
      loadError: '',
      loadSeq: 0,
      revision: 0,
      language: 'en',
      cues: [],
      style: { fontSize: 28, textColor: '#FFFFFF', backgroundColor: '#000000', outline: true, position: 'bottom', align: 'center' },
      search: '',
      dirty: false,
      editSeq: 0
    },
    exports: []
  };

  const PRESETS = {
    youtube_16_9: { width: 1280, height: 720, label: 'YouTube 16:9 (1280×720)' },
    vertical_9_16: { width: 1080, height: 1920, label: 'Shorts 9:16 (1080×1920)' },
    square_1_1: { width: 1080, height: 1080, label: 'Square 1:1 (1080×1080)' }
  };

  function setSaveStatus(label, kind = 'unverified') {
    const el = $('#studio-save-status');
    if (!el) return;
    el.textContent = label;
    el.className = `status ${kind}`;
  }

  function safeStorageGet(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch { return null; }
  }
  // Returns false when the browser blocks storage or it is full.
  function safeStorageSet(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch { return false; }
  }
  function safeStorageRemove(key) {
    try { localStorage.removeItem(key); } catch { /* ignore */ }
  }

  function countWords(text) {
    const cleaned = String(text || '').trim();
    if (!cleaned) return 0;
    const cjk = (cleaned.match(/[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g) || []).length;
    const nonCjk = cleaned.replace(/[\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]/g, ' ').trim();
    return (nonCjk ? nonCjk.split(/\s+/).filter(Boolean).length : 0) + Math.round(cjk / 2);
  }

  function fmtDur(sec) {
    const s = Math.max(0, Number(sec) || 0);
    const m = Math.floor(s / 60);
    const r = Math.floor(s % 60);
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function fmtTs(sec, sep = '.') {
    const totalMs = Math.round(Math.max(0, Number(sec) || 0) * 1000);
    const h = Math.floor(totalMs / 3600000);
    const m = Math.floor((totalMs % 3600000) / 60000);
    const s = Math.floor((totalMs % 60000) / 1000);
    const ms = totalMs % 1000;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}${sep}${String(ms).padStart(3, '0')}`;
  }

  function parseTs(str) {
    const m = String(str || '').trim().replace(',', '.').match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?$/);
    if (!m) return null;
    const hrs = Number(m[1] || 0);
    const mins = Number(m[2]);
    const secs = Number(m[3]);
    const ms = Number(String(m[4] || '0').padEnd(3, '0').slice(0, 3));
    if (mins >= 60 || secs >= 60) return null;
    return hrs * 3600 + mins * 60 + secs + ms / 1000;
  }

  // Keep these two in step with escapeVttText and decodeVttText in utils/creator-studio-service.js.
  function escapeVttText(text) {
    return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  function decodeVttText(text) {
    const entities = { amp: '&', lt: '<', gt: '>', nbsp: '\u00a0', lrm: '\u200e', rlm: '\u200f' };
    return text
      .replace(/<\/?(?:c|i|b|u|ruby|rt|v|lang)(?:\.[^\s<>]*)?(?:[ \t][^<>]*)?>|<[\d:]+\.\d{3}>/g, '')
      .replace(/&(amp|lt|gt|nbsp|lrm|rlm);/g, (_, name) => entities[name]);
  }

  function parseSubsText(raw) {
    const isVtt = /^WEBVTT\b/i.test(String(raw || '').trimStart());
    const text = String(raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/^WEBVTT[^\n]*\n+/i, '').trim();
    if (!text) return { cues: [] };
    const out = [];
    let invalidBlock;
    for (const [index, block] of text.split(/\n(?:[ \t]*\n)+/).entries()) {
      const lines = block.split('\n').map(l => l.trimEnd());
      if (isVtt && /^(?:NOTE(?:[ \t]|$)|STYLE$|REGION$)/.test(lines[0])) continue;
      const ti = lines[0].includes('-->') ? 0 : (lines[1]?.includes('-->') ? 1 : -1);
      const m = lines[ti]?.match(/^([0-9:,.]+)\s*-->\s*([0-9:,.]+)(?:\s|$)/);
      if (!m) { invalidBlock ??= index + 1; continue; }
      const start = parseTs(m[1]);
      const end = parseTs(m[2]);
      const cueText = lines.slice(ti + 1).join('\n').trim();
      if (start !== null && end !== null && cueText) {
        const body = isVtt ? decodeVttText(cueText).trim() : cueText;
        if (!body) continue; // Only markup or "&nbsp;": a player shows nothing here.
        out.push({ id: `cue_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`, start, end, text: body });
      } else invalidBlock ??= index + 1;
    }
    return { cues: out, invalidBlock };
  }

  function formatSRT(cues) {
    return cues.map((c, i) => `${i + 1}\n${fmtTs(c.start, ',')} --> ${fmtTs(c.end, ',')}\n${String(c.text || '').trim()}\n`).join('\n');
  }

  function subtitleFontSize(value) {
    return Math.max(12, Math.min(72, Number(value) || 28));
  }

  function formatVTT(cues, style = {}) {
    const hasStyle = style && (style.fontSize || style.textColor || style.backgroundColor);
    const styleBlock = hasStyle
      ? `STYLE\n::cue {\n  font-size: ${subtitleFontSize(style.fontSize)}px;\n  color: ${/^#[0-9a-fA-F]{6}$/.test(style.textColor || '') ? style.textColor : '#FFFFFF'};\n  background-color: ${/^#[0-9a-fA-F]{6}$/.test(style.backgroundColor || '') ? style.backgroundColor : '#000000'};\n}\n\n`
      : '';
    const align = ['start', 'center', 'end'].includes(style.align) ? ` align:${style.align}` : '';
    const line = style.position === 'top' ? ' line:8%' : style.position === 'middle' ? ' line:50%' : '';
    return `WEBVTT\n\n${styleBlock}${cues.map((c, i) => `${i + 1}\n${fmtTs(c.start, '.')} --> ${fmtTs(c.end, '.')}${align}${line}\n${escapeVttText(String(c.text || '').trim())}\n`).join('\n')}`;
  }

  function fmtBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function downloadText(fileName, content, mime = 'text/plain;charset=utf-8') {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function localApiKey() {
    try { return localStorage.getItem('yaa_api_key') || ''; } catch { return ''; }
  }

  async function apiRaw(url, method, body, headers = {}) {
    const key = localApiKey();
    const res = await fetch(url, {
      method,
      body,
      headers: { ...(key ? { 'x-api-key': key } : {}), ...headers }
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || res.statusText || 'Upload failed');
    return data;
  }

  function diffLinesSimple(oldText, newText) {
    const a = String(oldText || '').split('\n');
    const b = String(newText || '').split('\n');
    const max = Math.max(a.length, b.length);
    const rows = [];
    for (let i = 0; i < Math.min(max, 250); i += 1) {
      if (a[i] === b[i]) rows.push({ type: 'same', line: i + 1, text: a[i] ?? '' });
      else {
        if (a[i] !== undefined) rows.push({ type: 'rem', line: i + 1, text: a[i] });
        if (b[i] !== undefined) rows.push({ type: 'add', line: i + 1, text: b[i] });
      }
    }
    return rows;
  }

  // ---------- Initialization & Tabs ----------
  async function initStudioTools() {
    if (state.initialized) return;
    state.initialized = true;

    const tabs = $$('[data-studio-tab]');
    tabs.forEach((btn, index) => {
      btn.id = 'studio-tab-' + btn.dataset.studioTab;
      const panel = 'studio-panel-' + btn.dataset.studioTab;
      btn.setAttribute('aria-controls', panel);
      document.getElementById(panel).setAttribute('aria-labelledby', btn.id);
      btn.tabIndex = btn.dataset.studioTab === state.activeTab ? 0 : -1;
      btn.addEventListener('keydown', event => {
        const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
        if (!Number.isInteger(next)) return;
        event.preventDefault();
        const target = tabs[(next + tabs.length) % tabs.length];
        target.focus();
        switchStudioTab(target.dataset.studioTab);
      });
      btn.addEventListener('click', () => switchStudioTab(btn.dataset.studioTab));
    });

    const select = $('#studio-project-select');
    if (select) {
      select.addEventListener('change', async () => {
        const unsaved = [state.script.dirty && 'script', state.subs.dirty && 'subtitle', state.thumb.dirty && 'thumbnail'].filter(Boolean);
        if (unsaved.length && !confirm(`You have unsaved ${unsaved.join(' and ')} changes. Switch project anyway?`)) {
          select.value = state.projectId;
          return;
        }
        state.projectId = select.value || DEFAULT_PROJECT_ID;
        // Clear previous project ownership immediately so stale state can never be saved into the new project.
        resetThumbCanvasState(state.projectId);
        state.subs.loadedProjectId = null;
        state.subs.loading = true;
        state.subs.loadFailed = false;
        state.subs.loadError = '';
        state.subs.revision = 0;
        state.subs.cues = [];
        state.subs.style = defaultSubsStyle();
        state.subs.dirty = false;
        setSaveStatus('Ready');
        renderActiveTab();
        await loadProjectData();
      });
    }

    window.addEventListener('beforeunload', event => {
      if (state.script.dirty || state.subs.dirty || state.thumb.dirty) {
        event.preventDefault();
        event.returnValue = '';
      }
    });

    // Wizard is initialized at startup, independently of this view.
  }

  async function loadProjectList() {
    try {
      const res = await api('/api/studio/projects');
      state.projects = Array.isArray(res.result) ? res.result : [];
    } catch {
      state.projects = [];
    }
    const select = $('#studio-project-select');
    if (!select) return;
    const opts = [{ id: DEFAULT_PROJECT_ID, title: 'Local Workspace (Standalone)' }, ...state.projects];
    if (!opts.some(p => p.id === state.projectId)) state.projectId = DEFAULT_PROJECT_ID;
    select.innerHTML = opts.map(p => `<option value="${escapeHTML(p.id)}" ${p.id === state.projectId ? 'selected' : ''}>${escapeHTML(p.title)}</option>`).join('');
  }

  async function loadProjectData() {
    await Promise.allSettled([
      state.script.dirty && isScriptLoaded() ? null : loadScriptData(),
      state.subs.dirty && isSubsLoaded() ? null : loadSubtitlesData(),
      loadAssetsData(),
      loadAudioChoices(),
      loadThumbnailsData(),
      loadExportsData(),
      loadCapabilitiesData()
    ]);
    renderActiveTab();
  }

  window.renderStudioTools = async function renderStudioTools() {
    await initStudioTools();
    await loadProjectList();
    await loadProjectData();
  };

  function switchStudioTab(tab) {
    state.activeTab = tab;
    $$('[data-studio-tab]').forEach(btn => {
      const active = btn.dataset.studioTab === tab;
      btn.classList.toggle('active', active);
      if (active && btn.parentElement.scrollWidth > btn.parentElement.clientWidth) {
        const rail = btn.parentElement;
        const target = btn.getBoundingClientRect(), bounds = rail.getBoundingClientRect();
        if (target.right > bounds.right || target.left < bounds.left) {
          rail.scrollLeft += target.left - bounds.left - (bounds.width - target.width) / 2;
        }
      }
      btn.tabIndex = active ? 0 : -1;
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    $$('.studio-tabpanel').forEach(p => p.classList.toggle('active', p.id === `studio-panel-${tab}`));
    renderActiveTab();
  }

  function renderActiveTab() {
    if (state.activeTab === 'script') renderScriptPanel();
    else if (state.activeTab === 'thumbnails') renderThumbPanel();
    else if (state.activeTab === 'assets') renderAssetsPanel();
    else if (state.activeTab === 'audio') renderAudioSubsPanel();
    else if (state.activeTab === 'exports') renderExportsPanel();
    else if (state.activeTab === 'free') renderFreeGuidePanel();
  }

  // ---------- 1. Script Studio ----------
  function applyScriptRevision(latest) {
    state.script.title = latest?.title || '';
    state.script.body = latest?.body || '';
    state.script.language = latest?.language || 'en';
    state.script.direction = latest?.direction || 'auto';
    state.script.paceWpm = latest?.paceWpm || 150;
    state.script.note = '';
    state.script.dirty = false;
    state.script.compareRev = null;
    state.script.undoStack = [state.script.body];
    state.script.redoStack = [];
  }

  function isScriptLoaded() {
    return state.script.loadedProjectId === state.projectId;
  }

  async function loadScriptData() {
    // Loading replaces the script, so an edit that still waits for its autosave is saved first.
    savePendingDraft();
    const requestedProjectId = state.projectId;
    state.script.loadFailed = false;
    if (!isScriptLoaded()) {
      // Nothing of the last project may stay in the editor while this one loads.
      state.script.loadedProjectId = null;
      state.script.revisions = [];
      state.script.baseRevision = 0;
      state.script.approvedRevision = null;
      state.script.recoveryDraft = null;
      applyScriptRevision(null);
      renderScriptPanel();
    }
    try {
      const res = await api(`/api/studio/projects/${encodeURIComponent(requestedProjectId)}/scripts`);
      if (state.projectId !== requestedProjectId) return;
      const data = res.result;
      if (!Array.isArray(data?.revisions) && !data?.legacySeed) throw new Error('Incomplete script history');
      if (isScriptLoaded() && state.script.dirty) return;
      state.script.revisions = data.revisions || [];
      state.script.baseRevision = data.latestRevision || 0;
      state.script.approvedRevision = data.approvedRevision || null;
      const latest = state.script.revisions[0] || data.legacySeed;
      applyScriptRevision(latest);
      state.script.loadedProjectId = requestedProjectId;
    } catch {
      if (state.projectId !== requestedProjectId) return;
      if (!isScriptLoaded()) {
        state.script.loadFailed = true;
        setSaveStatus('Script not loaded', 'failed');
        return;
      }
      state.script.revisions = [];
    }
    // Check local crash-recovery draft
    const localDraft = safeStorageGet(`yaa_script_draft_${state.projectId}`);
    if (localDraft && ['title', 'body', 'language', 'direction', 'paceWpm', 'note']
      .some(key => localDraft[key] !== undefined && localDraft[key] !== state.script[key])) {
      state.script.recoveryDraft = localDraft;
    } else {
      state.script.recoveryDraft = null;
    }
  }

  function scheduleScriptAutosave() {
    const { title, body, language, direction, paceWpm, baseRevision } = state.script;
    state.script.dirty = true;
    setSaveStatus('Unsaved changes', 'warning');
    clearTimeout(state.script.saveTimer);
    // Copied now, because another project can be open when the timer runs.
    state.script.pendingDraft = { projectId: state.projectId, baseRevision, payload: { title, body, language, direction, paceWpm, note: state.script.note } };
    state.script.saveTimer = setTimeout(savePendingDraft, 900);
  }

  async function savePendingDraft() {
    const draft = state.script.pendingDraft;
    if (!draft) return;
    clearTimeout(state.script.saveTimer);
    state.script.pendingDraft = null;
    const { projectId, baseRevision, payload } = draft;
    const report = (label, kind) => { if (state.projectId === projectId) setSaveStatus(label, kind); };
    const savedLocally = safeStorageSet(`yaa_script_draft_${projectId}`, { ...payload, baseRevision, updatedAt: new Date().toISOString() });
    report('Saving draft…', 'unverified');
    try {
      await api(`/api/studio/drafts/${encodeURIComponent(`script_${projectId}`)}`, {
        method: 'PUT',
        body: JSON.stringify({ productionId: projectId, baseRevision, payload })
      });
      // Only the browser copy is offered again after a reload.
      if (savedLocally) report(`Draft autosaved ${new Date().toLocaleTimeString()}`, 'passed');
      else report('Saved on the server, not in this browser', 'warning');
    } catch {
      if (savedLocally) report('Saved locally in browser', 'warning');
      else report('Not saved. Copy or download the script.', 'failed');
    }
  }

  // There is no editor here, so nothing can be written to a project whose script is unknown.
  function renderScriptNotLoaded(panel) {
    if (!state.script.loadFailed) {
      panel.innerHTML = '<p class="callout" role="status">Loading script…</p>';
      return;
    }
    panel.innerHTML = `
      <div class="callout" role="alert">
        <p>The script of this project could not be loaded. It has not been changed.</p>
        <button type="button" class="button secondary small" id="scr-load-retry">Try again</button>
      </div>`;
    $('#scr-load-retry').addEventListener('click', async () => {
      state.script.loadFailed = false;
      setSaveStatus('Ready');
      renderScriptPanel();
      await loadScriptData();
      renderScriptPanel();
      $('#scr-body, #scr-load-retry')?.focus();
    });
  }

  function renderScriptPanel() {
    const panel = $('#studio-panel-script');
    if (!panel) return;
    if (!isScriptLoaded()) {
      renderScriptNotLoaded(panel);
      return;
    }
    const words = countWords(state.script.body);
    const chars = [...state.script.body].length;
    const estSec = words > 0 ? (words / state.script.paceWpm) * 60 : 0;
    const approvedNote = state.script.approvedRevision
      ? `<span class="status approved">Approved rev ${state.script.approvedRevision} protected — edits save as new draft</span>`
      : '';

    const recoveryHTML = state.script.recoveryDraft
      ? `<div class="callout studio-recovery-banner">
          <span>Recovered unsaved draft from ${escapeHTML(new Date(state.script.recoveryDraft.updatedAt).toLocaleString())}.</span>
          <div class="inline-actions">
            <button type="button" class="button secondary small" id="scr-recover-yes">Restore draft</button>
            <button type="button" class="button ghost small" id="scr-recover-no">Discard</button>
          </div>
        </div>`
      : '';

    const compareTarget = state.script.compareRev !== null
      ? state.script.revisions.find(r => r.revision === Number(state.script.compareRev))
      : null;

    const diffHTML = compareTarget
      ? `<div class="panel studio-diff-panel">
          <div class="panel-heading"><h3>Compare rev ${compareTarget.revision} → Current editor</h3><button type="button" class="button ghost small" id="scr-close-diff">Close</button></div>
          <div class="studio-diff-lines">${diffLinesSimple(compareTarget.body, state.script.body).map(r => `<div class="diff-line diff-${r.type}"><span>${r.line}</span><code>${escapeHTML(r.text)}</code></div>`).join('')}</div>
        </div>`
      : '';

    panel.innerHTML = `
      ${recoveryHTML}
      <div class="studio-grid-script">
        <div class="panel studio-script-main">
          <div class="studio-toolbar">
            <input id="scr-title" dir="auto" type="text" maxlength="300" placeholder="Script working title…" value="${escapeHTML(state.script.title)}" aria-label="Script title">
            <select id="scr-lang" aria-label="Script language">
              ${[['en', 'English'], ['ur', 'Urdu (اردو)'], ['ar', 'Arabic (العربية)'], ['ja', 'Japanese (日本語)'], ['es', 'Spanish'], ['fr', 'French'], ['other', 'Other']].map(([v, l]) => `<option value="${v}" ${state.script.language === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
            <select id="scr-dir" aria-label="Text direction">
              <option value="auto" ${state.script.direction === 'auto' ? 'selected' : ''}>Auto dir</option>
              <option value="ltr" ${state.script.direction === 'ltr' ? 'selected' : ''}>LTR</option>
              <option value="rtl" ${state.script.direction === 'rtl' ? 'selected' : ''}>RTL</option>
            </select>
            <select id="scr-pace" aria-label="Reading pace">
              ${[110, 130, 150, 170, 190].map(w => `<option value="${w}" ${state.script.paceWpm === w ? 'selected' : ''}>${w} WPM</option>`).join('')}
            </select>
            <button type="button" class="button ghost small" id="scr-fullscreen-btn" title="Fullscreen editor">Fullscreen</button>
          </div>
          <div class="studio-toolbar compact">
            <button type="button" class="button ghost small" id="scr-undo">Undo</button>
            <button type="button" class="button ghost small" id="scr-redo">Redo</button>
            <button type="button" class="button ghost small" id="scr-insert-scene">+ Scene break</button>
            <button type="button" class="button ghost small" id="scr-copy">Copy</button>
            <label class="button ghost small studio-file-btn">Import TXT<input type="file" id="scr-import-file" accept=".txt,.md,text/plain" hidden></label>
            <button type="button" class="button ghost small" id="scr-download">Download TXT</button>
            <span class="studio-spacer"></span>
            <button type="button" class="button secondary small" id="scr-find-toggle" aria-controls="scr-find-tools" aria-expanded="false">Find &amp; replace</button>
            <div class="studio-search-replace" id="scr-find-tools">
              <input id="scr-find" type="search" placeholder="Find…" aria-label="Find text">
              <input id="scr-replace" type="text" placeholder="Replace…" aria-label="Replace text">
              <button type="button" class="button secondary small" id="scr-replace-btn">Replace all</button>
            </div>
          </div>
          <textarea id="scr-body" aria-label="Script body" class="studio-script-textarea" dir="${escapeHTML(state.script.direction)}" placeholder="Write or paste your script here… Supports English, Urdu (اردو), Arabic (العربية), Japanese (日本語), and full Unicode formatting.">${escapeHTML(state.script.body)}</textarea>
          <div class="studio-metrics-bar">
            <span><strong id="scr-words">${words.toLocaleString()}</strong> words</span>
            <span><strong id="scr-chars">${chars.toLocaleString()}</strong> chars</span>
            <span>Est. narration: <strong id="scr-est">${fmtDur(estSec)}</strong> <small>(estimated @ <span id="scr-pace-label">${state.script.paceWpm}</span> WPM — not recorded audio)</small></span>
            ${approvedNote}
            <span class="studio-spacer"></span>
            <input id="scr-note" dir="auto" value="${escapeHTML(state.script.note || '')}" type="text" maxlength="200" placeholder="Revision note (optional)" aria-label="Revision note">
            <button type="button" class="button primary small" id="scr-save-rev">Save revision</button>
          </div>
          ${diffHTML}
        </div>
        <aside class="studio-script-side">
          <div class="panel">
            <h3>Paragraphs</h3>
            <div class="studio-para-list"></div>
          </div>
          <div class="panel">
            <h3>Version history (${state.script.revisions.length})</h3>
            <div class="studio-rev-list">
              ${state.script.revisions.length ? state.script.revisions.map(r => `
                <article class="studio-rev-item">
                  <div class="studio-rev-head"><strong>Rev ${r.revision}</strong> ${r.isApproved ? '<span class="status approved">Approved</span>' : '<span class="status unverified">Draft</span>'}</div>
                  <small>${escapeHTML(new Date(r.createdAt).toLocaleString())} · ${r.wordCount} words</small>
                  ${r.authorNote ? `<p class="muted-copy">${escapeHTML(r.authorNote)}</p>` : ''}
                  <div class="inline-actions">
                    <button type="button" class="button ghost small" data-scr-compare="${r.revision}">Compare</button>
                    <button type="button" class="button secondary small" data-scr-restore="${r.revision}">Restore</button>
                  </div>
                </article>`).join('') : '<p class="muted-copy">Save a revision to create reversible version history.</p>'}
            </div>
          </div>
        </aside>
      </div>`;

    const textarea = $('#scr-body');
    const paragraphList = panel.querySelector('.studio-para-list');
    const paragraphHeading = paragraphList.previousElementSibling;
    let paragraphPage = 0;
    const updateParagraphs = () => {
      const blocks = textarea.value.split(/(\n{2,})/);
      const paragraphs = [];
      let offset = 0;
      for (const block of blocks) {
        if (block.trim()) paragraphs.push({ text: block, offset });
        offset += block.length;
      }
      paragraphHeading.textContent = `Paragraphs (${paragraphs.length})`;
      paragraphList.replaceChildren();
      if (!paragraphs.length) {
        const empty = document.createElement('p');
        empty.className = 'muted-copy';
        empty.textContent = 'Paragraphs appear as you write.';
        paragraphList.append(empty);
      }
      const pageSize = 60;
      const pages = Math.ceil(paragraphs.length / pageSize);
      paragraphPage = Math.max(0, Math.min(paragraphPage, pages - 1));
      const first = paragraphPage * pageSize;
      if (pages > 1) {
        const nav = document.createElement('div');
        nav.className = 'studio-toolbar';
        for (const [text, delta] of [['Previous', -1], ['Next', 1]]) {
          const step = document.createElement('button');
          step.type = 'button';
          step.className = 'button secondary small';
          step.textContent = text;
          step.disabled = paragraphPage + delta < 0 || paragraphPage + delta >= pages;
          step.addEventListener('click', () => {
            paragraphPage += delta;
            updateParagraphs();
            paragraphList.scrollTop = 0;
            paragraphList.querySelector('.studio-para-item')?.focus();
          });
          nav.append(step);
        }
        paragraphHeading.textContent += ` · ${first + 1}–${Math.min(first + pageSize, paragraphs.length)}`;
        paragraphList.append(nav);
      }
      paragraphs.slice(first, first + pageSize).forEach(({ text, offset }, relative) => {
        const i = first + relative;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'studio-para-item';
        button.dir = 'auto';
        button.dataset.paraIdx = String(i);
        const index = document.createElement('span');
        index.textContent = String(i + 1);
        button.append(index, text.replace(/\s+/g, ' ').slice(0, 56));
        button.addEventListener('click', () => {
          textarea.focus();
          textarea.setSelectionRange(offset, offset);
        });
        paragraphList.append(button);
      });
    };
    updateParagraphs();
    const updateCounts = () => {
      updateParagraphs();
      const w = countWords(state.script.body);
      $('#scr-words').textContent = w.toLocaleString();
      $('#scr-chars').textContent = [...state.script.body].length.toLocaleString();
      $('#scr-pace-label').textContent = String(state.script.paceWpm);
      $('#scr-est').textContent = fmtDur((w / state.script.paceWpm) * 60);
    };
    textarea.addEventListener('input', () => {
      const val = textarea.value;
      if (state.script.undoStack[state.script.undoStack.length - 1] !== val) {
        state.script.undoStack.push(val);
        if (state.script.undoStack.length > 60) state.script.undoStack.shift();
        state.script.redoStack = [];
      }
      state.script.body = val;
      updateCounts();
      scheduleScriptAutosave();
    });
    $('#scr-note').addEventListener('input', e => { state.script.note = e.target.value; scheduleScriptAutosave(); });
    $('#scr-title').addEventListener('input', e => { state.script.title = e.target.value; scheduleScriptAutosave(); });
    $('#scr-lang').addEventListener('change', e => { state.script.language = e.target.value; scheduleScriptAutosave(); });
    $('#scr-dir').addEventListener('change', e => { state.script.direction = e.target.value; textarea.dir = e.target.value; scheduleScriptAutosave(); });
    $('#scr-pace').addEventListener('change', e => { state.script.paceWpm = Number(e.target.value); updateCounts(); scheduleScriptAutosave(); });
    $('#scr-undo').addEventListener('click', () => {
      if (state.script.undoStack.length <= 1) return;
      state.script.redoStack.push(state.script.undoStack.pop());
      state.script.body = state.script.undoStack[state.script.undoStack.length - 1];
      textarea.value = state.script.body;
      updateCounts();
      scheduleScriptAutosave();
    });
    $('#scr-redo').addEventListener('click', () => {
      if (!state.script.redoStack.length) return;
      const next = state.script.redoStack.pop();
      state.script.undoStack.push(next);
      state.script.body = next;
      textarea.value = next;
      updateCounts();
      scheduleScriptAutosave();
    });
    $('#scr-insert-scene').addEventListener('click', () => {
      const pos = textarea.selectionStart ?? textarea.value.length;
      const paragraphs = textarea.value.split(/\n{2,}/).filter(p => p.trim());
      let number = paragraphs.length + 1;
      for (const match of textarea.value.matchAll(/\[SCENE\s+(\d+)\]/gi)) {
        if (Number.isSafeInteger(Number(match[1]))) number = Math.max(number, Number(match[1]) + 1);
      }
      const marker = `\n\n[SCENE ${number}]\n`;
      textarea.value = textarea.value.slice(0, pos) + marker + textarea.value.slice(pos);
      textarea.focus();
      textarea.setSelectionRange(pos + marker.length, pos + marker.length);
      textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
    });
    $('#scr-copy').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(state.script.body); showToast('Script copied to clipboard.'); }
      catch {
        textarea.focus();
        textarea.select();
        showToast('Script selected. Press Ctrl+C or Command+C to copy.', 'warning');
      }
    });
    $('#scr-download').addEventListener('click', () => {
      downloadText(`${state.projectId}_script.txt`, state.script.body);
      showToast('Script TXT downloaded.');
    });
    $('#scr-import-file').addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = '';
      if (file.size > 2 * 1024 * 1024) return showToast('TXT file exceeds 2 MB limit.', 'error');
      let text;
      try {
        text = new window.TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        showToast('Choose a valid UTF-8 text file.', 'error');
        return;
      }
      if (!textarea.isConnected) return;
      if (!text.trim() || text.length > 500000) return showToast('Choose a nonempty script up to 500,000 characters. Draft kept.', 'error');
      textarea.value = text.normalize('NFC');
      textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
      showToast(`Imported ${file.name}.`);
    });
    $('#scr-replace-btn').addEventListener('click', () => {
      const find = $('#scr-find').value;
      const repl = $('#scr-replace').value;
      if (!find) return;
      const parts = state.script.body.split(find);
      if (parts.length <= 1) return showToast('Text not found.', 'warning');
      const next = parts.join(repl);
      if (next === state.script.body) return;
      textarea.value = next;
      textarea.dispatchEvent(new window.Event('input', { bubbles: true }));
      showToast(`Replaced ${parts.length - 1} occurrence(s).`);
    });
    const fullscreen = $('#scr-fullscreen-btn');
    const findToggle = panel.querySelector('#scr-find-toggle');
    findToggle.addEventListener('click', () => {
      const open = findToggle.getAttribute('aria-expanded') !== 'true';
      findToggle.setAttribute('aria-expanded', String(open));
      if (open) panel.querySelector('#scr-find').focus();
    });
    panel.querySelector('#scr-find-tools').addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !findToggle.getClientRects().length) return;
      event.preventDefault();
      event.stopPropagation();
      findToggle.setAttribute('aria-expanded','false');
      findToggle.focus();
    });
    const main = panel.querySelector('.studio-script-main');
    const setFullscreen = expanded => {
      main.classList.toggle('is-fullscreen', expanded);
      fullscreen.textContent = expanded ? 'Exit fullscreen' : 'Fullscreen';
      fullscreen.setAttribute('aria-pressed', String(expanded));
    };
    fullscreen.setAttribute('aria-pressed', 'false');
    fullscreen.addEventListener('click', () => setFullscreen(!main.classList.contains('is-fullscreen')));
    panel.onkeydown = event => {
      if (event.key !== 'Escape' || event.defaultPrevented || !main.classList.contains('is-fullscreen')) return;
      if (document.querySelector('dialog[open], .cmdk-backdrop:not(.hidden)')) return;
      event.preventDefault();
      setFullscreen(false);
      fullscreen.focus();
    };
    $('#scr-save-rev').addEventListener('click', async () => {
      const included = state.script.pendingDraft;
      try {
        const projectId = state.projectId;
        const { title, body, language, direction, paceWpm } = state.script;
        const submitted = { title, body, language, direction, paceWpm };
        const note = $('#scr-note').value;
        setSaveStatus('Saving revision…', 'unverified');
        const res = await api(`/api/studio/projects/${encodeURIComponent(state.projectId)}/scripts`, {
          method: 'POST',
          body: JSON.stringify({
            ...submitted,
            baseRevision: state.script.baseRevision,
            authorNote: note,
            isDraft: true
          })
        });
        if (projectId !== state.script.loadedProjectId) return;
        const saved = res.result;
        state.script.revisions.unshift(saved);
        state.script.baseRevision = saved.revision;
        if (Object.keys(submitted).some(key => state.script[key] !== submitted[key]) || $('#scr-note').value !== note) {
          scheduleScriptAutosave();
          showToast(`Saved script revision ${saved.revision}. Newer edits remain unsaved.`);
          return;
        }
        clearTimeout(state.script.saveTimer);
        safeStorageRemove(`yaa_script_draft_${state.projectId}`);
        // The revision already has this edit. A newer one is still saved as a draft.
        if (state.script.pendingDraft === included) state.script.pendingDraft = null;
        state.script.recoveryDraft = null;
        applyScriptRevision(saved);
        setSaveStatus(`Saved rev ${res.result?.revision ?? state.script.baseRevision}`, 'passed');
        showToast(`Saved script revision ${res.result?.revision}.`);
        renderScriptPanel();
      } catch (err) {
        setSaveStatus('Save conflict / error', 'failed');
        showToast(err.message, 'error');
      }
    });
    panel.querySelectorAll('[data-scr-compare]').forEach(btn => {
      btn.addEventListener('click', () => { state.script.compareRev = Number(btn.dataset.scrCompare); renderScriptPanel(); });
    });
    panel.querySelectorAll('[data-scr-restore]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const rev = Number(btn.dataset.scrRestore);
        if (!confirm(`Restore revision ${rev} as a new draft revision?`)) return;
        try {
          await api(`/api/studio/projects/${encodeURIComponent(state.projectId)}/scripts/restore`, {
            method: 'POST',
            body: JSON.stringify({ revision: rev })
          });
          await loadScriptData();
          showToast(`Restored revision ${rev} as new draft.`);
          renderScriptPanel();
        } catch (err) { showToast(err.message, 'error'); }
      });
    });
    $('#scr-close-diff')?.addEventListener('click', () => { state.script.compareRev = null; renderScriptPanel(); });
    $('#scr-recover-yes')?.addEventListener('click', () => {
      const d = state.script.recoveryDraft;
      if (!d) return;
      state.script.note = typeof d.note === 'string' ? d.note : '';
      state.script.title = d.title || '';
      state.script.body = d.body || '';
      state.script.language = ['en', 'ur', 'ar', 'ja', 'es', 'fr', 'other'].includes(d.language) ? d.language : 'en';
      state.script.direction = ['auto', 'ltr', 'rtl'].includes(d.direction) ? d.direction : 'auto';
      state.script.paceWpm = [110, 130, 150, 170, 190].includes(d.paceWpm) ? d.paceWpm : 150;
      state.script.undoStack = [state.script.body];
      state.script.redoStack = [];
      state.script.recoveryDraft = null;
      state.script.dirty = true;
      renderScriptPanel();
      showToast('Recovered unsaved draft.');
    });
    $('#scr-recover-no')?.addEventListener('click', () => {
      safeStorageRemove(`yaa_script_draft_${state.projectId}`);
      state.script.recoveryDraft = null;
      renderScriptPanel();
    });
  }

  // ---------- 2. Thumbnail Studio (Native Canvas) ----------
  function thumbOwnerKey(projectId = state.projectId) {
    return projectId === DEFAULT_PROJECT_ID ? null : projectId;
  }

  function isThumbOwnedBy(item, projectId = state.projectId) {
    return (item?.productionId || null) === thumbOwnerKey(projectId);
  }

  function thumbImageKey(layer) {
    if (layer?.assetId) return `asset:${layer.assetId}`;
    return String(layer?.src || '');
  }

  function thumbImageSrc(layer) {
    if (layer?.assetId) return `/api/studio/assets/${encodeURIComponent(layer.assetId)}/file`;
    return String(layer?.src || '');
  }

  function markThumbDirty() {
    state.thumb.editSeq += 1;
    state.thumb.dirty = true;
  }

  function thumbSnapshot() {
    return JSON.stringify({
      bgColor: state.thumb.bgColor,
      layers: state.thumb.layers,
      selectedId: state.thumb.selectedId,
      explicitBlank: state.thumb.explicitBlank
    });
  }

  function syncThumbHistoryButtons() {
    const undoBtn = $('#thm-undo');
    const redoBtn = $('#thm-redo');
    if (undoBtn) undoBtn.disabled = state.thumb.undoStack.length <= 1;
    if (redoBtn) redoBtn.disabled = state.thumb.redoStack.length === 0;
  }

  function pushThumbUndo() {
    state.thumb.undoStack.push(thumbSnapshot());
    if (state.thumb.undoStack.length > 40) state.thumb.undoStack.shift();
    state.thumb.redoStack = [];
    syncThumbHistoryButtons();
  }

  function resetThumbCanvasState(projectId = state.projectId) {
    state.thumb.id = null;
    state.thumb.ownerProjectId = projectId;
    state.thumb.loadedProjectId = null;
    state.thumb.loadFailed = false;
    state.thumb.revision = 0;
    state.thumb.dirty = false;
    state.thumb.editSeq += 1;
    state.thumb.explicitBlank = false;
    state.thumb.conflict = null;
    state.thumb.missingAssetIds = [];
    state.thumb.title = 'Episode Thumbnail';
    state.thumb.preset = 'youtube_16_9';
    state.thumb.width = PRESETS.youtube_16_9.width;
    state.thumb.height = PRESETS.youtube_16_9.height;
    state.thumb.bgColor = '#13141A';
    state.thumb.selectedId = null;
    state.thumb.layers = [];
    state.thumb.undoStack = [];
    state.thumb.redoStack = [];
    state.thumb.dragging = null;
  }

  function applyStarterThumbArt() {
    state.thumb.id = null;
    state.thumb.ownerProjectId = state.projectId;
    state.thumb.revision = 0;
    state.thumb.explicitBlank = false;
    state.thumb.dirty = false;
    state.thumb.conflict = null;
    state.thumb.missingAssetIds = [];
    state.thumb.layers = [
      { id: 'lyr_shape_1', type: 'rect', x: 70, y: 120, w: 540, h: 480, color: '#6E56CF', opacity: 0.22, rotation: 0 },
      { id: 'lyr_text_1', type: 'text', x: 110, y: 260, text: 'MAIN HOOK TITLE', fontSize: 82, fontWeight: '700', color: '#FAFAFA', outlineColor: '#0A0B0E', outlineWidth: 6, shadow: true, align: 'left', rotation: 0 }
    ];
    state.thumb.selectedId = 'lyr_text_1';
    state.thumb.undoStack = [thumbSnapshot()];
    state.thumb.redoStack = [];
  }

  function updateThumbMissingWarning() {
    const el = $('#thm-missing-warning');
    if (!el) return;
    if (!state.thumb.missingAssetIds.length) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.classList.remove('hidden');
    el.textContent = `Missing thumbnail image asset(s): ${state.thumb.missingAssetIds.join(', ')}. Re-upload or replace before final export.`;
  }

  function ensureThumbImageLoaded(layer) {
    if (!layer || layer.type !== 'image') return Promise.resolve(null);
    const key = thumbImageKey(layer);
    const src = thumbImageSrc(layer);
    const missingLabel = layer.assetName || layer.assetId || layer.id;
    if (!src) {
      if (!state.thumb.missingAssetIds.includes(missingLabel)) state.thumb.missingAssetIds.push(missingLabel);
      updateThumbMissingWarning();
      return Promise.resolve(null);
    }
    const cached = state.thumb.imagesCache.get(key);
    if (cached && cached.complete && cached.naturalWidth > 0) {
      state.thumb.missingAssetIds = state.thumb.missingAssetIds.filter(x => x !== missingLabel);
      return Promise.resolve(cached);
    }
    if (state.thumb.loadingImages.has(key)) return state.thumb.loadingImages.get(key);
    const promise = new Promise(resolve => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        state.thumb.loadingImages.delete(key);
        if (img.naturalWidth > 0) {
          state.thumb.imagesCache.set(key, img);
          state.thumb.missingAssetIds = state.thumb.missingAssetIds.filter(x => x !== missingLabel);
          refreshThumbPreviews();
          updateThumbMissingWarning();
          resolve(img);
        } else {
          state.thumb.imagesCache.delete(key);
          if (!state.thumb.missingAssetIds.includes(missingLabel)) state.thumb.missingAssetIds.push(missingLabel);
          updateThumbMissingWarning();
          resolve(null);
        }
      };
      img.onerror = () => {
        state.thumb.loadingImages.delete(key);
        state.thumb.imagesCache.delete(key);
        if (!state.thumb.missingAssetIds.includes(missingLabel)) state.thumb.missingAssetIds.push(missingLabel);
        refreshThumbPreviews();
        updateThumbMissingWarning();
        resolve(null);
      };
      img.src = src;
    });
    state.thumb.loadingImages.set(key, promise);
    return promise;
  }

  function applyLoadedThumb(found) {
    state.thumb.id = found.id;
    state.thumb.ownerProjectId = found.productionId || DEFAULT_PROJECT_ID;
    state.thumb.revision = found.revision || 1;
    state.thumb.title = found.title || 'Episode Thumbnail';
    state.thumb.preset = PRESETS[found.preset] ? found.preset : 'youtube_16_9';
    state.thumb.width = found.width || PRESETS[state.thumb.preset].width;
    state.thumb.height = found.height || PRESETS[state.thumb.preset].height;
    state.thumb.bgColor = found.state?.bgColor || '#13141A';
    const rawLayers = Array.isArray(found.state?.layers) ? window.structuredClone(found.state.layers) : [];
    state.thumb.layers = rawLayers;
    state.thumb.explicitBlank = Boolean(found.state?.blank || rawLayers.length === 0);
    state.thumb.selectedId = rawLayers[0]?.id || null;
    state.thumb.dragging = null;
    state.thumb.dirty = false;
    state.thumb.conflict = null;
    state.thumb.missingAssetIds = [];
    state.thumb.undoStack = [thumbSnapshot()];
    state.thumb.redoStack = [];
    rawLayers.filter(l => l.type === 'image').forEach(l => { void ensureThumbImageLoaded(l); });
  }

  async function thumbnailChoices(projectId) {
    const recent = await api('/api/studio/thumbnails');
    if (!Array.isArray(recent.result)) throw new Error('Missing thumbnail list');
    if (recent.result.length < 100) return recent;
    const owned = await api(`/api/studio/thumbnails?productionId=${encodeURIComponent(projectId)}`);
    if (!Array.isArray(owned.result)) throw new Error('Missing project thumbnails');
    return { result: [...new Map([...recent.result, ...owned.result].map(item => [item.id, item])).values()] };
  }

  async function loadThumbnailsData() {
    const reqSeq = ++state.thumb.loadSeq;
    const reqProjectId = state.projectId;
    state.thumb.loadFailed = false;
    try {
      const res = await thumbnailChoices(reqProjectId);
      if (reqSeq !== state.thumb.loadSeq || state.projectId !== reqProjectId) return;
      const list = Array.isArray(res.result) ? res.result : [];
      state.thumb.savedList = list;
      state.thumb.loadedProjectId = reqProjectId;
      const owned = list.filter(t => isThumbOwnedBy(t, reqProjectId));
      if (state.thumb.id && state.thumb.ownerProjectId !== reqProjectId) {
        resetThumbCanvasState(reqProjectId);
      }
      if (!state.thumb.id && !state.thumb.dirty && !state.thumb.explicitBlank && state.thumb.layers.length === 0) {
        if (owned.length > 0) applyLoadedThumb(owned[0]);
        else applyStarterThumbArt();
      } else if (state.thumb.id && !state.thumb.dirty) {
        const match = owned.find(t => t.id === state.thumb.id);
        if (match && match.revision !== state.thumb.revision) applyLoadedThumb(match);
      }
    } catch {
      if (reqSeq !== state.thumb.loadSeq || state.projectId !== reqProjectId) return;
      state.thumb.loadFailed = true;
      state.thumb.savedList = [];
      if (!state.thumb.id && !state.thumb.dirty && !state.thumb.explicitBlank && state.thumb.layers.length === 0) {
        applyStarterThumbArt();
      }
    }
    if (state.activeTab === 'thumbnails') renderThumbPanel();
  }

  function serializeThumbLayers() {
    return state.thumb.layers.map(l => {
      if (l.type === 'image') {
        const clean = { ...l };
        if (clean.assetId) {
          clean.src = `/api/studio/assets/${encodeURIComponent(clean.assetId)}/file`;
        } else if (typeof clean.src === 'string' && /^\s*data:/i.test(clean.src)) {
          delete clean.src;
        }
        return clean;
      }
      return { ...l };
    });
  }

  function drawThumbCanvas(canvas, showGuides = false) {
    if (!canvas) return;
    canvas.width = state.thumb.width;
    canvas.height = state.thumb.height;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = state.thumb.bgColor || '#13141A';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const lyr of state.thumb.layers) {
      ctx.save();
      ctx.globalAlpha = lyr.opacity ?? 1;
      const cx = (lyr.x || 0) + (lyr.w || 0) / 2;
      const cy = (lyr.y || 0) + (lyr.h || 0) / 2;
      if (lyr.type === 'image') {
        const img = state.thumb.imagesCache.get(thumbImageKey(lyr));
        if (img && img.complete && img.naturalWidth > 0) {
          ctx.translate(cx, cy);
          ctx.rotate(((lyr.rotation || 0) * Math.PI) / 180);
          const zoom = lyr.zoom || 1;
          ctx.drawImage(img, -(lyr.w * zoom) / 2, -(lyr.h * zoom) / 2, lyr.w * zoom, lyr.h * zoom);
        } else if (showGuides) {
          ctx.translate(cx, cy);
          ctx.rotate(((lyr.rotation || 0) * Math.PI) / 180);
          const w = lyr.w || 240;
          const h = lyr.h || 160;
          ctx.strokeStyle = '#EF4444';
          ctx.lineWidth = 4;
          ctx.setLineDash([10, 8]);
          ctx.strokeRect(-w / 2, -h / 2, w, h);
          ctx.fillStyle = '#FCA5A5';
          ctx.font = '600 22px Inter, sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('Missing image asset', 0, 0);
        }
      } else if (lyr.type === 'rect') {
        ctx.translate(cx, cy);
        ctx.rotate(((lyr.rotation || 0) * Math.PI) / 180);
        ctx.fillStyle = lyr.color || '#6E56CF';
        ctx.fillRect(-lyr.w / 2, -lyr.h / 2, lyr.w, lyr.h);
      } else if (lyr.type === 'circle') {
        ctx.translate(cx, cy);
        ctx.fillStyle = lyr.color || '#6E56CF';
        ctx.beginPath();
        ctx.arc(0, 0, Math.min(lyr.w, lyr.h) / 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (lyr.type === 'text') {
        ctx.translate(lyr.x || 0, lyr.y || 0);
        ctx.rotate(((lyr.rotation || 0) * Math.PI) / 180);
        ctx.font = `${lyr.fontWeight || '700'} ${lyr.fontSize || 72}px Inter, system-ui, sans-serif`;
        ctx.textAlign = lyr.align || 'left';
        ctx.textBaseline = 'top';
        if (lyr.shadow) {
          ctx.shadowColor = 'rgba(0,0,0,0.65)';
          ctx.shadowBlur = 14;
          ctx.shadowOffsetY = 6;
        }
        const lines = String(lyr.text || '').split('\n');
        lines.forEach((line, idx) => {
          const ly = idx * ((lyr.fontSize || 72) * 1.15);
          if ((lyr.outlineWidth || 0) > 0) {
            ctx.strokeStyle = lyr.outlineColor || '#000000';
            ctx.lineWidth = lyr.outlineWidth;
            ctx.strokeText(line, 0, ly);
          }
          ctx.fillStyle = lyr.color || '#FFFFFF';
          ctx.fillText(line, 0, ly);
        });
      }
      ctx.restore();
    }
    if (showGuides && state.thumb.safeGuides) {
      ctx.save();
      ctx.strokeStyle = 'rgba(110, 86, 207, 0.7)';
      ctx.setLineDash([12, 10]);
      ctx.lineWidth = 3;
      const m = Math.round(canvas.width * 0.05);
      ctx.strokeRect(m, m, canvas.width - m * 2, canvas.height - m * 2);
      ctx.restore();
    }
  }

  function refreshThumbPreviews() {
    const main = $('#thumb-canvas');
    drawThumbCanvas(main, true);
    ['#thumb-prev-desktop', '#thumb-prev-mobile', '#thumb-prev-small'].forEach(sel => {
      const target = $(sel);
      if (!target || !main) return;
      target.width = main.width;
      target.height = main.height;
      drawThumbCanvas(target, false);
    });
  }

  function renderThumbPanel() {
    const panel = $('#studio-panel-thumbnails');
    if (!panel) return;
    const sel = state.thumb.layers.find(l => l.id === state.thumb.selectedId);
    const ownedList = state.thumb.savedList.filter(t => isThumbOwnedBy(t, state.projectId));
    const otherList = state.thumb.savedList.filter(t => !isThumbOwnedBy(t, state.projectId));
    const missingText = state.thumb.missingAssetIds.length
      ? `Missing thumbnail image asset(s): ${state.thumb.missingAssetIds.join(', ')}. Re-upload or replace before final export.`
      : '';
    const conflictHTML = state.thumb.conflict
      ? `<div id="thm-conflict-banner" class="callout" role="alert">
          <p>${escapeHTML(state.thumb.conflict.message)} Your local edits have been preserved.</p>
          <div class="inline-actions">
            <button type="button" class="button secondary small" id="thm-conflict-reload">Reload latest</button>
            <button type="button" class="button primary small" id="thm-conflict-copy">Save as copy</button>
          </div>
        </div>`
      : '';
    const ownerBadge = state.thumb.id
      ? `v${state.thumb.revision}${state.thumb.dirty ? ' · Unsaved edits' : ''}`
      : (state.thumb.dirty ? 'New · Unsaved edits' : 'New');
    panel.innerHTML = `
      ${conflictHTML}
      <div id="thm-missing-warning" class="callout${missingText ? '' : ' hidden'}" role="alert">${escapeHTML(missingText)}</div>
      <div class="studio-thumb-grid">
        <div class="panel">
          <div class="studio-toolbar">
            <input id="thm-title" type="text" value="${escapeHTML(state.thumb.title)}" placeholder="Thumbnail title" aria-label="Thumbnail title">
            <select id="thm-preset" aria-label="Canvas preset">
              ${Object.entries(PRESETS).map(([k, p]) => `<option value="${k}" ${state.thumb.preset === k ? 'selected' : ''}>${p.label}</option>`).join('')}
            </select>
            <label class="button secondary small studio-file-btn">Upload image<input id="thm-img-upload" type="file" accept="image/png,image/jpeg,image/webp" hidden></label>
            <button type="button" class="button ghost small" id="thm-add-text">+ Text</button>
            <button type="button" class="button ghost small" id="thm-add-rect">+ Rect</button>
            <button type="button" class="button ghost small" id="thm-add-circle">+ Circle</button>
          </div>
          <div class="studio-toolbar compact">
            <label class="inline-check">BG <input id="thm-bg" type="color" value="${escapeHTML(state.thumb.bgColor)}"></label>
            <label class="inline-check"><input id="thm-guides" type="checkbox" ${state.thumb.safeGuides ? 'checked' : ''}> Safe guides</label>
            <button type="button" class="button ghost small" id="thm-undo" ${state.thumb.undoStack.length <= 1 ? 'disabled' : ''}>Undo</button>
            <button type="button" class="button ghost small" id="thm-redo" ${state.thumb.redoStack.length === 0 ? 'disabled' : ''}>Redo</button>
            <button type="button" class="button ghost small" id="thm-reset">Reset</button>
            <span class="status ${state.thumb.dirty ? 'warning' : 'approved'}" id="thm-rev-status">${escapeHTML(ownerBadge)}</span>
            <span class="studio-spacer"></span>
            <button type="button" class="button secondary small" id="thm-save-project">Save project</button>
            <button type="button" class="button primary small" id="thm-export-png">Export PNG</button>
            <button type="button" class="button secondary small" id="thm-export-jpg">Export JPEG</button>
          </div>
          <div class="studio-canvas-wrap">
            <canvas id="thumb-canvas" aria-label="Thumbnail editor canvas"></canvas>
          </div>
          <p class="muted-copy">Drag directly on canvas to reposition the selected layer. Editable projects are stored separately from exported PNG/JPEG files. No synthetic CTR predictions are shown.</p>
          <div class="studio-thumb-previews">
            <div><small>Desktop YouTube preview</small><canvas id="thumb-prev-desktop"></canvas></div>
            <div><small>Mobile YouTube preview</small><canvas id="thumb-prev-mobile"></canvas></div>
            <div><small>Small readability check</small><canvas id="thumb-prev-small" class="is-small"></canvas></div>
          </div>
        </div>
        <aside class="studio-thumb-side">
          <div class="panel">
            <h3>Layers (${state.thumb.layers.length})</h3>
            <div class="studio-layer-list">
              ${state.thumb.layers.slice().reverse().map(l => `
                <button type="button" class="studio-layer-item ${l.id === state.thumb.selectedId ? 'active' : ''}" data-layer-select="${escapeHTML(l.id)}">
                  <span>${escapeHTML(l.type.toUpperCase())}</span> ${escapeHTML(l.type === 'text' ? (l.text || 'Text').slice(0, 20) : (l.assetName || (l.type === 'rect' ? 'Rectangle' : l.type === 'circle' ? 'Circle' : l.type === 'image' ? 'Image layer' : l.id)))}
                </button>`).join('')}
            </div>
            ${sel ? `
            <div class="studio-layer-props">
              <div class="studio-layer-actions">
                <button type="button" class="button ghost small" id="lyr-up" ${state.thumb.layers.indexOf(sel) === state.thumb.layers.length - 1 ? 'disabled' : ''}>↑ Up</button>
                <button type="button" class="button ghost small" id="lyr-down" ${state.thumb.layers.indexOf(sel) === 0 ? 'disabled' : ''}>↓ Down</button>
                <button type="button" class="button ghost small" id="lyr-dup">Duplicate</button>
                <button type="button" class="button ghost small danger-text" id="lyr-del">Delete</button>
              </div>
              ${sel.type === 'text' ? `
                <label><span>Text</span><textarea id="lyr-text" rows="2">${escapeHTML(sel.text || '')}</textarea></label>
                <div class="form-grid two">
                  <label><span>Size</span><input id="lyr-size" type="number" min="14" max="260" value="${sel.fontSize || 72}"></label>
                  <label><span>Weight</span><select id="lyr-weight"><option value="500" ${sel.fontWeight === '500' ? 'selected' : ''}>Medium</option><option value="700" ${sel.fontWeight === '700' ? 'selected' : ''}>Bold</option><option value="800" ${sel.fontWeight === '800' ? 'selected' : ''}>Extra Bold</option></select></label>
                  <label><span>Color</span><input id="lyr-color" type="color" value="${escapeHTML(sel.color || '#FFFFFF')}"></label>
                  <label><span>Outline</span><input id="lyr-outline" type="number" min="0" max="24" value="${sel.outlineWidth || 0}"></label>
                </div>
                <label class="inline-check"><input id="lyr-shadow" type="checkbox" ${sel.shadow ? 'checked' : ''}> Text shadow</label>
              ` : `
                <div class="form-grid two">
                  <label><span>Color</span><input id="lyr-color" type="color" value="${escapeHTML(sel.color || '#6E56CF')}"></label>
                  <label><span>Opacity</span><input id="lyr-opacity" type="range" min="0.1" max="1" step="0.05" value="${sel.opacity ?? 1}"></label>
                  <label><span>Width</span><input id="lyr-w" type="number" min="20" max="2400" value="${Math.round(sel.w || 200)}"></label>
                  <label><span>Height</span><input id="lyr-h" type="number" min="20" max="2400" value="${Math.round(sel.h || 200)}"></label>
                </div>
              `}
              <div class="form-grid two">
                <label><span>Rotate°</span><input id="lyr-rot" type="number" min="-180" max="180" value="${sel.rotation || 0}"></label>
                ${sel.type === 'image' ? `<label><span>Zoom</span><input id="lyr-zoom" type="range" min="0.4" max="3" step="0.05" value="${sel.zoom || 1}"></label>` : ''}
              </div>
            </div>` : ''}
          </div>
          <div class="panel">
            <h3>Saved versions (${ownedList.length})</h3>
            <div class="studio-rev-list">
              ${ownedList.length ? ownedList.map(t => `<button type="button" class="studio-para-item ${t.id === state.thumb.id ? 'active' : ''}" data-thm-load="${escapeHTML(t.id)}"><span>v${t.revision}</span>${escapeHTML(t.title)} (${escapeHTML(t.preset)})</button>`).join('') : '<p class="muted-copy">No saved thumbnail projects for this project yet.</p>'}
            </div>
            ${otherList.length ? `
              <h4>Other projects (${otherList.length})</h4>
              <p class="muted-copy">Copy a thumbnail into this project to reuse it without modifying the original.</p>
              <div class="studio-rev-list">
                ${otherList.map(t => `<div class="studio-rev-item"><strong>${escapeHTML(t.title)}</strong> <small>v${t.revision} · ${escapeHTML(t.productionId || 'Standalone')}</small><button type="button" class="button ghost small" data-thm-copy="${escapeHTML(t.id)}">Copy to this project</button></div>`).join('')}
              </div>` : ''}
          </div>
        </aside>
      </div>`;

    const canvas = $('#thumb-canvas');
    refreshThumbPreviews();
    state.thumb.layers.filter(l => l.type === 'image').forEach(l => {
      if (!state.thumb.imagesCache.has(thumbImageKey(l))) void ensureThumbImageLoaded(l);
    });

    const editLayers = change => {
      if (!state.thumb.undoStack.length) state.thumb.undoStack.push(thumbSnapshot());
      else state.thumb.undoStack.splice(-1, 1, thumbSnapshot());
      change();
      markThumbDirty();
      pushThumbUndo();
      renderThumbPanel();
    };

    const saveThumbnail = async ({ asCopy = false } = {}) => {
      const reqProjectId = state.projectId;
      const reqOwner = thumbOwnerKey(reqProjectId);
      const reqId = asCopy ? null : state.thumb.id;
      const reqBaseRev = asCopy ? 0 : state.thumb.revision;
      const saveEditSeq = state.thumb.editSeq;
      const layersPayload = serializeThumbLayers();
      const titlePayload = asCopy && !/\(copy\)$/i.test(state.thumb.title)
        ? `${state.thumb.title} (copy)`
        : state.thumb.title;
      try {
        const res = await api('/api/studio/thumbnails', {
          method: 'POST',
          body: JSON.stringify({
            id: reqId,
            baseRevision: reqBaseRev,
            productionId: reqOwner,
            title: titlePayload,
            preset: state.thumb.preset,
            state: {
              bgColor: state.thumb.bgColor,
              layers: layersPayload,
              blank: layersPayload.length === 0
            }
          })
        });
        if (state.projectId !== reqProjectId) return;
        const saved = res.result;
        state.thumb.id = saved.id;
        state.thumb.ownerProjectId = reqProjectId;
        state.thumb.revision = saved.revision;
        state.thumb.title = saved.title;
        state.thumb.conflict = null;
        state.thumb.explicitBlank = layersPayload.length === 0;
        if (state.thumb.editSeq === saveEditSeq) state.thumb.dirty = false;
        const idx = state.thumb.savedList.findIndex(t => t.id === saved.id);
        if (idx >= 0) state.thumb.savedList[idx] = saved;
        else state.thumb.savedList.unshift(saved);
        showToast(`Saved thumbnail project v${saved.revision}.`);
        renderThumbPanel();
        if (asCopy) {
          const refreshSeq = ++state.thumb.loadSeq;
          thumbnailChoices(reqProjectId).then(listRes => {
            if (refreshSeq !== state.thumb.loadSeq || state.projectId !== reqProjectId) return;
            state.thumb.savedList = Array.isArray(listRes.result) ? listRes.result : state.thumb.savedList;
            renderThumbPanel();
          }).catch(() => {});
        }
      } catch (err) {
        if (state.projectId !== reqProjectId) return;
        if (err.status === 409 || ['revision_conflict', 'ownership_mismatch', 'revision_required'].includes(err.data?.code)) {
          state.thumb.conflict = {
            message: err.message,
            currentRevision: err.data?.currentRevision ?? null,
            code: err.data?.code || 'revision_conflict'
          };
          showToast(err.message, 'error');
          renderThumbPanel();
          const refreshSeq = ++state.thumb.loadSeq;
          thumbnailChoices(reqProjectId).then(listRes => {
            if (refreshSeq !== state.thumb.loadSeq || state.projectId !== reqProjectId) return;
            state.thumb.savedList = Array.isArray(listRes.result) ? listRes.result : state.thumb.savedList;
            renderThumbPanel();
          }).catch(() => {});
          return;
        }
        showToast(err.message, 'error');
      }
    };

    $('#thm-conflict-reload')?.addEventListener('click', async () => {
      if (state.thumb.dirty && !confirm('Discard your local thumbnail edits and reload the latest saved version?')) return;
      const targetId = state.thumb.id;
      const reqSeq = ++state.thumb.loadSeq;
      const reqProjectId = state.projectId;
      try {
        const res = await thumbnailChoices(reqProjectId);
        if (reqSeq !== state.thumb.loadSeq || state.projectId !== reqProjectId) return;
        state.thumb.savedList = Array.isArray(res.result) ? res.result : [];
        const latest = state.thumb.savedList.find(t => t.id === targetId && isThumbOwnedBy(t, reqProjectId));
        if (latest) {
          applyLoadedThumb(latest);
          showToast(`Reloaded thumbnail v${latest.revision}.`);
        } else {
          state.thumb.conflict = null;
          showToast('Thumbnail was not found in this project. You can save as a copy.', 'warning');
        }
        renderThumbPanel();
      } catch (err) {
        showToast(err.message || 'Could not reload thumbnail.', 'error');
      }
    });
    $('#thm-conflict-copy')?.addEventListener('click', () => saveThumbnail({ asCopy: true }));

    // Pointer drag to reposition
    canvas.addEventListener('pointerdown', e => {
      if (!sel) return;
      const rect = canvas.getBoundingClientRect();
      const sx = canvas.width / rect.width;
      const sy = canvas.height / rect.height;
      state.thumb.dragging = {
        pointerId: e.pointerId,
        sx: (e.clientX - rect.left) * sx - (sel.x || 0),
        sy: (e.clientY - rect.top) * sy - (sel.y || 0),
        moved: false
      };
      canvas.setPointerCapture?.(e.pointerId);
    });
    canvas.addEventListener('pointermove', e => {
      if (state.thumb.dragging?.pointerId !== e.pointerId || !sel) return;
      const rect = canvas.getBoundingClientRect();
      const sx = canvas.width / rect.width;
      const sy = canvas.height / rect.height;
      sel.x = Math.round((e.clientX - rect.left) * sx - state.thumb.dragging.sx);
      sel.y = Math.round((e.clientY - rect.top) * sy - state.thumb.dragging.sy);
      state.thumb.dragging.moved = true;
      refreshThumbPreviews();
    });
    const endDrag = e => {
      if (state.thumb.dragging?.pointerId !== e.pointerId) return;
      const moved = state.thumb.dragging.moved;
      state.thumb.dragging = null;
      if (moved) markThumbDirty();
      pushThumbUndo();
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener('lostpointercapture', endDrag);

    $('#thm-title').addEventListener('input', e => { state.thumb.title = e.target.value; markThumbDirty(); });
    $('#thm-preset').addEventListener('change', e => {
      state.thumb.preset = e.target.value;
      const p = PRESETS[state.thumb.preset] || PRESETS.youtube_16_9;
      state.thumb.width = p.width;
      state.thumb.height = p.height;
      markThumbDirty();
      refreshThumbPreviews();
    });
    $('#thm-bg').addEventListener('input', e => {
      state.thumb.bgColor = e.target.value;
      markThumbDirty();
      refreshThumbPreviews();
    });
    $('#thm-bg').addEventListener('change', () => {
      pushThumbUndo();
    });
    $('#thm-guides').addEventListener('change', e => { state.thumb.safeGuides = e.target.checked; refreshThumbPreviews(); });
    $('#thm-add-text').addEventListener('click', () => editLayers(() => {
      const id = `lyr_t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      state.thumb.layers.push({ id, type: 'text', x: 100, y: 120, text: 'NEW TEXT', fontSize: 64, fontWeight: '800', color: '#FFFFFF', outlineColor: '#000000', outlineWidth: 5, shadow: true, align: 'left', rotation: 0 });
      state.thumb.selectedId = id;
      state.thumb.explicitBlank = false;
    }));
    $('#thm-add-rect').addEventListener('click', () => editLayers(() => {
      const id = `lyr_r_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      state.thumb.layers.push({ id, type: 'rect', x: 140, y: 140, w: 320, h: 180, color: '#6E56CF', opacity: 0.75, rotation: 0 });
      state.thumb.selectedId = id;
      state.thumb.explicitBlank = false;
    }));
    $('#thm-add-circle').addEventListener('click', () => editLayers(() => {
      const id = `lyr_c_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
      state.thumb.layers.push({ id, type: 'circle', x: 300, y: 160, w: 220, h: 220, color: '#F59E0B', opacity: 0.85, rotation: 0 });
      state.thumb.selectedId = id;
      state.thumb.explicitBlank = false;
    }));
    $('#thm-img-upload').addEventListener('change', async e => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const reqProjectId = state.projectId;
      try {
        const res = await apiRaw('/api/studio/assets/upload', 'POST', file, {
          'Content-Type': file.type || 'application/octet-stream',
          'x-asset-kind': 'image',
          'x-file-name': encodeURIComponent(file.name),
          'x-asset-name': encodeURIComponent(file.name),
          'x-production-id': reqProjectId
        });
        if (state.projectId !== reqProjectId) return;
        const uploaded = res.result;
        const layer = {
          id: `lyr_i_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`,
          type: 'image',
          assetId: uploaded.id,
          assetName: uploaded.name || file.name,
          src: uploaded.url,
          x: 0,
          y: 0,
          w: uploaded.width || 400,
          h: uploaded.height || 300,
          zoom: 1,
          opacity: 1,
          rotation: 0
        };
        const img = await ensureThumbImageLoaded(layer);
        if (state.projectId !== reqProjectId) return;
        if (!img) {
          showToast('Image uploaded, but failed to load preview pixels.', 'warning');
          return;
        }
        const scale = Math.min(state.thumb.width / img.naturalWidth, state.thumb.height / img.naturalHeight, 1);
        layer.w = Math.max(20, Math.round(img.naturalWidth * scale));
        layer.h = Math.max(20, Math.round(img.naturalHeight * scale));
        editLayers(() => {
          state.thumb.layers.push(layer);
          state.thumb.selectedId = layer.id;
          state.thumb.explicitBlank = false;
        });
        showToast(`Uploaded and added ${file.name}.`);
      } catch (err) {
        showToast(err.message || 'Image upload failed.', 'error');
      }
    });
    $('#thm-undo').addEventListener('click', () => {
      if (state.thumb.undoStack.length <= 1) return;
      state.thumb.redoStack.push(state.thumb.undoStack.pop());
      const snap = JSON.parse(state.thumb.undoStack[state.thumb.undoStack.length - 1]);
      state.thumb.bgColor = snap.bgColor;
      state.thumb.layers = snap.layers;
      state.thumb.selectedId = snap.selectedId ?? snap.layers[0]?.id ?? null;
      state.thumb.explicitBlank = Boolean(snap.explicitBlank ?? (snap.layers.length === 0));
      markThumbDirty();
      renderThumbPanel();
    });
    $('#thm-redo').addEventListener('click', () => {
      if (!state.thumb.redoStack.length) return;
      const raw = state.thumb.redoStack.pop();
      state.thumb.undoStack.push(raw);
      const snap = JSON.parse(raw);
      state.thumb.bgColor = snap.bgColor;
      state.thumb.layers = snap.layers;
      state.thumb.selectedId = snap.selectedId ?? snap.layers[0]?.id ?? null;
      state.thumb.explicitBlank = Boolean(snap.explicitBlank ?? (snap.layers.length === 0));
      markThumbDirty();
      renderThumbPanel();
    });
    $('#thm-reset').addEventListener('click', () => {
      if (!confirm('Reset canvas to blank background?')) return;
      editLayers(() => {
        state.thumb.layers = [];
        state.thumb.selectedId = null;
        state.thumb.explicitBlank = true;
      });
    });
    $('#thm-save-project').addEventListener('click', () => saveThumbnail());
    const doExport = async fmt => {
      const imageLayers = state.thumb.layers.filter(l => l.type === 'image');
      if (imageLayers.length) {
        const loaded = await Promise.all(imageLayers.map(l => ensureThumbImageLoaded(l)));
        if (loaded.some(img => !img || !img.complete || img.naturalWidth <= 0)) {
          showToast('Warning: one or more image assets are missing and could not be rendered into the export.', 'warning');
        }
      }
      drawThumbCanvas(canvas, false);
      const mime = fmt === 'jpeg' ? 'image/jpeg' : 'image/png';
      canvas.toBlob(async blob => {
        if (!blob) return showToast('Export failed.', 'error');
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${state.thumb.title.replace(/[^\w-]+/g, '_')}.${fmt === 'jpeg' ? 'jpg' : 'png'}`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        try {
          if (state.thumb.id && state.thumb.ownerProjectId === state.projectId) {
            await apiRaw(`/api/studio/thumbnails/${encodeURIComponent(state.thumb.id)}/export`, 'POST', blob, {
              'Content-Type': mime,
              'x-export-format': fmt,
              'x-production-id': state.projectId
            });
          }
          if (!state.thumb.missingAssetIds.length) {
            showToast(`Exported thumbnail ${fmt.toUpperCase()}.`);
          }
        } catch { showToast(`Downloaded ${fmt.toUpperCase()} locally.`); }
        drawThumbCanvas(canvas, true);
      }, mime, 0.92);
    };
    $('#thm-export-png').addEventListener('click', () => doExport('png'));
    $('#thm-export-jpg').addEventListener('click', () => doExport('jpeg'));

    panel.querySelectorAll('[data-layer-select]').forEach(btn => {
      btn.addEventListener('click', () => { state.thumb.selectedId = btn.dataset.layerSelect; renderThumbPanel(); });
    });
    panel.querySelectorAll('[data-thm-load]').forEach(btn => {
      btn.addEventListener('click', () => {
        const found = state.thumb.savedList.find(t => t.id === btn.dataset.thmLoad);
        if (!found) return;
        if (!isThumbOwnedBy(found, state.projectId)) {
          showToast('This thumbnail belongs to another project. Use Copy to this project to reuse it.', 'warning');
          return;
        }
        if (state.thumb.dirty && !confirm('Discard unsaved thumbnail changes and load this saved version?')) return;
        applyLoadedThumb(found);
        renderThumbPanel();
      });
    });
    panel.querySelectorAll('[data-thm-copy]').forEach(btn => {
      btn.addEventListener('click', () => {
        const found = state.thumb.savedList.find(t => t.id === btn.dataset.thmCopy);
        if (!found) return;
        if (state.thumb.dirty && !confirm('Discard unsaved thumbnail changes and copy this thumbnail into the current project?')) return;
        state.thumb.id = null;
        state.thumb.ownerProjectId = state.projectId;
        state.thumb.revision = 0;
        state.thumb.title = `${found.title || 'Thumbnail'} (copy)`;
        state.thumb.preset = PRESETS[found.preset] ? found.preset : 'youtube_16_9';
        state.thumb.width = found.width || PRESETS[state.thumb.preset].width;
        state.thumb.height = found.height || PRESETS[state.thumb.preset].height;
        state.thumb.bgColor = found.state?.bgColor || '#13141A';
        state.thumb.layers = Array.isArray(found.state?.layers) ? window.structuredClone(found.state.layers) : [];
        state.thumb.explicitBlank = Boolean(found.state?.blank || state.thumb.layers.length === 0);
        state.thumb.selectedId = state.thumb.layers[0]?.id || null;
        state.thumb.conflict = null;
        state.thumb.missingAssetIds = [];
        markThumbDirty();
        state.thumb.undoStack = [thumbSnapshot()];
        state.thumb.redoStack = [];
        state.thumb.layers.filter(l => l.type === 'image').forEach(l => { void ensureThumbImageLoaded(l); });
        showToast('Copied thumbnail into current project. Save project to keep it.');
        renderThumbPanel();
      });
    });
    if (sel) {
      const moveLayer = offset => {
        const layers = state.thumb.layers;
        const from = layers.indexOf(sel);
        const to = from + offset;
        if (from < 0 || to < 0 || to >= layers.length) return;
        editLayers(() => {
          [layers[from], layers[to]] = [layers[to], layers[from]];
        });
      };
      const onLayerPropInput = apply => {
        apply();
        markThumbDirty();
        refreshThumbPreviews();
      };
      const onLayerPropCommit = () => {
        pushThumbUndo();
      };
      $('#lyr-up')?.addEventListener('click', () => moveLayer(1));
      $('#lyr-down')?.addEventListener('click', () => moveLayer(-1));
      $('#lyr-dup')?.addEventListener('click', () => editLayers(() => {
        const copy = {
          ...window.structuredClone(sel),
          id: `lyr_dup_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          x: (sel.x || 0) + 30,
          y: (sel.y || 0) + 30
        };
        state.thumb.layers.push(copy);
        state.thumb.selectedId = copy.id;
        state.thumb.explicitBlank = false;
      }));
      $('#lyr-del')?.addEventListener('click', () => editLayers(() => {
        state.thumb.layers = state.thumb.layers.filter(l => l.id !== sel.id);
        state.thumb.selectedId = state.thumb.layers[0]?.id || null;
        state.thumb.explicitBlank = state.thumb.layers.length === 0;
      }));
      $('#lyr-text')?.addEventListener('input', e => onLayerPropInput(() => { sel.text = e.target.value; }));
      $('#lyr-text')?.addEventListener('change', onLayerPropCommit);
      $('#lyr-size')?.addEventListener('input', e => onLayerPropInput(() => { sel.fontSize = Number(e.target.value); }));
      $('#lyr-size')?.addEventListener('change', onLayerPropCommit);
      $('#lyr-weight')?.addEventListener('change', e => { onLayerPropInput(() => { sel.fontWeight = e.target.value; }); onLayerPropCommit(); });
      $('#lyr-color')?.addEventListener('input', e => onLayerPropInput(() => { sel.color = e.target.value; }));
      $('#lyr-color')?.addEventListener('change', onLayerPropCommit);
      $('#lyr-outline')?.addEventListener('input', e => onLayerPropInput(() => { sel.outlineWidth = Number(e.target.value); }));
      $('#lyr-outline')?.addEventListener('change', onLayerPropCommit);
      $('#lyr-shadow')?.addEventListener('change', e => { onLayerPropInput(() => { sel.shadow = e.target.checked; }); onLayerPropCommit(); });
      $('#lyr-opacity')?.addEventListener('input', e => onLayerPropInput(() => { sel.opacity = Number(e.target.value); }));
      $('#lyr-opacity')?.addEventListener('change', onLayerPropCommit);
      $('#lyr-w')?.addEventListener('input', e => onLayerPropInput(() => { sel.w = Number(e.target.value); }));
      $('#lyr-w')?.addEventListener('change', onLayerPropCommit);
      $('#lyr-h')?.addEventListener('input', e => onLayerPropInput(() => { sel.h = Number(e.target.value); }));
      $('#lyr-h')?.addEventListener('change', onLayerPropCommit);
      $('#lyr-rot')?.addEventListener('input', e => onLayerPropInput(() => { sel.rotation = Number(e.target.value); }));
      $('#lyr-rot')?.addEventListener('change', onLayerPropCommit);
      $('#lyr-zoom')?.addEventListener('input', e => onLayerPropInput(() => { sel.zoom = Number(e.target.value); }));
      $('#lyr-zoom')?.addEventListener('change', onLayerPropCommit);
    }
  }

  // ---------- 3. Centralized Media Asset Library ----------
  async function loadAudioChoices() {
    const sequence = state.audio.choiceSequence = (state.audio.choiceSequence || 0) + 1;
    try {
      const groups = await Promise.all(['audio', 'voiceover'].map(kind => api(`/api/studio/assets?kind=${kind}&limit=200`)));
      if (sequence !== state.audio.choiceSequence) return;
      state.audio.choices = groups.flatMap(group => group.result.items);
      state.audio.choicesFailed = false;
    } catch {
      if (sequence === state.audio.choiceSequence) state.audio.choicesFailed = true;
    }
  }

  async function loadAssetsData() {
    try {
      const qs = new URLSearchParams({
        limit: '100',
        offset: String(state.assets.offset),
        sort: state.assets.sort,
        ...(state.assets.kind ? { kind: state.assets.kind } : {}),
        ...(state.assets.search ? { search: state.assets.search } : {}),
        ...(state.assets.favOnly ? { favorite: '1' } : {})
      });
      const res = await api(`/api/studio/assets?${qs}`);
      if (state.assets.offset > 0 && state.assets.offset >= (res.result?.total || 0)) {
        state.assets.offset = Math.max(0, Math.floor(((res.result?.total || 0) - 1) / 100) * 100);
        return loadAssetsData();
      }
      state.assets.items = res.result?.items || [];
      state.assets.total = res.result?.total || 0;
    } catch {
      state.assets.items = [];
      state.assets.total = 0;
    }
  }

  function renderAssetsPanel() {
    const panel = $('#studio-panel-assets');
    if (!panel) return;
    panel.innerHTML = `
      <div class="panel">
        <div class="studio-toolbar">
          <input id="ast-search" type="search" placeholder="Search assets or tags…" value="${escapeHTML(state.assets.search)}" aria-label="Search assets">
          <select id="ast-kind" aria-label="Filter asset type">
            <option value="">All types</option>
            ${['image', 'video', 'audio', 'voiceover', 'subtitle', 'thumbnail', 'character_reference', 'storyboard'].map(k => `<option value="${k}" ${state.assets.kind === k ? 'selected' : ''}>${k.replaceAll('_', ' ')}</option>`).join('')}
          </select>
          <select id="ast-sort" aria-label="Sort assets">
            <option value="newest" ${state.assets.sort === 'newest' ? 'selected' : ''}>Newest</option>
            <option value="oldest" ${state.assets.sort === 'oldest' ? 'selected' : ''}>Oldest</option>
            <option value="name" ${state.assets.sort === 'name' ? 'selected' : ''}>Name</option>
            <option value="size" ${state.assets.sort === 'size' ? 'selected' : ''}>Largest</option>
          </select>
          <label class="inline-check"><input id="ast-fav" type="checkbox" ${state.assets.favOnly ? 'checked' : ''}> Favorites</label>
          <button type="button" class="button ghost small" id="ast-layout-btn">${state.assets.layout === 'grid' ? 'List view' : 'Grid view'}</button>
          <select id="ast-upload-kind" aria-label="Upload type">
            ${['image', 'audio', 'voiceover', 'video', 'thumbnail', 'subtitle', 'character_reference', 'storyboard'].map(k => `<option value="${k}" ${state.assets.uploadKind === k ? 'selected' : ''}>${k.replaceAll('_', ' ')}</option>`).join('')}
          </select>
          <label class="button primary small studio-file-btn">Upload asset<input id="ast-upload-input" type="file" hidden></label>
        </div>
        <p class="muted-copy">${state.assets.total} asset(s) tracked locally. SHA-256 duplicate detection and active-project delete protection are enabled.</p>
        <div class="inline-actions" role="group" aria-label="Asset pages">
          <button type="button" class="button ghost small" id="ast-prev" ${state.assets.offset === 0 ? 'disabled' : ''}>Previous page</button>
          <span role="status">${state.assets.items.length ? state.assets.offset + 1 : 0}–${state.assets.offset + state.assets.items.length} of ${state.assets.total}</span>
          <button type="button" class="button ghost small" id="ast-next" ${state.assets.offset + state.assets.items.length >= state.assets.total ? 'disabled' : ''}>Next page</button>
        </div>
        <div class="studio-assets-${state.assets.layout}">
          ${state.assets.items.length ? state.assets.items.map(a => `
            <article class="studio-asset-card">
              <div class="studio-asset-preview">
                ${a.mimeType.startsWith('image/') && !a.missing
                  ? `<img src="${escapeHTML(a.url)}" alt="${escapeHTML(a.name)}" loading="lazy">`
                  : `<span class="studio-asset-type">${escapeHTML(a.kind.replaceAll('_', ' '))}</span>`}
              </div>
              <div class="studio-asset-meta">
                <strong>${escapeHTML(a.name)}</strong>
                <small>${fmtBytes(a.sizeBytes)}${a.width ? ` · ${a.width}×${a.height}` : ''}${a.durationSec ? ` · ${fmtDur(a.durationSec)}` : ''}</small>
                <div class="studio-badges">
                  ${a.duplicate ? '<span class="status warning">Duplicate hash</span>' : ''}
                  ${a.missing ? '<span class="status failed">Missing file</span>' : ''}
                  ${a.linkedProductions.length ? `<span class="status approved">Used in ${a.linkedProductions.length}</span>` : ''}
                </div>
                <div class="inline-actions">
                  <button type="button" class="button ghost small" data-ast-fav="${escapeHTML(a.id)}">${a.favorite ? '★ Saved' : '☆ Favorite'}</button>
                  <button type="button" class="button secondary small" data-ast-reuse="${escapeHTML(a.id)}">Use in project</button>
                  <button type="button" class="button ghost small danger-text" data-ast-del="${escapeHTML(a.id)}">Delete</button>
                </div>
              </div>
            </article>`).join('') : '<p class="empty">No assets uploaded yet. Upload local images, audio, voiceovers, thumbnails, or subtitles above.</p>'}
        </div>
      </div>`;

    for (const [id, delta] of [['ast-prev', -100], ['ast-next', 100]]) {
      $('#' + id).addEventListener('click', async () => {
        state.assets.offset = Math.max(0, state.assets.offset + delta);
        await loadAssetsData();
        renderAssetsPanel();
      });
    }
    $('#ast-search').addEventListener('change', async e => { state.assets.offset = 0; state.assets.search = e.target.value; await loadAssetsData(); renderAssetsPanel(); });
    $('#ast-kind').addEventListener('change', async e => { state.assets.offset = 0; state.assets.kind = e.target.value; await loadAssetsData(); renderAssetsPanel(); });
    $('#ast-sort').addEventListener('change', async e => { state.assets.offset = 0; state.assets.sort = e.target.value; await loadAssetsData(); renderAssetsPanel(); });
    $('#ast-fav').addEventListener('change', async e => { state.assets.offset = 0; state.assets.favOnly = e.target.checked; await loadAssetsData(); renderAssetsPanel(); });
    $('#ast-layout-btn').addEventListener('click', () => { state.assets.layout = state.assets.layout === 'grid' ? 'list' : 'grid'; renderAssetsPanel(); });
    $('#ast-upload-kind').addEventListener('change', e => { state.assets.uploadKind = e.target.value; });
    $('#ast-upload-input').addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const res = await apiRaw('/api/studio/assets/upload', 'POST', file, {
          'Content-Type': file.type || 'application/octet-stream',
          'x-asset-kind': state.assets.uploadKind,
          'x-file-name': encodeURIComponent(file.name),
          'x-asset-name': encodeURIComponent(file.name),
          ...(state.projectId !== DEFAULT_PROJECT_ID ? { 'x-production-id': state.projectId } : {})
        });
        await Promise.all([loadAssetsData(), loadAudioChoices()]);
        showToast(res.result?.duplicateOf ? `Uploaded (duplicate of ${res.result.duplicateOf.name}).` : `Uploaded ${file.name}.`);
        renderAssetsPanel();
      } catch (err) { showToast(err.message, 'error'); }
    });
    panel.querySelectorAll('[data-ast-fav]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const item = state.assets.items.find(x => x.id === btn.dataset.astFav);
        if (!item) return;
        await api(`/api/studio/assets/${encodeURIComponent(item.id)}`, { method: 'PATCH', body: JSON.stringify({ favorite: !item.favorite }) });
        await loadAssetsData(); renderAssetsPanel();
      });
    });
    panel.querySelectorAll('[data-ast-reuse]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/studio/assets/${encodeURIComponent(btn.dataset.astReuse)}/reuse`, { method: 'POST', body: JSON.stringify({ productionId: state.projectId }) });
          await loadAssetsData(); showToast(`Linked asset to ${state.projectId}.`); renderAssetsPanel();
        } catch (err) { showToast(err.message, 'error'); }
      });
    });
    panel.querySelectorAll('[data-ast-del]').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/api/studio/assets/${encodeURIComponent(btn.dataset.astDel)}`, { method: 'DELETE' });
          await Promise.all([loadAssetsData(), loadAudioChoices()]); showToast('Asset deleted.'); renderAssetsPanel();
        } catch (err) { showToast(err.message, 'error'); }
      });
    });
  }

  // ---------- 4. Audio & Subtitles Workspace ----------
  function defaultSubsStyle() {
    return { fontSize: 28, textColor: '#FFFFFF', backgroundColor: '#000000', outline: true, position: 'bottom', align: 'center' };
  }

  function markSubsDirty() {
    state.subs.editSeq += 1;
    state.subs.dirty = true;
  }

  function isSubsLoaded() {
    return state.subs.loadedProjectId === state.projectId && !state.subs.loading && !state.subs.loadFailed;
  }

  async function loadSubtitlesData() {
    const reqSeq = ++state.subs.loadSeq;
    const requestedProjectId = state.projectId;
    state.subs.loading = true;
    state.subs.loadFailed = false;
    state.subs.loadError = '';
    if (state.subs.loadedProjectId !== requestedProjectId) {
      state.subs.loadedProjectId = null;
      state.subs.revision = 0;
      state.subs.language = 'en';
      state.subs.cues = [];
      state.subs.style = defaultSubsStyle();
      state.subs.dirty = false;
      state.subs.editSeq += 1;
      if (state.activeTab === 'audio') renderAudioSubsPanel();
    }
    try {
      const res = await api(`/api/studio/projects/${encodeURIComponent(requestedProjectId)}/subtitles`);
      if (reqSeq !== state.subs.loadSeq || state.projectId !== requestedProjectId) return;
      const d = res.result;
      if (!Array.isArray(d?.cues) || !Number.isSafeInteger(d.revision) || d.revision < 0) {
        throw new Error('Incomplete subtitle document');
      }
      state.subs.revision = d.revision;
      state.subs.language = d.language || 'en';
      state.subs.cues = d.cues;
      state.subs.style = d.style || defaultSubsStyle();
      state.subs.dirty = false;
      state.subs.loadedProjectId = requestedProjectId;
      state.subs.loading = false;
      state.subs.loadFailed = false;
      state.subs.editSeq += 1;
      state.audio.timingSource = d.timingSource || 'estimated';
    } catch (err) {
      if (reqSeq !== state.subs.loadSeq || state.projectId !== requestedProjectId) return;
      state.subs.loadedProjectId = null;
      state.subs.loading = false;
      state.subs.loadFailed = true;
      state.subs.loadError = err?.message || 'Subtitles could not be loaded.';
      state.subs.cues = [];
      state.subs.dirty = false;
      state.subs.editSeq += 1;
    }
    if (state.activeTab === 'audio') renderAudioSubsPanel();
  }

  const cueSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

  // A start or end that parseTs cannot read stays on the cue as startDraft or endDraft until it is corrected.
  function cueTimeError(c) {
    const sides = ['start', 'end'].filter(side => c[`${side}Draft`] !== undefined);
    return sides.length ? `Cannot read the ${sides.join(' and ')} time. Use HH:MM:SS.mmm, such as 00:01:05.500.` : '';
  }

  function cueTimingBlockingError(c) {
    const draftErr = cueTimeError(c);
    if (draftErr) return draftErr;
    const start = Number(c?.start);
    const end = Number(c?.end);
    if (!Number.isFinite(start) || !Number.isFinite(end)) {
      return 'invalid timestamps: start and end must be finite numbers.';
    }
    if (start < 0 || end < 0) {
      return 'invalid timestamps: timestamps cannot be negative.';
    }
    if (end < start) {
      return 'invalid timestamps: end time must be after start time (reversed).';
    }
    if (end === start) {
      return 'invalid timestamps: end time must be after start time (equal).';
    }
    if (Math.round(end * 1000) <= Math.round(start * 1000)) {
      return 'invalid timestamps: timestamps collapse to the same millisecond in SRT/VTT export.';
    }
    return '';
  }

  function cueTimeInput(c, side, idx) {
    const draft = c[`${side}Draft`];
    const invalid = draft === undefined ? '' : ` aria-invalid="true" aria-describedby="cue-error-${idx}"`;
    return `<input type="text" value="${escapeHTML(draft ?? fmtTs(c[side]))}" data-cue-${side}="${escapeHTML(c.id)}" aria-label="Cue ${side}"${invalid}>`;
  }

  // Stops an action that would save or export unreadable, reversed, equal, negative, nonfinite, or collapsed timestamps.
  function blockedByCueTime(cues = state.subs.cues) {
    const cue = cues.find(c => Boolean(cueTimingBlockingError(c)));
    if (!cue) return false;
    const idx = state.subs.cues.indexOf(cue);
    const err = cueTimingBlockingError(cue);
    showToast(`Subtitle cue ${idx + 1}: ${err}`, 'error');
    const target = $(`#studio-panel-audio [aria-describedby="cue-error-${idx}"]`)
      || $(`#studio-panel-audio [data-cue-end="${cue.id}"]`)
      || $(`#studio-panel-audio [data-cue-start="${cue.id}"]`);
    target?.focus();
    return true;
  }

  function validateLocalCues(cues) {
    const issues = [];
    const valid = [];
    cues.forEach((c, i) => {
      const blocking = cueTimingBlockingError(c);
      if (blocking) {
        issues.push({
          cueId: c.id,
          index: i,
          severity: 'error',
          type: 'invalid',
          msg: `Cue ${i + 1}: invalid timestamps${cueTimeError(c) ? '' : ` (${blocking.replace(/^invalid timestamps:\s*/i, '')})`}`
        });
      } else {
        valid.push({ cue: c, index: i, start: Number(c.start), end: Number(c.end) });
      }
    });
    const sorted = [...valid].sort((a, b) => a.start - b.start);
    let furthestEnd = -Infinity;
    sorted.forEach(({ cue: c, index: i, start, end }) => {
      const cps = Array.from(cueSegmenter.segment(String(c.text || '').replace(/\s+/g, ''))).length / (end - start);
      if (cps > 22) issues.push({ cueId: c.id, index: i, severity: 'warning', type: 'cps', msg: `Cue ${i + 1}: ${cps.toFixed(1)} cps` });
      if (start < furthestEnd - 0.001) issues.push({ cueId: c.id, index: i, severity: 'warning', type: 'overlap', msg: `Cue ${i + 1}: overlaps an earlier cue` });
      furthestEnd = Math.max(furthestEnd, end);
    });
    return issues;
  }

  function refreshCueDiagnostics() {
    const panel = $('#studio-panel-audio');
    if (!panel) return;
    const editor = panel.querySelectorAll('.panel')[1];
    if (!editor) return;
    const issues = validateLocalCues(state.subs.cues);
    const errors = issues.filter(i => i.severity === 'error');
    const warnings = issues.filter(i => i.severity === 'warning');
    const badge = editor.querySelector('.panel-heading .status');
    if (badge) {
      badge.className = `status ${errors.length ? 'failed' : (warnings.length ? 'warning' : 'approved')}`;
      badge.textContent = issues.length
        ? (errors.length ? `${errors.length} timing issue(s)${warnings.length ? ` · ${warnings.length} warning(s)` : ''}` : `${warnings.length} timing issue(s) (warning)`)
        : 'Valid timing';
    }
    editor.querySelectorAll('.sub-diag-callout').forEach(el => el.remove());
    const cueList = editor.querySelector('.studio-cue-list');
    if (errors.length && cueList) {
      const errBox = document.createElement('div');
      errBox.className = 'callout sub-diag-callout';
      errBox.setAttribute('role', 'alert');
      errBox.textContent = errors.slice(0, 4).map(i => i.msg).join(' · ');
      cueList.before(errBox);
    }
    if (warnings.length && cueList) {
      const warnBox = document.createElement('div');
      warnBox.className = 'callout sub-diag-callout';
      warnBox.setAttribute('role', 'status');
      warnBox.textContent = `Warning (nonblocking): ${warnings.slice(0, 4).map(i => i.msg).join(' · ')}`;
      cueList.before(warnBox);
    }
  }

  function drawWaveform(canvas, peaks, progress = 0) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width = canvas.clientWidth || 720;
    const h = canvas.height = 92;
    ctx.clearRect(0, 0, w, h);
    if (!peaks || !peaks.length) {
      ctx.fillStyle = 'rgba(161,161,170,0.68)';
      ctx.font = '12px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const msg = 'Import or select an audio file to decode real waveform peaks';
      const maxTextW = Math.max(120, w - 24);
      const words = msg.split(' ');
      const lines = [];
      let line = '';
      for (const word of words) {
        const test = line ? `${line} ${word}` : word;
        if (ctx.measureText(test).width > maxTextW && line) {
          lines.push(line);
          line = word;
        } else {
          line = test;
        }
      }
      if (line) lines.push(line);
      const lh = 16;
      const startY = h / 2 - ((lines.length - 1) * lh) / 2;
      lines.forEach((txt, i) => ctx.fillText(txt, w / 2, startY + i * lh));
      return;
    }
    const barW = Math.max(2, w / peaks.length);
    peaks.forEach((p, i) => {
      const x = i * barW;
      const bh = Math.max(3, p * (h - 14));
      const played = i / peaks.length <= progress;
      ctx.fillStyle = played ? '#6E56CF' : 'rgba(161,161,170,0.42)';
      ctx.fillRect(x, (h - bh) / 2, Math.max(1, barW - 1), bh);
    });
    // Narration cue markers
    if (state.audio.duration > 0) {
      ctx.fillStyle = '#F59E0B';
      state.subs.cues.forEach(c => {
        const mx = (c.start / state.audio.duration) * w;
        ctx.fillRect(mx, 0, 1.5, h);
      });
    }
  }

  function renderAudioSubsPanel() {
    const panel = $('#studio-panel-audio');
    if (!panel) return;
    const audioAssets = state.audio.choices || [];
    const previous = $('#studio-audio-el');
    const sameTrack = previous && previous.getAttribute('src') === state.audio.url;
    const playing = sameTrack && !previous.paused && !previous.ended;
    if (sameTrack && previous.readyState) state.audio.currentTime = previous.currentTime;
    if (playing) previous.pause();
    const subsLoaded = isSubsLoaded();
    const issues = subsLoaded ? validateLocalCues(state.subs.cues) : [];
    const errors = issues.filter(i => i.severity === 'error');
    const warnings = issues.filter(i => i.severity === 'warning');
    const activeCue = subsLoaded ? state.subs.cues.find(c => state.audio.currentTime >= c.start && state.audio.currentTime < c.end) : null;
    const subsBadgeClass = !subsLoaded
      ? (state.subs.loadFailed ? 'failed' : 'unverified')
      : (errors.length ? 'failed' : (warnings.length ? 'warning' : 'approved'));
    const subsBadgeLabel = !subsLoaded
      ? (state.subs.loadFailed ? 'Not loaded' : 'Loading…')
      : (issues.length
        ? (errors.length ? `${errors.length} timing issue(s)${warnings.length ? ` · ${warnings.length} warning(s)` : ''}` : `${warnings.length} timing issue(s) (warning)`)
        : 'Valid timing');
    const subsBodyHTML = !subsLoaded
      ? (state.subs.loadFailed
        ? `<div class="callout" role="alert">
            <p>Subtitles for this project could not be loaded (${escapeHTML(state.subs.loadError || 'request failed')}). Existing subtitles have not been changed.</p>
            <button type="button" class="button secondary small" id="sub-load-retry">Try again</button>
          </div>`
        : '<p class="callout" role="status">Loading subtitles…</p>')
      : `
        <div class="studio-toolbar">
          <button type="button" class="button secondary small" id="sub-add">+ Add cue</button>
          <button type="button" class="button ghost small" id="sub-offset-btn">Offset +0.5s</button>
          <button type="button" class="button ghost small" id="sub-offset-neg">Offset −0.5s</button>
          <label class="button ghost small studio-file-btn">Import SRT/VTT<input id="sub-import-file" type="file" accept=".srt,.vtt,.txt" hidden></label>
          <button type="button" class="button ghost small" id="sub-export-srt">Export SRT</button>
          <button type="button" class="button ghost small" id="sub-export-vtt">Export VTT</button>
          <span class="studio-spacer"></span>
          <button type="button" class="button primary small" id="sub-save-btn">Save subtitles</button>
        </div>
        <div class="studio-toolbar compact">
          <label class="inline-check">VTT Size <input id="sub-style-size" type="number" min="12" max="72" value="${state.subs.style.fontSize || 28}"></label>
          <label class="inline-check">Text <input id="sub-style-color" type="color" value="${escapeHTML(state.subs.style.textColor || '#FFFFFF')}"></label>
          <label class="inline-check">BG <input id="sub-style-bg" type="color" value="${escapeHTML(state.subs.style.backgroundColor || '#000000')}"></label>
          <small class="muted-copy">Appearance applies to WebVTT/local preview only (plain SRT omits styling).</small>
        </div>
        ${errors.length ? `<div class="callout sub-diag-callout" role="alert">${errors.slice(0, 4).map(i => escapeHTML(i.msg)).join(' · ')}</div>` : ''}
        ${warnings.length ? `<div class="callout sub-diag-callout" role="status">Warning (nonblocking): ${warnings.slice(0, 4).map(i => escapeHTML(i.msg)).join(' · ')}</div>` : ''}
        <div class="studio-cue-list">
          ${state.subs.cues.length ? state.subs.cues.map((c, idx) => `
            <div class="studio-cue-row ${activeCue?.id === c.id ? 'is-active' : ''}">
              <span class="cue-num">${idx + 1}</span>
              ${cueTimeInput(c, 'start', idx)}
              ${cueTimeInput(c, 'end', idx)}
              <textarea rows="1" dir="auto" data-cue-text="${escapeHTML(c.id)}" aria-label="Cue text">${escapeHTML(c.text)}</textarea>
              <button type="button" class="button ghost small" data-cue-split="${escapeHTML(c.id)}" title="Split cue">Split</button>
              <button type="button" class="button ghost small" data-cue-merge="${idx}" title="Merge with next">Merge</button>
              <button type="button" class="button ghost small danger-text" data-cue-del="${escapeHTML(c.id)}" title="Delete cue">×</button>
              <small class="cue-error danger-text" id="cue-error-${idx}" role="alert">${escapeHTML(cueTimingBlockingError(c))}</small>
            </div>`).join('') : '<p class="empty">No subtitle cues yet. Add a cue or import an SRT/WebVTT file.</p>'}
        </div>`;
    panel.innerHTML = `
      <div class="panel">
        <div class="panel-heading">
          <div><p class="eyebrow">Voiceover &amp; narration</p><h3>Audio Preview &amp; Decoded Waveform</h3></div>
          <span class="status ${state.audio.timingSource === 'measured' ? 'approved' : 'warning'}">${state.audio.timingSource === 'measured' ? 'Measured alignment' : 'Estimated timing'}</span>
        </div>
        <div class="studio-toolbar">
          ${state.audio.choicesFailed ? '<span role="alert">Audio list unavailable. Reopen Creator Tools to retry.</span>' : ''}
          <select id="aud-select" aria-label="Select audio asset">
            <option value="">Select uploaded audio…</option>
            ${audioAssets.map(a => `<option value="${escapeHTML(a.id)}" ${state.audio.assetId === a.id ? 'selected' : ''}>${escapeHTML(a.name)}</option>`).join('')}
          </select>
          <label class="button secondary small studio-file-btn">Import local audio<input id="aud-local-file" type="file" accept="audio/*" hidden></label>
          <select id="aud-rate" aria-label="Playback speed">
            ${[0.75, 1, 1.25, 1.5, 2].map(r => `<option value="${r}" ${state.audio.rate === r ? 'selected' : ''}>${r}×</option>`).join('')}
          </select>
          <label class="inline-check">Vol <input id="aud-vol" type="range" min="0" max="1" step="0.05" value="${state.audio.volume}" aria-label="Audio volume"></label>
        </div>
        <audio id="studio-audio-el" controls ${state.audio.url ? `src="${escapeHTML(state.audio.url)}"` : ''} class="studio-audio-player"></audio>
        <div class="studio-waveform-wrap">
          <canvas id="studio-waveform" aria-label="Audio waveform"></canvas>
          <div id="studio-sub-live" dir="auto" class="studio-sub-live ${activeCue?.text ? '' : 'is-placeholder'}">${escapeHTML(activeCue?.text || 'Live subtitle preview synced to playback')}</div>
        </div>
        <small class="muted-copy">Waveform source: ${escapeHTML(state.audio.peakSource)}. Amber lines mark subtitle cue boundaries. Windows System.Speech alignment stays preserved on Windows.</small>
      </div>
      <div class="panel">
        <div class="panel-heading">
          <div><p class="eyebrow">SRT &amp; WebVTT</p><h3>Subtitle Editor (${subsLoaded ? state.subs.cues.length : '—'} cues)</h3></div>
          <span class="status ${subsBadgeClass}">${escapeHTML(subsBadgeLabel)}</span>
        </div>
        ${subsBodyHTML}
      </div>`;

    const audioEl = $('#studio-audio-el');
    const wfCanvas = $('#studio-waveform');
    drawWaveform(wfCanvas, state.audio.peaks, state.audio.duration ? state.audio.currentTime / state.audio.duration : 0);

    if (state.audio.url && (state.audio.currentTime > 0 || playing)) {
      const position = state.audio.currentTime;
      audioEl.addEventListener('loadedmetadata', () => {
        if (!audioEl.isConnected) return;
        audioEl.currentTime = Math.min(position, audioEl.duration || position);
        if (playing) audioEl.play().catch(() => showToast('Press play to resume audio.', 'warning'));
      }, { once: true });
    }
    audioEl.playbackRate = state.audio.rate;
    audioEl.volume = state.audio.volume;
    const refreshPreview = () => {
      const live = state.subs.cues.find(c => state.audio.currentTime >= c.start && state.audio.currentTime < c.end);
      const liveEl = $('#studio-sub-live');
      if (liveEl) {
        liveEl.classList.toggle('is-placeholder', !live?.text);
        liveEl.textContent = live?.text || 'Live subtitle preview synced to playback';
      }
    };
    audioEl.addEventListener('timeupdate', () => {
      if (!audioEl.isConnected) return;
      state.audio.currentTime = audioEl.currentTime || 0;
      if (audioEl.duration) state.audio.duration = audioEl.duration;
      drawWaveform(wfCanvas, state.audio.peaks, state.audio.duration ? state.audio.currentTime / state.audio.duration : 0);
      refreshPreview();
    });
    wfCanvas.addEventListener('click', e => {
      if (!audioEl.duration) return;
      const rect = wfCanvas.getBoundingClientRect();
      audioEl.currentTime = ((e.clientX - rect.left) / rect.width) * audioEl.duration;
    });
    $('#aud-rate').addEventListener('change', e => { state.audio.rate = Number(e.target.value); audioEl.playbackRate = state.audio.rate; });
    $('#aud-vol').addEventListener('input', e => { state.audio.volume = Number(e.target.value); audioEl.volume = state.audio.volume; });
    $('#aud-select').addEventListener('change', async e => {
      const id = e.target.value;
      state.audio.assetId = id;
      state.audio.currentTime = 0;
      if (state.audio.url.startsWith('blob:')) URL.revokeObjectURL(state.audio.url);
      if (!id) { state.audio.url = ''; state.audio.peaks = []; state.audio.peakSource = 'none'; renderAudioSubsPanel(); return; }
      state.audio.url = `/api/studio/assets/${encodeURIComponent(id)}/file`;
      try {
        const res = await api(`/api/studio/assets/${encodeURIComponent(id)}/waveform?bins=160`);
        if (id !== state.audio.assetId) return;
        state.audio.peaks = res.result?.peaks || [];
        state.audio.duration = res.result?.durationSec || 0;
        state.audio.peakSource = res.result?.source || 'unavailable';
      } catch { if (id !== state.audio.assetId) return; state.audio.peaks = []; state.audio.peakSource = 'unavailable'; }
      renderAudioSubsPanel();
    });
    $('#aud-local-file').addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (state.audio.url.startsWith('blob:')) URL.revokeObjectURL(state.audio.url);
      state.audio.assetId = '';
      state.audio.currentTime = 0;
      state.audio.url = URL.createObjectURL(file);
      state.audio.peakSource = 'decoding…';
      try {
        const buf = await file.arrayBuffer();
        const actx = new AudioContext();
        const decoded = await actx.decodeAudioData(buf);
        const chan = decoded.getChannelData(0);
        const bins = 160;
        const peaks = [];
        for (let i = 0; i < bins; i += 1) {
          let max = 0;
          for (let j = Math.floor(i * chan.length / bins); j < Math.floor((i + 1) * chan.length / bins); j += 1) max = Math.max(max, Math.abs(chan[j]));
          peaks.push(Math.round(max * 1000) / 1000);
        }
        state.audio.peaks = peaks;
        state.audio.duration = decoded.duration;
        state.audio.peakSource = 'decoded_webaudio_local';
        actx.close?.();
      } catch { state.audio.peaks = []; state.audio.peakSource = 'decode_unavailable'; }
      renderAudioSubsPanel();
    });

    if (!subsLoaded) {
      $('#sub-load-retry')?.addEventListener('click', async () => {
        await loadSubtitlesData();
        $('#sub-add, #sub-load-retry')?.focus();
      });
      return;
    }

    $('#sub-add').addEventListener('click', () => {
      if (blockedByCueTime()) return;
      const start = state.subs.cues.length ? Math.max(...state.subs.cues.map(c => Number(c.end))) + 0.1 : 0;
      state.subs.cues.push({ id: `cue_${Date.now().toString(36)}`, start, end: start + 3, text: 'New subtitle line' });
      markSubsDirty();
      renderAudioSubsPanel();
    });
    const shiftAll = delta => {
      if (!state.subs.cues.length) return;
      const blocked = state.subs.cues.findIndex(c => c.start + delta < 0 || c.end + delta < 0);
      if (blocked >= 0) return showToast(`Cue ${blocked + 1} would move before zero. No cues were shifted.`, 'warning');
      state.subs.cues = state.subs.cues.map(c => ({ ...c, start: c.start + delta, end: c.end + delta }));
      markSubsDirty();
      renderAudioSubsPanel();
      showToast(`Shifted all cues by ${delta} seconds.`);
    };
    $('#sub-offset-btn').addEventListener('click', () => shiftAll(0.5));
    $('#sub-offset-neg').addEventListener('click', () => shiftAll(-0.5));
    $('#sub-import-file').addEventListener('change', async e => {
      const file = e.target.files?.[0];
      if (!file) return;
      e.target.value = '';
      let text;
      try {
        text = new window.TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
      } catch {
        return showToast('Could not read the file as UTF-8. Current subtitles kept.', 'error');
      }
      const { cues, invalidBlock } = parseSubsText(text);
      if (invalidBlock && cues.length) return showToast(`Invalid subtitle block ${invalidBlock}. Current subtitles kept.`, 'error');
      if (!cues.length) return showToast('No subtitle cues found. Current subtitles kept.', 'error');
      state.subs.cues = cues;
      markSubsDirty();
      showToast(`Imported ${cues.length} subtitle cues.`);
      renderAudioSubsPanel();
    });
    function exportBlocked(draftSrt = false) {
      if (blockedByCueTime()) return true;
      // The direct SRT download also serves as a timing template with blank lines.
      // Warn on blanks there. Verified exports and WebVTT always require cue text.
      if (draftSrt && state.subs.cues.some(c => !c.text.trim())) {
        showToast('Draft SRT contains blank cues. Fill them before verified export.', 'warning');
      }
      const bad = state.subs.cues.findIndex(c => (!draftSrt && !c.text.trim()) || /\n[ \t]*\n/.test(c.text.trim()));
      if (bad < 0) return false;
      showToast(`Cue ${bad + 1}: enter text and remove empty lines before export.`, 'error');
      panel.querySelectorAll('[data-cue-text]')[bad]?.focus();
      return true;
    }
    $('#sub-export-srt').addEventListener('click', () => {
      if (!isSubsLoaded()) return showToast('Subtitles are not loaded yet. Wait or retry before exporting.', 'error');
      if (!exportBlocked(true)) downloadText(`${state.projectId}.srt`, formatSRT(state.subs.cues));
    });
    $('#sub-export-vtt').addEventListener('click', () => {
      if (!isSubsLoaded()) return showToast('Subtitles are not loaded yet. Wait or retry before exporting.', 'error');
      if (!exportBlocked()) downloadText(`${state.projectId}.vtt`, formatVTT(state.subs.cues, state.subs.style), 'text/vtt;charset=utf-8');
    });
    const preview = $('#studio-sub-live');
    const applyStyle = () => {
      const { fontSize, textColor, backgroundColor } = state.subs.style;
      preview.style.fontSize = `${subtitleFontSize(fontSize)}px`;
      preview.style.color = textColor || '#FFFFFF';
      preview.style.backgroundColor = `${backgroundColor || '#000000'}CC`;
    };
    applyStyle();
    const size = $('#sub-style-size');
    size.addEventListener('input', e => {
      state.subs.style.fontSize = subtitleFontSize(e.target.value);
      markSubsDirty();
      applyStyle();
    });
    // Keep partial numbers editable; only show the applied size on commit.
    size.addEventListener('change', () => {
      size.value = state.subs.style.fontSize;
    });
    $('#sub-style-color').addEventListener('input', e => {
      state.subs.style.textColor = e.target.value;
      markSubsDirty();
      applyStyle();
    });
    $('#sub-style-bg').addEventListener('input', e => {
      state.subs.style.backgroundColor = e.target.value;
      markSubsDirty();
      applyStyle();
    });
    $('#sub-save-btn').addEventListener('click', async () => {
      if (!isSubsLoaded()) return showToast('Subtitles are not loaded yet. Wait or retry before saving.', 'error');
      if (blockedByCueTime()) return;
      const projectId = state.projectId;
      const saveSeq = state.subs.editSeq;
      try {
        const saved = await api(`/api/studio/projects/${encodeURIComponent(projectId)}/subtitles`, {
          method: 'PUT',
          body: JSON.stringify({ baseRevision: state.subs.revision, language: state.subs.language, cues: state.subs.cues, style: state.subs.style, timingSource: state.audio.timingSource })
        });
        if (state.projectId !== projectId) return;
        state.subs.revision = saved.result.revision;
        if (state.subs.editSeq === saveSeq) state.subs.dirty = false;
        showToast('Subtitles saved.');
      } catch (err) { showToast(err.message, 'error'); }
    });
    panel.querySelectorAll('[data-cue-start], [data-cue-end]').forEach(inp => {
      inp.addEventListener('input', () => {
        markSubsDirty();
      });
      inp.addEventListener('change', () => {
        const side = inp.dataset.cueStart === undefined ? 'end' : 'start';
        const idx = state.subs.cues.findIndex(x => x.id === (inp.dataset.cueStart ?? inp.dataset.cueEnd));
        if (idx < 0) return;
        const c = state.subs.cues[idx];
        const val = parseTs(inp.value);
        if (val === null) {
          c[`${side}Draft`] = inp.value;
          inp.setAttribute('aria-invalid', 'true');
          inp.setAttribute('aria-describedby', `cue-error-${idx}`);
        } else {
          c[side] = val;
          delete c[`${side}Draft`];
          inp.removeAttribute('aria-invalid');
          inp.removeAttribute('aria-describedby');
        }
        markSubsDirty();
        const errEl = $(`#cue-error-${idx}`);
        if (errEl) errEl.textContent = cueTimingBlockingError(c);
        refreshPreview();
        refreshCueDiagnostics();
      });
    });
    panel.querySelectorAll('[data-cue-text]').forEach(inp => inp.addEventListener('input', () => {
      const c = state.subs.cues.find(x => x.id === inp.dataset.cueText);
      if (c) {
        c.text = inp.value;
        refreshPreview();
        markSubsDirty();
      }
      refreshCueDiagnostics();
    }));
    panel.querySelectorAll('[data-cue-del]').forEach(btn => btn.addEventListener('click', () => {
      const next = state.subs.cues.filter(x => x.id !== btn.dataset.cueDel);
      if (next.length !== state.subs.cues.length) {
        state.subs.cues = next;
        markSubsDirty();
      }
      renderAudioSubsPanel();
    }));
    panel.querySelectorAll('[data-cue-split]').forEach(btn => btn.addEventListener('click', () => {
      const idx = state.subs.cues.findIndex(x => x.id === btn.dataset.cueSplit);
      if (idx < 0) return;
      const c = state.subs.cues[idx];
      if (blockedByCueTime([c])) return;
      const words = [...c.text.matchAll(/\S+/g)];
      if (words.length < 2) return showToast('To split a cue, enter at least two words separated by a space.', 'warning');
      const startMs = Math.round(Math.max(0, Number(c.start) || 0) * 1000);
      const endMs = Math.round(Math.max(0, Number(c.end) || 0) * 1000);
      const midMs = Math.floor((startMs + endMs) / 2);
      if (!(midMs > startMs && midMs < endMs)) {
        return showToast('To split a cue, its duration must be at least 2 ms so both halves have positive length.', 'warning');
      }
      const mid = midMs / 1000;
      // Cut at the first word of the second half so internal line breaks survive.
      const cut = words[Math.ceil(words.length / 2)].index;
      state.subs.cues.splice(idx, 1,
        { id: `${c.id}_a`, start: c.start, end: mid, text: c.text.slice(0, cut).trim() },
        { id: `${c.id}_b`, start: mid, end: c.end, text: c.text.slice(cut).trim() }
      );
      markSubsDirty();
      renderAudioSubsPanel();
    }));
    panel.querySelectorAll('[data-cue-merge]').forEach(btn => btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.cueMerge);
      if (idx >= state.subs.cues.length - 1) return;
      const a = state.subs.cues[idx], b = state.subs.cues[idx + 1];
      if (blockedByCueTime([a, b])) return;
      state.subs.cues.splice(idx, 2, {
        id: a.id,
        start: Math.min(a.start, b.start),
        end: Math.max(a.end, b.end),
        text: `${a.text} ${b.text}`.trim(),
      });
      markSubsDirty();
      renderAudioSubsPanel();
    }));
  }

  // ---------- 5. Export Center ----------
  async function loadExportsData() {
    try {
      const res = await api('/api/studio/exports?limit=50');
      state.exports = Array.isArray(res.result) ? res.result : [];
    } catch {
      state.exports = [];
    }
  }

  function renderExportsPanel() {
    const panel = $('#studio-panel-exports');
    if (!panel) return;
    const formats = [
      ['script_txt', 'Script TXT', 'Unicode plain text export'],
      ['subtitles_srt', 'SRT Subtitles', 'Plain SRT (styling omitted)'],
      ['subtitles_vtt', 'WebVTT Subtitles', 'Styled VTT captions'],
      ['storyboard_json', 'Storyboard JSON', 'Full scene list & metadata'],
      ['shotlist_tsv', 'Shot List TSV', 'Spreadsheet-safe tabular export'],
      ['metadata_json', 'Project Metadata', 'Provenance & production info']
    ];
    panel.innerHTML = `
      <div class="panel">
        <div class="panel-heading">
          <div><p class="eyebrow">Verified local packages</p><h3>Export Center</h3></div>
          <select id="exp-preset" aria-label="Export preset">
            <option value="youtube_landscape_1080p">YouTube Landscape · Full HD 1080p</option>
            <option value="youtube_landscape_720p">YouTube Landscape · Standard HD 720p</option>
            <option value="youtube_shorts_1080x1920">YouTube Shorts · 9:16 Vertical</option>
          </select>
        </div>
        <div class="studio-export-grid">
          ${formats.map(([kind, title, desc]) => `
            <article class="studio-export-card">
              <strong>${escapeHTML(title)}</strong>
              <p class="muted-copy">${escapeHTML(desc)}</p>
              <button type="button" class="button secondary small" data-exp-run="${kind}">Generate &amp; verify</button>
            </article>`).join('')}
        </div>
        <p class="callout">Final MP4 video assembly continues to enforce all existing Manual Flow visual QC, narration timing, and creator approval gates before export.</p>
      </div>
      <div class="panel">
        <h3>Export history (${state.exports.length})</h3>
        <div class="channel-inventory">
          <table>
            <thead><tr><th>File</th><th>Format</th><th>Size</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              ${state.exports.length ? state.exports.map(e => `
                <tr>
                  <td>${escapeHTML(e.fileName)}</td>
                  <td>${escapeHTML(e.exportKind)}</td>
                  <td>${fmtBytes(e.sizeBytes)}</td>
                  <td><span class="status ${e.status === 'completed' ? 'approved' : 'failed'}">${escapeHTML(e.status)}</span></td>
                  <td>${e.downloadUrl ? `<a class="button ghost small" href="${escapeHTML(e.downloadUrl)}" download>Download</a>` : 'Unavailable'}</td>
                </tr>`).join('') : '<tr><td colspan="5" class="muted-copy">No exports recorded yet.</td></tr>'}
            </tbody>
          </table>
        </div>
      </div>`;
    panel.querySelectorAll('[data-exp-run]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const exportKind = btn.dataset.expRun;
        if (exportKind.startsWith('subtitles_')) {
          if (!isSubsLoaded()) {
            showToast('Subtitles are not loaded yet. Load the subtitles in Audio & Subtitles before exporting.', 'error');
            return;
          }
          if (blockedByCueTime()) return;
        }
        try {
          const payload = {
            exportKind,
            productionId: state.projectId,
            preset: $('#exp-preset').value,
            // Without it the server exports the saved script of the project.
            body: isScriptLoaded() ? state.script.body : undefined,
            cues: exportKind.startsWith('subtitles_') ? state.subs.cues : undefined,
            style: exportKind.startsWith('subtitles_') ? state.subs.style : undefined
          };
          const res = await api('/api/studio/exports', { method: 'POST', body: JSON.stringify(payload) });
          await loadExportsData();
          showToast(`Verified export: ${res.result.fileName}`);
          renderExportsPanel();
        } catch (err) { showToast(err.message, 'error'); }
      });
    });
  }

  // ---------- 6. Free & Local Capability Guide ----------
  async function loadCapabilitiesData() {
    try {
      const res = await api('/api/studio/capabilities');
      state.capabilities = res.result || null;
    } catch {
      state.capabilities = null;
    }
  }

  function renderFreeGuidePanel() {
    const panel = $('#studio-panel-free');
    if (!panel) return;
    const matrix = state.capabilities?.matrix || [];
    panel.innerHTML = `
      <div class="panel">
        <div class="panel-heading">
          <div><p class="eyebrow">No mandatory paid APIs</p><h3>Free &amp; Local Workflow Guide</h3></div>
          <span class="status ${state.capabilities?.localEngine?.ffmpeg ? 'approved' : 'warning'}">FFmpeg: ${state.capabilities?.localEngine?.ffmpeg ? 'Available' : 'Missing'}</span>
        </div>
        <p class="muted-copy">External tools and provider APIs are listed honestly below with internet, account, credential, cost, and manual-action requirements.</p>
        <div class="channel-inventory">
          <table>
            <thead><tr><th>Capability</th><th>Mode</th><th>Internet</th><th>Account</th><th>API Key</th><th>Cost</th><th>Manual</th></tr></thead>
            <tbody>
              ${matrix.map(r => `
                <tr>
                  <td><strong>${escapeHTML(r.feature)}</strong></td>
                  <td><span class="status ${r.cost === 'None' ? 'approved' : 'warning'}">${escapeHTML(r.mode)}</span></td>
                  <td>${r.internet ? 'Yes' : 'No'}</td>
                  <td>${r.account ? 'Yes' : 'No'}</td>
                  <td>${r.credentials ? 'Yes' : 'No'}</td>
                  <td>${escapeHTML(r.cost)}</td>
                  <td>${r.manual ? 'Yes' : 'No'}</td>
                </tr>`).join('')}
            </tbody>
          </table>
        </div>
      </div>`;
  }

  // ---------- 7. Upgraded 8-Stage Creation Wizard ----------
  function initWizardEnhancements() {
    const form = $('#generate-form');
    if (!form) return;
    const summary = $('#wizard-summary');
    const pathInput = form.querySelector('input[name="creationPath"]');
    const banner = $('#wizard-draft-banner');
    let draftCheckSeq = 0;
    let offeredDraft = null;

    const setWizardPath = value => {
      const next = String(value || 'topic');
      if (pathInput) pathInput.value = next;
      $$('[data-wizard-path]').forEach(b => {
        const active = b.dataset.wizardPath === next;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', String(active));
      });
    };

    const updateSummary = () => {
      if (!summary) return;
      const fd = new FormData(form);
      const path = fd.get('creationPath') || 'topic';
      const workflow = fd.get('workflowMode') || 'manual_local';
      const lang = fd.get('language') || 'en';
      const ratio = fd.get('aspectRatio') || '16:9';
      const setup = ui.state?.system?.setupRequired !== false;
      const reqAssets = path === 'manual' ? 'Manual images + audio + script' : path === 'storyboard' ? 'Storyboard JSON + shot images' : 'Script + Manual Flow shot artwork + narration';
      const costNote = workflow === 'manual_local' ? 'No paid API calls triggered by local tools.' : 'Assisted mode uses configured providers only after explicit start.';
      summary.innerHTML = `
        <strong>Production summary</strong>
        <ul>
          <li><b>Path:</b> ${escapeHTML(path)} · <b>Language:</b> ${escapeHTML(lang)} · <b>Aspect:</b> ${escapeHTML(ratio)}</li>
          <li><b>Required assets:</b> ${escapeHTML(reqAssets)}</li>
          <li><b>Missing / blocked:</b> ${setup ? 'Setup Mode active — cloud generation & YouTube publishing disabled.' : 'Check Readiness before autonomous runs.'}</li>
          <li><b>Manual gates:</b> Visual QC &amp; final creator approval required before rendering or publishing.</li>
          <li><b>Cost notice:</b> ${escapeHTML(costNote)}</li>
        </ul>`;
    };

    const renderDraftBanner = () => {
      if (!banner) return;
      if (!offeredDraft) {
        banner.classList.add('hidden');
        banner.replaceChildren();
        return;
      }
      const { sourceLabel, updatedAt } = offeredDraft;
      const when = updatedAt ? new Date(updatedAt).toLocaleString() : 'earlier';
      banner.classList.remove('hidden');
      banner.innerHTML = `
        <span>Saved ${escapeHTML(sourceLabel)} wizard draft from ${escapeHTML(when)}.</span>
        <div class="inline-actions">
          <button type="button" class="button secondary small" id="wizard-draft-resume">Resume draft</button>
          <button type="button" class="button ghost small" id="wizard-draft-discard">Discard draft</button>
        </div>`;
      $('#wizard-draft-resume')?.addEventListener('click', () => {
        if (!offeredDraft) return;
        const payload = offeredDraft.payload || {};
        draftCheckSeq += 1;
        setWizardPath(payload.creationPath || 'topic');
        for (const [key, value] of Object.entries(payload)) {
          if (key === 'savedAt' || key === 'creationPath') continue;
          const field = form.elements.namedItem(key);
          if (!field || typeof field.value !== 'string') continue;
          if (field.tagName === 'SELECT') {
            if (Array.from(field.options).some(opt => opt.value === String(value ?? ''))) {
              field.value = String(value);
            }
          } else {
            field.value = String(value ?? '');
          }
        }
        updateSummary();
        offeredDraft = null;
        renderDraftBanner();
        showToast('Draft restored. Review details before starting generation.');
      });
      $('#wizard-draft-discard')?.addEventListener('click', async () => {
        draftCheckSeq += 1;
        const hadLocal = Boolean(offeredDraft?.hasLocal);
        const hadServer = Boolean(offeredDraft?.hasServer);
        offeredDraft = null;
        renderDraftBanner();
        if (hadLocal) safeStorageRemove('yaa_wizard_incomplete_draft');
        let serverDeleteFailed = false;
        if (hadServer) {
          try {
            await api('/api/studio/drafts/wizard_latest', { method: 'DELETE' });
          } catch {
            serverDeleteFailed = true;
          }
        }
        if (serverDeleteFailed) {
          showToast('Local draft discarded, but server draft could not be deleted.', 'warning');
        } else {
          showToast('Saved wizard draft discarded.');
        }
      });
    };

    const draftTimeMs = raw => {
      const t = Date.parse(raw || '');
      return Number.isFinite(t) ? t : 0;
    };

    const checkWizardDraft = async () => {
      const reqSeq = ++draftCheckSeq;
      const localRaw = safeStorageGet('yaa_wizard_incomplete_draft');
      const localPayload = localRaw && typeof localRaw === 'object' && !Array.isArray(localRaw) ? localRaw : null;
      let serverDraft = null;
      try {
        const res = await api('/api/studio/drafts/wizard_latest');
        if (reqSeq !== draftCheckSeq) return;
        const result = res?.result;
        if (result && result.payload && typeof result.payload === 'object' && !Array.isArray(result.payload)) {
          serverDraft = result;
        }
      } catch {
        if (reqSeq !== draftCheckSeq) return;
        serverDraft = null;
      }
      if (!localPayload && !serverDraft) {
        offeredDraft = null;
        renderDraftBanner();
        return;
      }
      if (localPayload && serverDraft) {
        const localMs = draftTimeMs(localPayload.savedAt);
        const serverMs = draftTimeMs(serverDraft.updatedAt);
        const useServer = serverMs > localMs;
        offeredDraft = {
          payload: useServer ? serverDraft.payload : localPayload,
          updatedAt: useServer ? serverDraft.updatedAt : localPayload.savedAt,
          sourceLabel: 'local and server',
          hasLocal: true,
          hasServer: true
        };
      } else if (serverDraft) {
        offeredDraft = {
          payload: serverDraft.payload,
          updatedAt: serverDraft.updatedAt,
          sourceLabel: 'server',
          hasLocal: false,
          hasServer: true
        };
      } else {
        offeredDraft = {
          payload: localPayload,
          updatedAt: localPayload.savedAt,
          sourceLabel: 'local browser',
          hasLocal: true,
          hasServer: false
        };
      }
      renderDraftBanner();
    };

    $$('[data-wizard-path]').forEach(btn => {
      btn.addEventListener('click', () => {
        setWizardPath(btn.dataset.wizardPath);
        updateSummary();
      });
    });
    form.addEventListener('change', updateSummary);
    form.addEventListener('input', updateSummary);
    updateSummary();

    $('#generate-button')?.addEventListener('click', () => { void checkWizardDraft(); });
    void checkWizardDraft();

    $('#wizard-save-draft')?.addEventListener('click', async () => {
      draftCheckSeq += 1;
      const data = Object.fromEntries(new FormData(form).entries());
      const savedAt = new Date().toISOString();
      const savedLocally = safeStorageSet('yaa_wizard_incomplete_draft', { ...data, savedAt });
      try {
        await api('/api/studio/drafts/wizard_latest', { method: 'PUT', body: JSON.stringify({ payload: data }) });
        showToast('Incomplete video draft saved.');
      } catch {
        if (savedLocally) showToast('Saved draft locally in browser.');
        else showToast('Draft not saved. Keep this window open and try again.', 'error');
      }
    });

    $('#wizard-open-studio')?.addEventListener('click', () => {
      $('#generate-dialog')?.close?.();
      if (typeof window.switchView === 'function') window.switchView('studio');
    });
  }
  document.addEventListener('DOMContentLoaded', initWizardEnhancements, { once: true });
})();
