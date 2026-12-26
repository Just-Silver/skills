/* 文档工作台前端：状态同步、预览通信、草稿、批注与提交 */
(function () {
  'use strict';

  /* ---------- 基础工具 ---------- */
  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));
  const ESC_MAP = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  const str = (v) => (v == null ? '' : String(v));
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
  const round2 = (n) => Math.round(n * 100) / 100;
  const sameRev = (a, b) => str(a) === str(b);

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function icon(name) {
    return '<svg class="icon" aria-hidden="true"><use href="#i-' + name + '"></use></svg>';
  }

  function btn(cls, iconName, label) {
    const b = el('button', cls);
    b.type = 'button';
    if (iconName) b.insertAdjacentHTML('beforeend', icon(iconName));
    if (label) b.append(el('span', 'btn-label', label));
    return b;
  }

  let idCounter = 0;
  function genId(prefix) {
    const bytes = new Uint8Array(5);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(bytes);
    else for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    const rnd = Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 8);
    idCounter = (idCounter + 1) % 1296;
    return prefix + '-' + Date.now().toString(36) + '-' + idCounter.toString(36) + '-' + rnd;
  }

  function fmtClock(d) {
    const p = (n) => String(n).padStart(2, '0');
    return p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  function fmtStamp(d) {
    const p = (n) => String(n).padStart(2, '0');
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  function basename(path) {
    const s = str(path);
    const i = s.lastIndexOf('/');
    return i >= 0 ? s.slice(i + 1) : s;
  }

  function isImagePath(path) {
    return /\.(png|jpe?g|webp|gif|svg|bmp|avif|ico)$/i.test(str(path));
  }

  function fileUrl(path) {
    return '/api/file?path=' + encodeURIComponent(str(path));
  }

  function shortenId(id) {
    const s = str(id);
    return s.length > 20 ? s.slice(0, 10) + '…' + s.slice(-6) : s;
  }

  /* ---------- 轻提示 ---------- */
  let toastTimer = null;
  function toast(message, isError) {
    const node = $('#toast');
    if (!node) return;
    node.textContent = str(message);
    node.classList.toggle('err', !!isError);
    node.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { node.hidden = true; }, isError ? 4800 : 3200);
  }

  /* ---------- API ---------- */
  async function api(path, opts) {
    const o = opts || {};
    const method = (o.method || 'GET').toUpperCase();
    const headers = {};
    const init = { method, credentials: 'same-origin', headers, cache: 'no-store' };
    if (method !== 'GET' && method !== 'HEAD') headers['X-Doc'] = '1';
    if (o.raw !== undefined) {
      init.body = o.raw;
      headers['Content-Type'] = o.contentType || 'application/octet-stream';
    } else if (o.body !== undefined) {
      init.body = o.body;
      headers['Content-Type'] = 'application/json';
    }
    let res;
    try {
      res = await fetch(path, init);
    } catch (err) {
      throw new Error('无法连接本地工作台服务，请确认工作台仍在运行');
    }
    let data = null;
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (ct.includes('json')) {
      try { data = await res.json(); } catch (err) { data = null; }
    }
    if (!res.ok) {
      const msg = data && typeof data === 'object' && typeof data.error === 'string' && data.error
        ? data.error
        : '请求失败（HTTP ' + res.status + '）';
      throw new Error(msg);
    }
    if (data && typeof data === 'object' && typeof data.error === 'string' && data.error) {
      throw new Error(data.error);
    }
    return data;
  }

  /* ---------- 运行状态 ---------- */
  const THEMES = [
    { id: 'jade', name: '青绿简明', desc: '默认主题，清晰克制，适合手册、操作指南与参考。' },
    { id: 'blue', name: '工程蓝图', desc: '冷色工程感，强调结构与数据，适合技术方案与规范。' },
    { id: 'book', name: '暖色书刊', desc: '暖色纸张与书刊气质，适合讲解、教程与长文阅读。' }
  ];

  let state = null;
  let documentInfo = {};
  let chapters = [];
  let briefText = '';
  let parameters = {};
  let questionsAll = [];
  let submissions = [];
  let notesAll = [];
  let filesAll = [];
  let issues = [];
  let releases = [];
  let recent = [];
  let initialLoaded = false;

  const draftsLocal = new Map();
  const noteChecked = new Set();
  const noteExcerpt = new Map();
  const metaCache = new Map();
  const optimisticResolved = new Set();
  const optimisticNotes = new Set();
  let insertRequests = [];

  let pos = { chapter: '', target: '' };
  let lastSavedPos = JSON.stringify({ chapter: '', target: '' });
  let pendingGoto = null;
  let frameReady = false;
  let marking = false;
  let activeRightTab = 'questions';
  let activeLeftTab = 'chapters';
  let uploadScope = 0;
  let uploadBusy = false;
  let submitting = false;
  let pendingSubmit = null;
  let themeOverride = null;
  let requestedTheme = null;
  let currentPreviewTheme = null;
  let activeDialog = null;
  let dialogOnClose = null;
  let optUid = 0;

  let sse = null;
  let sseHadError = false;
  let stateTimer = null;
  let contentTimer = null;
  let stateFetching = false;
  let stateAgain = false;
  let posSaveTimer = null;
  let themeCards = new Map();
  let themeStatusEl = null;
  let rightScrollEl = null;

  /* ---------- DOM 引用（init 时赋值） ---------- */
  let dialog, dialogTitle, dialogBody, frame, filePickerEl;
  let flashTimer = null;

  /* ---------- 状态辅助 ---------- */
  function docTheme() {
    return typeof documentInfo.theme === 'string' && documentInfo.theme ? documentInfo.theme : 'jade';
  }

  function themeName(id) {
    const t = THEMES.find((x) => x.id === id);
    return t ? t.name : (id || '默认');
  }

  function isConfirmedStatus(status) {
    return /已确认|已完成|完成|确认|verified|done|confirmed/i.test(str(status));
  }

  function chapterIndex(id) {
    return chapters.findIndex((c) => c.id === id);
  }

  function chapterTitle(id) {
    const c = chapters.find((x) => x.id === id);
    return c ? c.title : (id ? str(id) : '未定位章节');
  }

  function chapterFull(id) {
    const i = chapterIndex(id);
    if (i >= 0) return '第 ' + (i + 1) + ' 章 · ' + chapters[i].title;
    return id ? '章节 ' + id : '未定位章节';
  }

  function formatParamValue(name) {
    if (!parameters || typeof parameters !== 'object') return '';
    const p = parameters[name];
    if (p === undefined || p === null) return '';
    if (typeof p === 'object') {
      const v = p.value !== undefined ? p.value : '';
      const u = p.unit !== undefined ? str(p.unit) : '';
      return str(v) + (u ? ' ' + u : '');
    }
    return str(p);
  }

  function formatAnswer(answer, unit) {
    const a = str(answer);
    if (!a) return '';
    if (unit && /^-?\d+(\.\d+)?$/.test(a)) return a + ' ' + unit;
    return a;
  }

  function optionInfo(o) {
    if (o === null || o === undefined) return { value: '', label: '', note: '' };
    if (typeof o === 'object') {
      const value = str(o.value !== undefined ? o.value : (o.id !== undefined ? o.id : (o.label !== undefined ? o.label : '')));
      const label = str(o.label !== undefined ? o.label : (o.title !== undefined ? o.title : (o.text !== undefined ? o.text : value)));
      const note = str(o.note !== undefined ? o.note : (o.detail !== undefined ? o.detail : (o.source !== undefined ? o.source : (o.desc !== undefined ? o.desc : ''))));
      return { value, label, note };
    }
    return { value: str(o), label: str(o), note: '' };
  }

  function formatOptionLabel(label, unit) {
    if (unit && /^-?\d+(\.\d+)?$/.test(label)) return label + ' ' + unit;
    return label;
  }

  function isResolved(q) {
    if (optimisticResolved.has(q.id + '@' + str(q.revision))) return true;
    for (const s of submissions) {
      const ans = s && Array.isArray(s.answers) ? s.answers : [];
      for (const a of ans) {
        if (a && typeof a === 'object' && a.id === q.id && sameRev(a.revision, q.revision)) return true;
      }
    }
    return false;
  }

  function unresolvedQuestions() {
    return questionsAll.filter((q) => !isResolved(q));
  }

  function draftNotes() {
    return notesAll.filter((n) => !n.submitted && !optimisticNotes.has(n.id));
  }

  function sentNotes() {
    return notesAll.filter((n) => n.submitted || optimisticNotes.has(n.id));
  }

  function flattenAnswers() {
    const rows = [];
    for (const s of submissions) {
      const ans = s && Array.isArray(s.answers) ? s.answers : [];
      for (const a of ans) {
        if (a && typeof a === 'object') rows.push(Object.assign({}, a, { _sub: str(s.id) }));
      }
    }
    return rows;
  }

  function pendingAnswers() {
    return flattenAnswers().filter((a) => a.applied !== true);
  }

  /* ---------- 来自工作台的状态 ---------- */
  function applyState(data) {
    if (!data || typeof data !== 'object') throw new Error('状态数据格式异常');
    const prevDocTheme = docTheme();
    state = data;
    documentInfo = (data.document && typeof data.document === 'object' && !Array.isArray(data.document)) ? data.document : {};
    chapters = Array.isArray(documentInfo.chapters)
      ? documentInfo.chapters.filter((c) => c && typeof c.id === 'string').map((c) => ({
          id: c.id,
          title: typeof c.title === 'string' && c.title ? c.title : c.id,
          status: typeof c.status === 'string' ? c.status : ''
        }))
      : [];
    briefText = typeof data.brief === 'string' ? data.brief : '';
    parameters = (data.parameters && typeof data.parameters === 'object' && !Array.isArray(data.parameters)) ? data.parameters : {};
    questionsAll = Array.isArray(data.questions) ? data.questions.filter((q) => q && typeof q.id === 'string') : [];
    submissions = Array.isArray(data.submissions) ? data.submissions.filter((s) => s && typeof s === 'object') : [];
    notesAll = Array.isArray(data.notes) ? data.notes.filter((n) => n && typeof n.id === 'string') : [];
    filesAll = Array.isArray(data.files) ? data.files.filter((f) => f && typeof f.path === 'string') : [];
    issues = Array.isArray(data.issues) ? data.issues.filter((x) => typeof x === 'string' && x.trim()) : [];
    releases = Array.isArray(data.releases) ? data.releases.filter((x) => typeof x === 'string' && x.trim()) : [];
    recent = Array.isArray(data.recent) ? data.recent.filter((x) => typeof x === 'string' && x.trim()) : [];

    for (const id of Array.from(optimisticNotes)) {
      const n = notesAll.find((x) => x.id === id);
      if (!n || n.submitted) optimisticNotes.delete(id);
    }

    if (!initialLoaded) {
      const p = (data.position && typeof data.position === 'object') ? data.position : {};
      pos = { chapter: str(p.chapter), target: str(p.target) };
      lastSavedPos = JSON.stringify({ chapter: pos.chapter, target: pos.target });
      initialLoaded = true;
    }

    const curDocTheme = docTheme();
    if (requestedTheme && curDocTheme === requestedTheme) {
      const changed = prevDocTheme !== curDocTheme;
      requestedTheme = null;
      themeOverride = null;
      if (changed) toast('主题已更新为「' + themeName(curDocTheme) + '」');
    } else if (prevDocTheme !== curDocTheme && !requestedTheme) {
      themeOverride = null;
    } else if (themeOverride === curDocTheme && !requestedTheme) {
      themeOverride = null;
    }

    mergeDraftModels();

    for (const id of Array.from(noteChecked)) {
      if (!draftNotes().some((n) => n.id === id)) noteChecked.delete(id);
    }

    hideAlert();
    hideBootError();
    renderAll();
    renderCounts();

    const desiredTheme = themeOverride || docTheme();
    if (frameReady && desiredTheme !== currentPreviewTheme) reloadPreview();
  }

  function mergeDraftModels() {
    const serverDrafts = (state && state.drafts && typeof state.drafts === 'object' && !Array.isArray(state.drafts)) ? state.drafts : {};
    const validIds = new Set();
    for (const q of questionsAll) {
      validIds.add(q.id);
      const prev = metaCache.get(q.id);
      metaCache.set(q.id, {
        title: typeof q.title === 'string' && q.title ? q.title : (prev && prev.title ? prev.title : q.id),
        unit: typeof q.unit === 'string' ? q.unit : '',
        parameter: typeof q.parameter === 'string' ? q.parameter : '',
        chapter: typeof q.chapter === 'string' ? q.chapter : '',
        target: typeof q.target === 'string' ? q.target : ''
      });
      let m = draftsLocal.get(q.id);
      if (!m || !sameRev(m.rev, q.revision)) {
        if (m) {
          if (m.timer) clearTimeout(m.timer);
          if (m.ui && m.ui.el && m.ui.el.parentNode) m.ui.el.remove();
        }
        const sd = serverDrafts[q.id];
        const use = sd && typeof sd === 'object' && sameRev(sd.revision, q.revision);
        m = createModel(q, use ? sd : null);
        draftsLocal.set(q.id, m);
      } else {
        m.q = q;
        const sd = serverDrafts[q.id];
        if (sd && typeof sd === 'object' && sameRev(sd.revision, q.revision) && !m.dirty && !m.saving && !m.error) {
          const sa = str(sd.answer);
          const ss = str(sd.scope);
          const se = str(sd.extra);
          if (sa !== m.answer || ss !== m.scope || se !== m.extra) {
            const focusedInside = !!(m.ui && m.ui.el && m.ui.el.contains(document.activeElement));
            if (!focusedInside) {
              m.answer = sa; m.scope = ss; m.extra = se;
              syncModelToDom(m);
            }
          }
        }
        if (isResolved(q) && m.checked) m.checked = false;
      }
    }
    for (const id of Array.from(draftsLocal.keys())) {
      if (!validIds.has(id)) {
        const m = draftsLocal.get(id);
        if (m) {
          if (m.timer) clearTimeout(m.timer);
          if (m.ui && m.ui.el && m.ui.el.parentNode) m.ui.el.remove();
        }
        draftsLocal.delete(id);
      }
    }
  }

  function renderCounts() {
    const rem = unresolvedQuestions().length;
    const drafts = draftNotes().length;
    const qc = $('#qCount');
    if (qc) qc.textContent = String(rem);
    const nc = $('#nCount');
    if (nc) nc.textContent = String(drafts);
    const sc = $('#sCount');
    if (sc) sc.textContent = String(submissions.length);
    const rt = $('#reviewTotal');
    if (rt) rt.textContent = String(rem + drafts);
  }

  function createModel(q, sd) {
    return {
      rev: q.revision,
      q,
      answer: sd ? str(sd.answer) : '',
      scope: sd ? str(sd.scope) : '',
      extra: sd ? str(sd.extra) : '',
      dirty: false,
      saving: false,
      savedAt: null,
      error: '',
      restored: !!(sd && (str(sd.answer) || str(sd.scope) || str(sd.extra))),
      checked: false,
      timer: null,
      retry: 0,
      replies: null,
      ui: null
    };
  }

  function isReady(m) {
    return str(m.answer).trim() !== '' || str(m.scope).trim() !== '';
  }

  function draftPayload(q, m) {
    return {
      id: q.id,
      revision: q.revision,
      answer: str(m.answer).trim(),
      scope: str(m.scope).trim(),
      extra: str(m.extra).trim()
    };
  }

  /* ---------- 草稿自动保存 ---------- */
  function draftStatusText(m) {
    if (m.saving) return '正在保存草稿…';
    if (m.error) return '保存失败：' + m.error;
    if (m.dirty) return '有未保存修改…';
    if (m.savedAt) return '草稿已保存 ' + fmtClock(m.savedAt);
    if (m.restored) return '已恢复上次草稿';
    return '';
  }

  function scheduleDraftSave(q, m, delay) {
    if (m.timer) clearTimeout(m.timer);
    m.timer = setTimeout(() => {
      m.timer = null;
      flushDraft(q, m);
    }, delay === undefined ? 600 : delay);
  }

  async function flushDraft(q, m) {
    if (m.saving) return;
    if (!m.dirty) return;
    m.dirty = false;
    m.saving = true;
    m.error = '';
    const payload = draftPayload(q, m);
    refreshCardState(m);
    try {
      await api('/api/draft', { method: 'POST', body: JSON.stringify(payload) });
      m.saving = false;
      m.retry = 0;
      m.savedAt = new Date();
      if (m.dirty) {
        flushDraft(q, m);
      } else {
        refreshCardState(m);
      }
    } catch (err) {
      m.saving = false;
      m.dirty = true;
      m.error = err && err.message ? err.message : '保存失败';
      refreshCardState(m);
      if (m.retry < 3) {
        m.retry += 1;
        scheduleDraftSave(q, m, 3800);
      }
    }
  }

  function flushAllDraftsKeepalive() {
    for (const [id, m] of draftsLocal) {
      if (!m.dirty && !m.saving) continue;
      const q = questionsAll.find((x) => x.id === id) || m.q;
      if (!q) continue;
      try {
        fetch('/api/draft', {
          method: 'POST',
          keepalive: true,
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-Doc': '1' },
          body: JSON.stringify(draftPayload(q, m))
        }).catch(() => {});
      } catch (err) { /* 页面关闭阶段忽略 */ }
    }
  }

  /* ---------- 问题卡片 ---------- */
  function onQuestionEdited(q, m, wasReady) {
    const ready = isReady(m);
    if (ready && !wasReady) m.checked = true;
    if (!ready) m.checked = false;
    m.dirty = true;
    m.error = '';
    m.retry = 0;
    scheduleDraftSave(q, m, 600);
    refreshCardState(m);
  }

  function refreshCardState(m) {
    if (!m || !m.ui) return;
    const q = m.q;
    const ready = isReady(m);
    m.ui.check.disabled = !ready;
    if (!ready) m.checked = false;
    m.ui.check.checked = !!m.checked;
    m.ui.include.classList.toggle('disabled', !ready);
    m.ui.save.textContent = draftStatusText(m);
    m.ui.save.className = 'save-state' + (m.error ? ' err' : (m.saving || m.dirty ? ' waiting' : (m.savedAt ? ' ok' : '')));
    if (m.ui.freeText) {
      // 原生 textarea 自身不限制，这里仅同步提示
    }
    let hint = '';
    if (str(m.scope).trim()) {
      hint = q.parameter
        ? '已填适用条件：整题交 AI 核对，参数原值暂不变。'
        : '已填适用条件：整题交 AI 核对。';
    } else if (str(m.extra).trim()) {
      hint = (str(m.answer).trim() && q.parameter)
        ? '额外要求单独记录；所选参数提交后立即生效。'
        : '额外要求将单独记录为独立待办。';
    }
    m.ui.dyn.textContent = hint;
    m.ui.dyn.hidden = !hint;
    updateFooter();
  }

  function syncModelToDom(m) {
    if (!m || !m.ui) return;
    for (const r of m.ui.radios) r.checked = (r.value === m.answer);
    if (m.ui.freeText && document.activeElement !== m.ui.freeText) m.ui.freeText.value = m.answer;
    if (m.ui.scope && document.activeElement !== m.ui.scope) m.ui.scope.value = m.scope;
    if (m.ui.extra && document.activeElement !== m.ui.extra) m.ui.extra.value = m.extra;
    refreshCardState(m);
  }

  function buildQuestionCard(q, m) {
    const card = el('section', 'card q-card');
    card.dataset.qid = q.id;

    const head = el('div', 'card-head');
    head.append(el('span', 'flag ' + (q.parameter ? 'amber' : 'blue'), q.parameter ? '参数确认' : '待确认'));
    if (q.chapter || q.target) {
      const jump = btn('jump', 'target', '定位正文');
      jump.title = '在预览中定位对应位置';
      jump.addEventListener('click', () => gotoRef(q.chapter, q.target));
      head.append(jump);
    }
    card.append(head);

    const title = el('h3', '', (typeof q.title === 'string' && q.title) ? q.title : q.id);
    card.append(title);

    const metaBits = [];
    if (q.chapter) metaBits.push(chapterFull(q.chapter));
    if (q.target) metaBits.push('位置 ' + q.target);
    if (q.revision !== undefined && q.revision !== null) metaBits.push('修订 ' + q.revision);
    if (metaBits.length) card.append(el('small', 'q-meta', metaBits.join(' · ')));

    if (typeof q.source === 'string' && q.source.trim()) {
      card.append(el('div', 'q-source', '依据：' + q.source.trim()));
    }

    if (typeof q.parameter === 'string' && q.parameter) {
      const impact = el('div', 'q-impact');
      impact.append(document.createTextNode('影响参数：'));
      impact.append(el('b', '', q.parameter));
      const cur = formatParamValue(q.parameter);
      impact.append(document.createTextNode(cur ? '（当前生效值 ' + cur + '）' : '（尚未设置生效值）'));
      card.append(impact);
    }

    const opts = Array.isArray(q.options)
      ? q.options.map(optionInfo).filter((o) => o.value !== '' || o.label !== '')
      : [];

    const ui = { el: card, radios: [], freeText: null, scope: null, extra: null, check: null, include: null, save: null, dyn: null };

    if (opts.length) {
      const wrap = el('div', 'choices');
      const name = 'qopt-' + (++optUid);
      for (const o of opts) {
        const label = el('label', 'choice');
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = name;
        input.value = o.value;
        input.checked = m.answer === o.value;
        input.addEventListener('change', () => {
          if (!input.checked) return;
          const wasReady = isReady(m);
          m.answer = o.value;
          onQuestionEdited(q, m, wasReady);
        });
        label.append(input);
        label.append(el('b', '', formatOptionLabel(o.label || o.value, q.unit)));
        if (o.note) label.append(el('small', '', o.note));
        wrap.append(label);
        ui.radios.push(input);
      }
      card.append(wrap);
    } else {
      const ta = document.createElement('textarea');
      ta.className = 'field';
      ta.rows = 3;
      ta.placeholder = '填写你的答复…';
      ta.value = m.answer;
      ta.setAttribute('aria-label', '答复：' + ((typeof q.title === 'string' && q.title) || q.id));
      ta.addEventListener('input', () => {
        const wasReady = isReady(m);
        m.answer = ta.value;
        onQuestionEdited(q, m, wasReady);
      });
      card.append(ta);
      ui.freeText = ta;
    }

    function addDetail(summaryText, placeholder, value, hintText, key) {
      const d = document.createElement('details');
      d.className = 'extra';
      if (value) d.open = true;
      const s = document.createElement('summary');
      s.textContent = summaryText;
      d.append(s);
      const ta = document.createElement('textarea');
      ta.className = 'field';
      ta.rows = 2;
      ta.placeholder = placeholder;
      ta.value = value;
      ta.setAttribute('aria-label', summaryText + '：' + ((typeof q.title === 'string' && q.title) || q.id));
      ta.addEventListener('input', () => {
        const wasReady = isReady(m);
        m[key] = ta.value;
        onQuestionEdited(q, m, wasReady);
      });
      d.append(ta);
      d.append(el('small', 'detail-hint', hintText));
      card.append(d);
      return ta;
    }

    ui.scope = addDetail(
      '补充适用条件',
      '如：12 MPa 仅适用于新版设备',
      m.scope,
      q.parameter ? '选项与条件作为整体保存，整题交给 AI 核对，原生效值暂不变。' : '填写后整题交给 AI 核对。',
      'scope'
    );
    ui.extra = addDetail(
      '另外请 AI 处理',
      '如：请说明变更原因，或补充背压影响的算例',
      m.extra,
      '作为独立待办记录，不影响明确参数立即生效。',
      'extra'
    );

    const include = el('label', 'include');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.checked = !!m.checked;
    const saveState = el('small', 'save-state');
    include.append(check);
    include.append(el('span', '', '纳入本次提交'));
    include.append(saveState);
    check.addEventListener('change', () => {
      m.checked = check.checked;
      updateFooter();
    });
    card.append(include);

    const dyn = el('small', 'dyn-hint');
    dyn.hidden = true;
    card.append(dyn);

    ui.check = check;
    ui.include = include;
    ui.save = saveState;
    ui.dyn = dyn;
    m.ui = ui;
    refreshCardState(m);
  }

  function renderQuestions() {
    const list = $('#questionList');
    if (!list) return;
    const desired = [];
    for (const q of questionsAll) {
      if (isResolved(q)) continue;
      const m = draftsLocal.get(q.id);
      if (!m) continue;
      if (!m.ui) buildQuestionCard(q, m);
      else m.q = q;
      desired.push(m.ui.el);
    }
    for (let i = 0; i < desired.length; i++) {
      const cur = list.children[i];
      if (cur !== desired[i]) list.insertBefore(desired[i], cur || null);
    }
    while (list.children.length > desired.length) list.removeChild(list.lastElementChild);

    const empty = $('#questionEmpty');
    if (empty) {
      empty.hidden = desired.length > 0;
      if (!desired.length) {
        empty.replaceChildren();
        empty.append(emptyState('check', questionsAll.length
          ? '当前问题已全部提交。\n可在「已提交」查看生效与处理状态。'
          : '当前没有待确认问题。\nAI 澄清需求或需要你决定时，问题会出现在这里。'));
      }
    }
    list.hidden = desired.length === 0;
  }

  function selectedQuestionModels() {
    const out = [];
    for (const q of questionsAll) {
      if (isResolved(q)) continue;
      const m = draftsLocal.get(q.id);
      if (m && m.checked && isReady(m)) out.push({ q, m });
    }
    return out;
  }

  /* ---------- 渲染：左侧 ---------- */
  function renderHeader() {
    const titleEl = $('#docTitle');
    const metaEl = $('#docMeta');
    if (titleEl) titleEl.textContent = documentInfo.title || '未命名文档';
    document.title = (documentInfo.title || '文档工作台') + ' · 文档工作台';
    if (metaEl) {
      const parts = ['主题：' + themeName(docTheme())];
      const total = chapters.length;
      if (total) parts.push(chapters.filter((c) => isConfirmedStatus(c.status)).length + '/' + total + ' 章已确认');
      if (requestedTheme && requestedTheme !== docTheme()) parts.push('请求主题「' + themeName(requestedTheme) + '」待 AI 应用');
      metaEl.textContent = parts.join(' · ');
      metaEl.title = metaEl.textContent;
    }
    const reviewTotal = unresolvedQuestions().length + draftNotes().length;
    const rt = $('#reviewTotal');
    if (rt) rt.textContent = String(reviewTotal);
    renderCounts();
  }

  function renderLocation() {
    const loc = $('#location');
    if (!loc) return;
    const parts = [];
    const idx = chapterIndex(pos.chapter);
    if (idx >= 0) parts.push('第 ' + (idx + 1) + ' 章 · ' + chapters[idx].title);
    else if (pos.chapter) parts.push(pos.chapter);
    if (pos.target && pos.target !== pos.chapter) parts.push(pos.target);
    if (!parts.length) loc.textContent = chapters.length ? '文档开头' : '尚无正文';
    else loc.textContent = parts.join('　·　');
  }

  function renderProgress() {
    const total = chapters.length;
    const done = chapters.filter((c) => isConfirmedStatus(c.status)).length;
    const label = $('#progressLabel');
    const bar = $('#progressBar');
    const text = $('#progressText');
    if (label) label.textContent = total ? done + ' / ' + total + ' 章已确认' : '尚无章节';
    if (bar) bar.style.width = (total ? Math.round((done / total) * 100) : 0) + '%';
    if (text) {
      const rem = unresolvedQuestions().length;
      const pendingAi = pendingAnswers().length + sentNotes().length;
      if (!total && !questionsAll.length) text.textContent = '等待 AI 在对话中创建文档结构';
      else text.textContent = rem + ' 项待确认 · ' + pendingAi + ' 项待 AI 处理';
    }
  }

  function renderChapterNav() {
    const nav = $('#chapterNav');
    if (!nav) return;
    nav.replaceChildren();
    if (!chapters.length) {
      nav.append(el('div', 'nav-empty', '尚无章节。AI 会在对话中创建目录并写入正文。'));
      return;
    }
    chapters.forEach((c, i) => {
      const b = el('button', 'nav-item' + (c.id === pos.chapter ? ' selected' : ''));
      b.type = 'button';
      b.title = c.title;
      b.append(el('span', 'stamp', String(i + 1).padStart(2, '0')));
      b.append(el('span', 'nav-title', c.title));
      if (c.status) {
        const cls = isConfirmedStatus(c.status)
          ? 'green'
          : (/待|缺|草稿|编写|核对|审|补|draft|todo|review/i.test(c.status) ? 'amber' : 'gray');
        b.append(el('span', 'flag ' + cls, c.status));
      }
      b.addEventListener('click', () => {
        gotoId(c.id);
        document.body.classList.remove('showleft');
      });
      nav.append(b);
    });
  }

  function makeTodoItem(iconName, label, sub, opts) {
    const o = opts || {};
    const n = o.staticItem ? el('div', 'todo-item' + (o.issue ? ' issue' : '')) : el('button', 'todo-item' + (o.issue ? ' issue' : ''));
    if (!o.staticItem) n.type = 'button';
    const ic = el('span', 'todo-ico');
    ic.innerHTML = icon(iconName);
    n.append(ic);
    const txt = el('span', 'todo-txt');
    txt.append(el('span', 'todo-label', label));
    if (sub) txt.append(el('small', 'todo-sub', sub));
    n.append(txt);
    if (o.onClick) n.addEventListener('click', o.onClick);
    return n;
  }

  function renderTodos() {
    const box = $('#todoList');
    if (!box) return;
    box.replaceChildren();
    const items = [];
    const remaining = unresolvedQuestions().length;
    if (remaining) {
      items.push(['note', '待确认问题 ' + remaining + ' 项', '选择答案或填写条件后勾选提交', () => setRightTab('questions')]);
    }
    const drafts = draftNotes();
    if (drafts.length) {
      items.push(['pen', '批注草稿 ' + drafts.length + ' 条', '勾选后提交给 AI 处理', () => setRightTab('notes')]);
    }
    const pendingAi = pendingAnswers().length;
    if (pendingAi) {
      items.push(['alert', '待 AI 处理 / 核对 ' + pendingAi + ' 项', '查看已提交状态与参数核对', () => setRightTab('sent')]);
    }
    const sent = sentNotes();
    if (sent.length) {
      items.push(['alert', '已提交批注 ' + sent.length + ' 条待处理', '等待 AI 读取并修改正文', () => setRightTab('notes')]);
    }
    for (const r of insertRequests) {
      items.push(['image', '插图需求：' + r.name, chapterFull(r.chapter) + (r.target ? ' · ' + r.target : '') + ' · 已记录，待 AI 处理', () => gotoRef(r.chapter, r.target)]);
    }
    for (const issue of issues) {
      items.push(['alert', issue, '', null, true]);
    }
    if (!items.length) {
      const empty = el('div', 'todo-empty');
      empty.insertAdjacentHTML('beforeend', icon('check'));
      empty.append(el('span', '', '暂无待办，保持当前进度即可。'));
      box.append(empty);
      return;
    }
    for (const it of items) {
      box.append(makeTodoItem(it[0], it[1], it[2], it[3] ? { onClick: it[3] } : { staticItem: true, issue: !!it[4] }));
    }
  }

  function renderIssues() {
    const box = $('#issuesBox');
    if (!box) return;
    box.replaceChildren();
    box.hidden = !issues.length;
    for (const text of issues) {
      const n = el('div', 'issue-banner');
      const ic = el('span', 'issue-ico');
      ic.innerHTML = icon('alert');
      n.append(ic, el('span', 'issue-text', text));
      box.append(n);
    }
  }

  /* ---------- 渲染：最近更新、交付版本 ---------- */
  function buildActivityLists(compact) {
    const frag = document.createDocumentFragment();
    if (recent.length) {
      frag.append(el('div', 'act-group-label', '最近更新'));
      const ul = el('ul', 'act-list');
      for (const r of recent) ul.append(el('li', 'act-item mono', r));
      frag.append(ul);
    }
    if (releases.length) {
      frag.append(el('div', 'act-group-label', '交付版本'));
      const ul = el('ul', 'act-list');
      for (const r of releases) ul.append(el('li', 'act-item', r));
      frag.append(ul);
    }
    if (!recent.length && !releases.length) {
      frag.append(el('div', 'act-empty', compact ? '尚无最近更新或交付记录。' : '尚无最近更新或交付版本记录。'));
    }
    return frag;
  }

  function renderActivityFold() {
    const fold = $('#activityFold');
    const body = $('#activityBody');
    if (!fold || !body) return;
    body.replaceChildren(buildActivityLists(true));
    const hasAny = recent.length > 0 || releases.length > 0;
    fold.hidden = !hasAny;
    const cnt = $('#activityCount');
    if (cnt) cnt.textContent = String(recent.length + releases.length);
  }

  /* ---------- 渲染：资料 ---------- */
  function makeThumb(f) {
    const box = el('div', 'thumb');
    if (isImagePath(f.path)) {
      const img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = '';
      img.src = fileUrl(f.path);
      img.addEventListener('error', () => {
        box.replaceChildren();
        box.classList.add('is-icon');
        box.insertAdjacentHTML('afterbegin', icon('image'));
      });
      box.append(img);
    } else {
      box.classList.add('is-icon');
      box.insertAdjacentHTML('afterbegin', icon(f.shared ? 'folder' : 'book'));
    }
    return box;
  }

  function renderFiles() {
    const countEl = $('#fileCount');
    const summaryEl = $('#filesSummary');
    const list = $('#fileList');
    if (countEl) countEl.textContent = String(filesAll.length);
    if (summaryEl) {
      const sharedCount = filesAll.filter((f) => f.shared === true).length;
      summaryEl.textContent = filesAll.length ? '共 ' + filesAll.length + ' 份 · 共享 ' + sharedCount + ' 份' : '';
    }
    if (!list) return;
    list.replaceChildren();
    if (!filesAll.length) {
      list.append(el('div', 'file-empty', '尚无资料。上传的文档资料仅归本手册；切换到「项目共享」可跨文档复用。'));
      return;
    }
    for (const f of filesAll) {
      const item = el('article', 'file-item');
      item.append(makeThumb(f));
      const main = el('div', 'file-main');
      const nameRow = el('div', 'file-name-row');
      const name = f.name || basename(f.path);
      const b = el('b', '', name);
      b.title = name;
      nameRow.append(b, el('span', 'flag ' + (f.shared ? 'blue' : 'gray'), f.shared ? '共享' : '本手册'));
      main.append(nameRow);
      const pathEl = el('small', 'file-path', f.path);
      pathEl.title = f.path;
      main.append(pathEl);

      const acts = el('div', 'file-actions');
      const viewBtn = btn('mini', 'eye', '查看');
      viewBtn.addEventListener('click', () => openFileModal(f));
      acts.append(viewBtn);
      if (isImagePath(f.path)) {
        const annBtn = btn('mini', 'pen', '标注');
        annBtn.addEventListener('click', () => openImageEditor(f.path));
        const insBtn = btn('mini primary-soft', 'plus', '插入本章');
        insBtn.addEventListener('click', () => { insertFile(f).catch(() => {}); });
        acts.append(annBtn, insBtn);
      }
      const dl = document.createElement('a');
      dl.className = 'mini';
      dl.href = fileUrl(f.path);
      dl.target = '_blank';
      dl.rel = 'noopener';
      dl.innerHTML = icon('download') + '<span>原件</span>';
      acts.append(dl);
      main.append(acts);
      item.append(main);
      list.append(item);
    }
  }

  /* ---------- 渲染：批注 ---------- */
  function rectText(rect) {
    if (!Array.isArray(rect) || rect.length < 4) return '';
    const r = rect.map((v) => Number(v));
    if (!r.every(Number.isFinite)) return '';
    if (r[0] === 0 && r[1] === 0 && r[2] === 100 && r[3] === 100) return '整块区域';
    return '区域 ' + round2(r[0]) + '%, ' + round2(r[1]) + '% · ' + round2(r[2]) + '%×' + round2(r[3]) + '%';
  }

  function makeNoteCard(n, isSent) {
    const card = el('section', 'card note-card');
    const head = el('div', 'card-head');
    head.append(el('span', 'flag ' + (isSent ? 'amber' : 'gray'), isSent ? '已提交 · 待 AI 处理' : '批注草稿'));
    if (n.chapter || n.target) {
      const jump = btn('jump', 'target', '定位正文');
      jump.addEventListener('click', () => gotoRef(n.chapter, n.target));
      head.append(jump);
    }
    card.append(head);
    card.append(el('div', 'note-text', str(n.text)));
    const ex = noteExcerpt.get(n.id);
    if (ex) card.append(el('small', 'note-excerpt', '“' + ex + '”'));
    const bits = [];
    if (n.chapter) bits.push(chapterFull(n.chapter));
    if (n.target) bits.push('位置 ' + n.target);
    const rt = rectText(n.rect);
    if (rt) bits.push(rt);
    if (bits.length) card.append(el('small', 'note-meta', bits.join(' · ')));
    if (!isSent) {
      const inc = el('label', 'include');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = noteChecked.has(n.id);
      cb.addEventListener('change', () => {
        if (cb.checked) noteChecked.add(n.id);
        else noteChecked.delete(n.id);
        updateFooter();
      });
      inc.append(cb, el('span', '', '纳入本次提交'));
      card.append(inc);
    }
    return card;
  }

  function renderNotes() {
    const pane = $('#paneNotes');
    if (!pane) return;
    const drafts = draftNotes();
    const sent = sentNotes();
    pane.replaceChildren();
    const nc = $('#nCount');
    if (nc) nc.textContent = String(drafts.length);
    if (!drafts.length && !sent.length) {
      pane.append(emptyState('pen', '还没有批注。\n点击上方「框选批注」，在预览正文或插图上拖出矩形，再写下修改意见。'));
      return;
    }
    if (drafts.length) {
      pane.append(el('p', 'note', '勾选需要提交的批注草稿，提交后等待 AI 处理。未勾选的继续保留为草稿。'));
      for (const n of drafts) pane.append(makeNoteCard(n, false));
    } else {
      pane.append(el('p', 'note', '暂无批注草稿。'));
    }
    if (sent.length) {
      const title = el('div', 'group-title');
      title.append(el('span', '', '已提交批注'), el('span', 'count', String(sent.length)));
      pane.append(title);
      for (const n of sent) pane.append(makeNoteCard(n, true));
    }
  }

  /* ---------- 渲染：已提交 ---------- */
  function renderSubmitted() {
    const pane = $('#paneSent');
    if (!pane) return;
    pane.replaceChildren();
    const sc = $('#sCount');
    if (sc) sc.textContent = String(submissions.length);
    const list = submissions.slice().reverse().filter((s) => s && Array.isArray(s.answers) && s.answers.length);
    if (!list.length) {
      pane.append(emptyState('send', '尚无提交记录。\n提交问题或批注后，明确生效与待 AI 处理的事项会显示在这里。'));
      return;
    }
    for (const s of list) {
      const group = el('div', 'sub-group');
      const head = el('div', 'sub-head');
      head.append(el('span', '', '提交记录'));
      const subId = str(s.id);
      const sm = el('small', '', shortenId(subId) + ' · ' + s.answers.length + ' 项');
      if (subId) sm.title = '提交编号：' + subId;
      head.append(sm);
      group.append(head);

      for (const a of s.answers) {
        if (!a || typeof a !== 'object') continue;
        const meta = metaCache.get(a.id) || {};
        const qNow = questionsAll.find((q) => q.id === a.id);
        const title = (qNow && qNow.title) || meta.title || str(a.id);
        const unit = (qNow && qNow.unit) || meta.unit || '';
        const statusText = str(a.status);
        const applied = a.applied === true;
        const item = el('article', 'card sub-item');
        item.dataset.qid = str(a.id);
        const ih = el('div', 'sub-item-head');
        ih.append(el('b', '', title));
        if (applied) {
          const badge = statusText && statusText.indexOf('生效') >= 0 ? statusText : '已生效';
          ih.append(el('span', 'flag green', badge));
        } else {
          ih.append(el('span', 'flag amber', statusText || (str(a.scope).trim() ? '参数待核对' : '待 AI 处理')));
        }
        item.append(ih);

        const kvAns = el('div', 'kv');
        kvAns.append(el('span', 'k', '答复'));
        const vAns = el('span', 'v answer', formatAnswer(str(a.answer), unit));
        if (!str(a.answer).trim()) {
          vAns.textContent = '（未填写选项）';
          vAns.classList.add('empty-inline');
        }
        kvAns.append(vAns);
        item.append(kvAns);

        if (str(a.scope).trim()) {
          const kv = el('div', 'kv');
          kv.append(el('span', 'k', '适用条件'), el('span', 'v', str(a.scope)));
          item.append(kv);
        }
        if (str(a.extra).trim()) {
          const kv = el('div', 'kv');
          kv.append(el('span', 'k', '另请 AI'), el('span', 'v', str(a.extra)));
          item.append(kv);
        }
        if (statusText && !applied && statusText !== '待 AI 处理' && statusText !== '参数待核对') {
          const kv = el('div', 'kv');
          kv.append(el('span', 'k', '状态'), el('span', 'v', statusText));
          item.append(kv);
        }
        if (a.revision !== undefined && a.revision !== null) {
          const kv = el('div', 'kv');
          kv.append(el('span', 'k', '修订'), el('span', 'v', str(a.revision)));
          item.append(kv);
        }
        group.append(item);
      }
      pane.append(group);
    }
  }

  function emptyState(iconName, text) {
    const n = el('div', 'empty');
    const ic = el('span', 'empty-ico');
    ic.innerHTML = icon(iconName);
    n.append(ic);
    n.append(el('div', 'empty-text', text));
    return n;
  }

  function updateFooter() {
    const footer = $('#rightFooter');
    const stats = $('#selectionStats');
    const submit = $('#submitBtn');
    if (!footer || !stats || !submit) return;
    if (activeRightTab === 'sent') {
      footer.hidden = true;
      return;
    }
    footer.hidden = false;
    if (activeRightTab === 'questions') {
      const sel = selectedQuestionModels();
      stats.textContent = sel.length ? '已选 ' + sel.length + ' 项待提交' : '勾选要提交的事项';
      submit.disabled = submitting || sel.length === 0;
      submit.textContent = submitting ? '提交中…' : (sel.length ? '提交已选项（' + sel.length + '）' : '提交已选项');
    } else {
      const sel = draftNotes().filter((n) => noteChecked.has(n.id));
      stats.textContent = sel.length ? '已选 ' + sel.length + ' 条批注草稿' : '勾选要提交的批注';
      submit.disabled = submitting || sel.length === 0;
      submit.textContent = submitting ? '提交中…' : (sel.length ? '提交所选批注（' + sel.length + '）' : '提交所选批注');
    }
  }

  function renderAll() {
    renderHeader();
    renderLocation();
    renderProgress();
    renderChapterNav();
    renderTodos();
    renderActivityFold();
    renderFiles();
    renderIssues();
    renderQuestions();
    renderNotes();
    renderSubmitted();
    updateFooter();
    if (activeDialog === 'theme') updateThemeDialog();
    sendReviewContext();
  }

  /* ---------- 警告与引导 ---------- */
  function showAlert(message) {
    const bar = $('#alertBar');
    const txt = $('#alertText');
    if (!bar || !txt) return;
    txt.textContent = str(message);
    bar.hidden = false;
  }

  function hideAlert() {
    const bar = $('#alertBar');
    if (bar) bar.hidden = true;
  }

  function showBootError(message) {
    const box = $('#bootError');
    const txt = $('#bootErrorText');
    if (txt) txt.textContent = str(message);
    if (box) box.hidden = false;
  }

  function hideBootError() {
    const box = $('#bootError');
    if (box) box.hidden = true;
  }

  function handleBgError(err) {
    const msg = (err && err.message) ? err.message : '同步工作区状态失败';
    showAlert(msg + '。工作台会继续尝试同步，已输入但未提交的内容不会被覆盖。');
    if (!initialLoaded) showBootError(msg);
  }

  /* ---------- 预览与位置 ---------- */
  function previewUrl(bust) {
    const params = new URLSearchParams();
    const theme = themeOverride || docTheme();
    if (theme) params.set('theme', theme);
    if (bust) params.set('_', String(Date.now()));
    const qs = params.toString();
    return '/preview' + (qs ? '?' + qs : '');
  }

  function reloadPreview() {
    if (!frame) return;
    currentPreviewTheme = themeOverride || docTheme();
    frameReady = false;
    try {
      frame.src = previewUrl(true);
    } catch (err) { /* 忽略 */ }
  }

  function postToFrame(msg) {
    if (!frame || !frame.contentWindow) return;
    try {
      // 预览位于沙箱内且自动重定向到独立资源路径，其源不是工作台源，因此不限定 targetOrigin，也不附带任何凭据。
      frame.contentWindow.postMessage(msg, '*');
    } catch (err) { /* 忽略 */ }
  }

  function gotoId(id) {
    const targetId = str(id);
    if (!targetId) return;
    if (frameReady) postToFrame({ type: 'goto', id: targetId });
    else pendingGoto = targetId;
  }

  // 供预览页绘制题号标记与阅读模式：只传 id/chapter/target 三个字段，顺序即当前待确认顺序。
  function reviewContextPayload() {
    return {
      type: 'review-context',
      reading: document.body.classList.contains('quiet'),
      questions: unresolvedQuestions().map((q) => ({
        id: str(q.id),
        chapter: str(q.chapter),
        target: str(q.target)
      }))
    };
  }

  function sendReviewContext() {
    if (!frameReady) return;
    postToFrame(reviewContextPayload());
  }

  function gotoRef(chapter, target) {
    const id = (target && str(target)) || (chapter && str(chapter));
    if (!id) {
      toast('该事项没有关联的正文位置');
      return;
    }
    gotoId(id);
    document.body.classList.remove('showleft');
    if (window.innerWidth <= 760) document.body.classList.remove('showright');
  }

  function onFrameLoad() {
    frameReady = true;
    postToFrame({ type: 'mark', enabled: marking });
    const id = pendingGoto || pos.target || pos.chapter;
    pendingGoto = null;
    if (id) postToFrame({ type: 'goto', id });
    sendReviewContext();
  }

  function normalizeRect(r) {
    if (!Array.isArray(r) || r.length < 4) return [0, 0, 100, 100];
    const nums = r.slice(0, 4).map((v) => Number(v));
    if (!nums.every(Number.isFinite)) return [0, 0, 100, 100];
    const x = clamp(nums[0], 0, 100);
    const y = clamp(nums[1], 0, 100);
    const w = clamp(nums[2], 0, 100 - x);
    const h = clamp(nums[3], 0, 100 - y);
    return [round2(x), round2(y), round2(w), round2(h)];
  }

  function onPreviewMessage(ev) {
    if (!frame || ev.source !== frame.contentWindow) return;
    const d = ev.data;
    if (!d || typeof d !== 'object') return;
    if (d.type === 'position') {
      const ch = str(d.chapter);
      const tg = str(d.target);
      if (ch !== pos.chapter || tg !== pos.target) {
        pos = { chapter: ch, target: tg };
        renderLocation();
        renderChapterNav();
        schedulePositionSave();
      }
    } else if (d.type === 'selection') {
      if (!marking) return;
      openNoteComposer({
        chapter: str(d.chapter),
        target: str(d.target),
        text: str(d.text),
        rect: normalizeRect(d.rect)
      });
    } else if (d.type === 'question') {
      openQuestionFromPreview(str(d.id));
    }
  }

  function openQuestionFromPreview(id) {
    const qid = str(id);
    if (!qid) return;
    const q = questionsAll.find((x) => x.id === qid);
    if (!q) return;
    if (document.body.classList.contains('quiet')) {
      document.body.classList.remove('quiet');
      document.body.classList.remove('showleft', 'showright');
      updatePreviewButton();
      sendReviewContext();
    }
    document.body.classList.remove('showleft');
    if (window.innerWidth <= 760) document.body.classList.add('showright');

    let targetEl = null;
    if (!isResolved(q)) {
      setRightTab('questions');
      const m = draftsLocal.get(qid);
      targetEl = (m && m.ui && m.ui.el) ? m.ui.el : null;
    } else {
      setRightTab('sent');
      const pane = $('#paneSent');
      if (pane) targetEl = Array.from(pane.querySelectorAll('.sub-item')).find((n) => n.dataset.qid === qid) || null;
    }
    if (!targetEl) return;
    try { targetEl.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (err) { /* 忽略 */ }
    targetEl.classList.add('focus');
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(() => {
      if (targetEl) targetEl.classList.remove('focus');
      flashTimer = null;
    }, 2000);
  }

  function schedulePositionSave() {
    if (posSaveTimer) clearTimeout(posSaveTimer);
    posSaveTimer = setTimeout(() => {
      posSaveTimer = null;
      savePositionNow();
    }, 650);
  }

  async function savePositionNow() {
    const payload = { chapter: pos.chapter || '', target: pos.target || '' };
    const key = JSON.stringify(payload);
    if (key === lastSavedPos) return;
    try {
      await api('/api/position', { method: 'POST', body: JSON.stringify(payload) });
      lastSavedPos = key;
    } catch (err) {
      // 位置保存失败不打断创作，下一次位置变化会再次尝试
    }
  }

  /* ---------- SSE 与状态刷新 ---------- */
  function setConn(status) {
    const badge = $('#connBadge');
    if (!badge) return;
    badge.dataset.state = status;
    const span = badge.querySelector('span');
    if (span) span.textContent = status === 'ok' ? '已同步' : (status === 'retry' ? '重连中…' : '连接中…');
    badge.title = status === 'ok' ? '已连接本地工作台，文件变化会自动同步' : (status === 'retry' ? '连接已中断，正在自动重连' : '正在连接本地工作台');
  }

  function queueStateRefresh() {
    if (stateTimer) return;
    stateTimer = setTimeout(() => {
      stateTimer = null;
      refreshStateNow().catch(handleBgError);
    }, 90);
  }

  function queueContentRefresh() {
    if (contentTimer) return;
    contentTimer = setTimeout(async () => {
      contentTimer = null;
      try {
        await refreshStateNow();
      } catch (err) {
        handleBgError(err);
      }
      reloadPreview();
    }, 140);
  }

  async function refreshStateNow() {
    if (stateFetching) {
      stateAgain = true;
      return;
    }
    stateFetching = true;
    try {
      const data = await api('/api/state');
      applyState(data);
    } finally {
      stateFetching = false;
      if (stateAgain) {
        stateAgain = false;
        refreshStateNow().catch(handleBgError);
      }
    }
  }

  function connectEvents() {
    if (typeof EventSource === 'undefined') {
      setConn('retry');
      showAlert('当前浏览器不支持事件通知，可点击「重试同步」手动刷新。');
      return;
    }
    if (sse) {
      try { sse.close(); } catch (err) { /* 忽略 */ }
    }
    setConn('connecting');
    try {
      sse = new EventSource('/api/events', { withCredentials: true });
    } catch (err) {
      sseHadError = true;
      setConn('retry');
      return;
    }
    sse.onopen = () => {
      const wasError = sseHadError;
      sseHadError = false;
      setConn('ok');
      if (wasError) {
        // 重连后补拉状态并刷新预览，弥补断线期间可能漏掉的内容事件
        refreshStateNow().catch(handleBgError).then(() => {
          reloadPreview();
        });
      }
    };
    sse.onerror = () => {
      sseHadError = true;
      setConn('retry');
    };
    sse.onmessage = (ev) => {
      const raw = String(ev.data == null ? '' : ev.data).trim();
      let kind = raw;
      try {
        const parsed = JSON.parse(raw);
        if (typeof parsed === 'string') kind = parsed;
        else if (parsed && typeof parsed === 'object' && typeof parsed.type === 'string') kind = parsed.type;
      } catch (err) { /* 原始字符串 */ }
      if (kind === 'content') queueContentRefresh();
      else if (kind === 'state') queueStateRefresh();
      else if (kind) queueStateRefresh();
    };
  }

  /* ---------- 框选批注与阅读预览 ---------- */
  function setMarking(on) {
    const next = !!on;
    if (marking === next) return;
    marking = next;
    document.body.classList.toggle('marking-mode', marking);
    const markBtn = $('#markBtn');
    if (markBtn) {
      markBtn.classList.toggle('selected', marking);
      markBtn.setAttribute('aria-pressed', marking ? 'true' : 'false');
      const lbl = markBtn.querySelector('.btn-label');
      if (lbl) lbl.textContent = marking ? '取消框选' : '框选批注';
    }
    const hint = $('#markHint');
    if (hint) hint.hidden = !marking;
    if (marking) {
      document.body.classList.remove('showright', 'showleft');
      if (frameReady) postToFrame({ type: 'mark', enabled: true });
      toast('在预览正文或插图上拖出矩形，或点击要批注的区域；按 Esc 取消');
    } else if (frameReady) {
      postToFrame({ type: 'mark', enabled: false });
    }
  }

  function updatePreviewButton() {
    const on = document.body.classList.contains('quiet');
    const b = $('#previewBtn');
    if (!b) return;
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
    b.classList.toggle('active', on);
    const lbl = b.querySelector('.btn-label');
    if (lbl) lbl.textContent = on ? '返回工作台' : '阅读预览';
    const use = b.querySelector('use');
    if (use) use.setAttribute('href', on ? '#i-list' : '#i-eye');
    b.title = on ? '返回工作台与审阅面板' : '隐藏审阅面板，专注阅读预览';
  }

  function toggleQuiet() {
    setMarking(false);
    document.body.classList.remove('showleft', 'showright');
    const on = !document.body.classList.contains('quiet');
    document.body.classList.toggle('quiet', on);
    updatePreviewButton();
    sendReviewContext();
    if (on) toast('阅读预览：已收起审阅面板，再次点击「返回工作台」或按 Esc 可恢复');
  }

  function onReviewClick() {
    document.body.classList.remove('quiet');
    updatePreviewButton();
    sendReviewContext();
    document.body.classList.remove('showleft');
    const rem = unresolvedQuestions().length;
    const dn = draftNotes().length;
    const preferred = rem ? 'questions' : (dn ? 'notes' : 'sent');
    if (window.innerWidth <= 760) {
      if (document.body.classList.contains('showright')) {
        document.body.classList.remove('showright');
        return;
      }
      document.body.classList.add('showright');
      if (preferred) setRightTab(preferred);
    } else {
      setRightTab(preferred);
      const right = $('#right');
      if (right && right.scrollIntoView) right.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }

  /* ---------- 选项卡切换 ---------- */
  function setLeftTab(tab) {
    activeLeftTab = tab === 'files' ? 'files' : 'chapters';
    const isFiles = activeLeftTab === 'files';
    const tc = $('#tabChapters');
    const tf = $('#tabFiles');
    const pc = $('#paneChapters');
    const pf = $('#paneFiles');
    if (tc) { tc.classList.toggle('on', !isFiles); tc.setAttribute('aria-selected', String(!isFiles)); }
    if (tf) { tf.classList.toggle('on', isFiles); tf.setAttribute('aria-selected', String(isFiles)); }
    if (pc) pc.hidden = isFiles;
    if (pf) pf.hidden = !isFiles;
  }

  function setRightTab(tab) {
    const id = (tab === 'notes' || tab === 'sent') ? tab : 'questions';
    activeRightTab = id;
    const map = [
      ['questions', $('#rtabQuestions'), $('#paneQuestions')],
      ['notes', $('#rtabNotes'), $('#paneNotes')],
      ['sent', $('#rtabSent'), $('#paneSent')]
    ];
    for (const [key, b, pane] of map) {
      const on = key === id;
      if (b) { b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)); }
      if (pane) pane.hidden = !on;
    }
    rightScrollEl = $('#rightScroll');
    if (rightScrollEl) rightScrollEl.scrollTop = 0;
    updateFooter();
  }

  /* ---------- 对话框基础 ---------- */
  function openDialog(title, build, opts) {
    const o = opts || {};
    if (!dialog) return;
    dialogTitle.textContent = str(title);
    dialogBody.replaceChildren();
    dialog.classList.toggle('wide', !!o.wide);
    dialogOnClose = typeof o.onClose === 'function' ? o.onClose : null;
    activeDialog = o.type || 'dialog';
    build(dialogBody);
    if (!dialog.open) dialog.showModal();
    dialogBody.scrollTop = 0;
  }

  function closeDialog() {
    if (dialog && dialog.open) dialog.close();
  }

  /* ---------- 批注编辑 ---------- */
  function openNoteComposer(sel) {
    setMarking(false);
    const chapter = sel.chapter || pos.chapter || '';
    const target = sel.target || '';
    const rect = normalizeRect(sel.rect);
    const snippet = str(sel.text);
    openDialog('添加批注', (body) => {
      const quote = el('div', 'quote');
      quote.append(el('small', '', (chapter ? chapterFull(chapter) : '未定位章节') + (target ? ' · ' + target : '')));
      quote.append(el('p', '', snippet || '（预览未返回原文摘录）'));
      body.append(quote);

      const label = el('label', 'field-label', '批注内容');
      label.htmlFor = 'noteText';
      const ta = document.createElement('textarea');
      ta.id = 'noteText';
      ta.className = 'field';
      ta.rows = 4;
      ta.placeholder = '描述希望 AI 修改、补充或核对的内容…';
      body.append(label, ta);
      body.append(el('small', 'note', '批注先保存为草稿，在右侧「批注」中勾选后提交给 AI 处理。 Ctrl + Enter 可快速保存。'));

      const err = el('div', 'form-error');
      body.append(err);
      const actions = el('div', 'dialog-actions');
      const cancel = btn('outline', '', '取消');
      cancel.addEventListener('click', closeDialog);
      const save = btn('primary', 'check', '保存批注');

      let busy = false;
      async function saveNote() {
        const text = ta.value.trim();
        if (!text) {
          err.textContent = '请填写批注内容后再保存。';
          ta.focus();
          return;
        }
        if (busy) return;
        busy = true;
        save.disabled = true;
        cancel.disabled = true;
        err.textContent = '';
        const id = genId('n');
        try {
          await api('/api/note', {
            method: 'POST',
            body: JSON.stringify({ id, chapter, target, text, rect, submitted: false })
          });
          noteExcerpt.set(id, snippet);
          closeDialog();
          setRightTab('notes');
          if (window.innerWidth <= 760) document.body.classList.add('showright');
          toast('批注已保存为草稿，可在右侧勾选提交');
          refreshStateNow().catch(handleBgError);
        } catch (e2) {
          err.textContent = '保存失败：' + (e2 && e2.message ? e2.message : '请稍后重试');
          busy = false;
          save.disabled = false;
          cancel.disabled = false;
        }
      }
      save.addEventListener('click', saveNote);
      ta.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          saveNote();
        }
      });
      actions.append(cancel, save);
      body.append(actions);
      setTimeout(() => { try { ta.focus(); } catch (err2) { /* 忽略 */ } }, 30);
    }, { type: 'note' });
  }

  /* ---------- 提交 ---------- */
  function handleSubmit() {
    if (!initialLoaded) {
      toast('尚未连接工作区，请稍后重试', true);
      return;
    }
    if (activeRightTab === 'questions') submitQuestions();
    else if (activeRightTab === 'notes') submitNotes();
  }

  async function submitQuestions() {
    if (submitting) return;
    const sel = selectedQuestionModels();
    if (!sel.length) return;
    const answers = sel.map(({ q, m }) => draftPayload(q, m));
    const key = JSON.stringify(answers);
    if (!pendingSubmit || pendingSubmit.key !== key) pendingSubmit = { id: genId('w'), key };
    submitting = true;
    updateFooter();
    try {
      await api('/api/submit', {
        method: 'POST',
        body: JSON.stringify({ id: pendingSubmit.id, answers })
      });
      for (const { q, m } of sel) {
        optimisticResolved.add(q.id + '@' + str(q.revision));
        m.checked = false;
        m.dirty = false;
        if (m.timer) { clearTimeout(m.timer); m.timer = null; }
      }
      pendingSubmit = null;
      submitting = false;
      toast('已提交 ' + answers.length + ' 项；明确参数会立即生效，其余等待 AI 处理');
      await refreshStateNow().catch(handleBgError);
    } catch (err) {
      toast('提交失败：' + (err && err.message ? err.message : '请稍后重试') + '。已选内容仍保留在界面中，可直接重试。', true);
    } finally {
      submitting = false;
      renderAll();
    }
  }

  async function submitNotes() {
    if (submitting) return;
    const sel = draftNotes().filter((n) => noteChecked.has(n.id));
    if (!sel.length) return;
    submitting = true;
    updateFooter();
    let ok = 0;
    let firstErr = '';
    for (const n of sel) {
      try {
        await api('/api/note', {
          method: 'POST',
          body: JSON.stringify({
            id: n.id, chapter: str(n.chapter), target: str(n.target),
            text: str(n.text), rect: Array.isArray(n.rect) ? n.rect : [0, 0, 100, 100], submitted: true
          })
        });
        ok += 1;
        optimisticNotes.add(n.id);
        noteChecked.delete(n.id);
      } catch (err) {
        if (!firstErr) firstErr = err && err.message ? err.message : '保存失败';
      }
    }
    submitting = false;
    if (ok) toast('已提交 ' + ok + ' 条批注，等待 AI 处理');
    if (firstErr) toast('有 ' + (sel.length - ok) + ' 条批注提交失败：' + firstErr + '。失败项仍保留勾选，可重试。', true);
    await refreshStateNow().catch(handleBgError);
    renderAll();
  }

  /* ---------- 资料上传 ---------- */
  function setUploadScope(v) {
    uploadScope = v ? 1 : 0;
    const d = $('#scopeDoc');
    const s = $('#scopeShared');
    if (d) { d.classList.toggle('on', uploadScope === 0); d.setAttribute('aria-pressed', String(uploadScope === 0)); }
    if (s) { s.classList.toggle('on', uploadScope === 1); s.setAttribute('aria-pressed', String(uploadScope === 1)); }
    const hint = $('#scopeHint');
    if (hint) hint.textContent = uploadScope === 1 ? '上传到项目共享资料（同一项目其他文档可复用）' : '上传到本手册资料（文档私有）';
  }

  function setUploadStatus(text, isError) {
    const s = $('#uploadStatus');
    if (!s) return;
    s.textContent = str(text);
    s.classList.toggle('err', !!isError);
  }

  function pastedName(file) {
    const map = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif', 'image/svg+xml': 'svg', 'image/bmp': 'bmp' };
    const ext = map[file && file.type] || 'bin';
    const prefix = file && /^image\//.test(file.type || '') ? 'screenshot' : 'upload';
    return prefix + '-' + fmtStamp(new Date()) + '.' + ext;
  }

  async function uploadFile(file, shared, name) {
    const fileName = name || (file && file.name && file.name.trim() ? file.name : pastedName(file));
    const url = '/api/upload?name=' + encodeURIComponent(fileName) + '&shared=' + (shared ? '1' : '0');
    const data = await api(url, {
      method: 'POST',
      raw: file,
      contentType: (file && file.type) || 'application/octet-stream'
    });
    if (!data || typeof data.path !== 'string' || !data.path) throw new Error('上传响应缺少文件路径');
    return { path: data.path, name: fileName };
  }

  async function handleUploads(list, opts) {
    const o = opts || {};
    const arr = Array.from(list || []);
    if (!arr.length) return [];
    if (uploadBusy) {
      toast('正在上传其他文件，请稍候', true);
      return [];
    }
    const shared = o.shared !== undefined ? (o.shared ? 1 : 0) : uploadScope;
    uploadBusy = true;
    const results = [];
    setUploadStatus('正在上传 ' + arr.length + ' 个文件…');
    for (let i = 0; i < arr.length; i++) {
      const f = arr[i];
      const name = f && f.name && f.name.trim() ? f.name : pastedName(f);
      try {
        setUploadStatus('正在上传（' + (i + 1) + '/' + arr.length + '）：' + name);
        const r = await uploadFile(f, shared, name);
        results.push({ ok: true, path: r.path, name: r.name, file: f });
      } catch (err) {
        results.push({ ok: false, name, error: (err && err.message) ? err.message : '上传失败' });
      }
    }
    uploadBusy = false;
    const okList = results.filter((r) => r.ok);
    const failList = results.filter((r) => !r.ok);
    const scopeText = shared ? '到项目共享资料' : '到本手册资料';
    if (okList.length) {
      setUploadStatus('已上传 ' + okList.length + ' 个文件（' + (shared ? '项目共享' : '本手册') + '）' + (failList.length ? '，' + failList.length + ' 个失败' : ''), failList.length > 0);
      await refreshStateNow().catch(handleBgError);
      renderAll();
    }
    if (okList.length && failList.length) {
      toast('已上传 ' + okList.length + ' 个；' + failList.length + ' 个失败：' + failList[0].name + '（' + failList[0].error + '）', true);
    } else if (okList.length) {
      toast('已上传 ' + okList.length + ' 个文件' + scopeText);
    } else if (failList.length) {
      setUploadStatus('上传失败：' + failList[0].error, true);
      toast('上传失败：' + failList[0].name + '（' + failList[0].error + '）', true);
    }
    if (typeof o.done === 'function') o.done(results);
    return results;
  }

  /* ---------- 插图、图片标注与文件查看 ---------- */
  function openImageEditor(path) {
    if (!path) return;
    if (typeof window.editImage !== 'function') {
      toast('图片标注组件（/ui/image.js）尚未加载，暂时无法打开标注', true);
      return;
    }
    const ch = pos.chapter || (chapters[0] ? chapters[0].id : '');
    const tg = pos.target || '';
    document.body.classList.remove('showleft', 'showright');
    try {
      const ret = window.editImage(path, ch, tg);
      if (ret && typeof ret.then === 'function') {
        ret.then(() => { refreshStateNow().catch(handleBgError); }).catch((err) => {
          toast('图片标注失败：' + (err && err.message ? err.message : String(err)), true);
        });
      }
    } catch (err) {
      toast('打开图片标注失败：' + (err && err.message ? err.message : String(err)), true);
    }
  }

  function recordInsertRequest(f, ch, tg) {
    const name = f.name || basename(f.path);
    const existing = insertRequests.find((r) => r.path === f.path && r.chapter === ch && r.target === tg);
    if (existing) existing.at = Date.now();
    else insertRequests.unshift({ path: f.path, name, chapter: ch, target: tg, at: Date.now() });
    renderTodos();
  }

  async function insertFile(f, chapterOverride, targetOverride) {
    if (!f || !f.path) return;
    const ch = chapterOverride !== undefined ? chapterOverride : (pos.chapter || (chapters[0] ? chapters[0].id : ''));
    const tg = targetOverride !== undefined ? targetOverride : (pos.target || '');
    try {
      await api('/api/insert', {
        method: 'POST',
        body: JSON.stringify({ path: f.path, chapter: ch, target: tg })
      });
      recordInsertRequest(f, ch, tg);
      toast('已记录插图需求：' + (f.name || basename(f.path)) + '，等待 AI 插入正文');
    } catch (err) {
      toast('记录插图需求失败：' + (err && err.message ? err.message : '请稍后重试'), true);
      throw err;
    }
  }

  function openFileModal(f) {
    openDialog(f.name || basename(f.path), (body) => {
      const wrap = el('div', 'file-preview');
      if (isImagePath(f.path)) {
        const img = document.createElement('img');
        img.className = 'file-preview-img';
        img.alt = f.name || '资料预览';
        img.src = fileUrl(f.path);
        img.addEventListener('error', () => {
          wrap.replaceChildren(el('div', 'inline-empty', '图片无法加载或文件暂不可读。'));
        });
        wrap.append(img);
      } else {
        wrap.classList.add('is-doc');
        const ic = el('div', 'big-ico');
        ic.innerHTML = icon('book');
        wrap.append(ic, el('div', 'inline-empty', '非图片资料。工作台不直接解析此类型，可下载查看原件，或在对话中让 AI 读取处理。'));
      }
      body.append(wrap);

      const meta = el('div', 'file-modal-meta');
      meta.append(el('span', 'flag ' + (f.shared ? 'blue' : 'gray'), f.shared ? '项目共享' : '本手册私有'));
      meta.append(el('code', 'file-path-code', f.path));
      body.append(meta);

      const actions = el('div', 'dialog-actions');
      if (isImagePath(f.path)) {
        const annBtn = btn('outline', 'pen', '图片标注');
        annBtn.addEventListener('click', () => { closeDialog(); openImageEditor(f.path); });
        const insBtn = btn('outline', 'plus', '插入到当前章节');
        insBtn.addEventListener('click', async () => {
          if (insBtn.disabled) return;
          insBtn.disabled = true;
          try { await insertFile(f); closeDialog(); } catch (err) { insBtn.disabled = false; }
        });
        actions.append(annBtn, insBtn);
      }
      const dl = document.createElement('a');
      dl.className = 'btn outline';
      dl.href = fileUrl(f.path);
      dl.target = '_blank';
      dl.rel = 'noopener';
      dl.innerHTML = icon('download') + '<span>下载原件</span>';
      actions.append(dl);
      const closeB = btn('outline', '', '关闭');
      closeB.addEventListener('click', closeDialog);
      actions.append(closeB);
      body.append(actions);
    }, { type: 'file', wide: true });
  }

  function openInsertDialog() {
    const ch = pos.chapter || (chapters[0] ? chapters[0].id : '');
    const tg = pos.target || '';
    let uploaded = null;
    let busy = false;

    openDialog('插入插图', (body) => {
      const loc = el('div', 'insert-loc');
      loc.innerHTML = icon('target');
      loc.append(el('span', '', (ch || tg)
        ? chapterFull(ch) + (tg ? ' · ' + tg : '')
        : '未定位到正文位置（将记录为待整理插图）'));
      body.append(loc);
      body.append(el('p', 'note', '插图需求会记录到当前章节位置，由 AI 在下次处理时插入正文。需要精确定位到小节时，可先在预览中滚动到目标位置再打开此面板。'));

      body.append(el('div', 'section-label', '上传新图片（保存到本手册资料）'));
      const upRow = el('div', 'upload-row');
      const picker = document.createElement('input');
      picker.type = 'file';
      picker.accept = 'image/*';
      picker.hidden = true;
      const upBtn = btn('outline', 'upload', '选择图片上传');
      const upStatus = el('small', 'upload-inline', '');
      upRow.append(upBtn, upStatus, picker);
      body.append(upRow);

      const upResult = el('div', 'insert-uploaded');
      upResult.hidden = true;
      body.append(upResult);

      function renderUploaded() {
        upResult.replaceChildren();
        upResult.hidden = !uploaded;
        if (!uploaded) return;
        const f = { path: uploaded.path, name: uploaded.name, shared: false };
        const card = el('div', 'file-item uploaded-card');
        card.append(makeThumb(f));
        const main = el('div', 'file-main');
        main.append(el('b', '', uploaded.name));
        main.append(el('small', '', uploaded.path));
        const acts = el('div', 'file-actions');
        const ann = btn('mini', 'pen', '标注图片');
        ann.addEventListener('click', () => { closeDialog(); openImageEditor(uploaded.path); });
        const ins = btn('mini primary-soft', 'plus', '插入当前位置');
        ins.addEventListener('click', async () => {
          if (ins.disabled) return;
          ins.disabled = true;
          try { await insertFile(f, ch, tg); closeDialog(); } catch (err) { ins.disabled = false; }
        });
        acts.append(ann, ins);
        main.append(acts);
        card.append(main);
        upResult.append(card);
      }

      upBtn.addEventListener('click', () => {
        picker.value = '';
        picker.click();
      });
      picker.addEventListener('change', async () => {
        const file = picker.files && picker.files[0];
        picker.value = '';
        if (!file || busy) return;
        busy = true;
        upBtn.disabled = true;
        upStatus.textContent = '正在上传…';
        upStatus.classList.remove('err');
        try {
          const r = await uploadFile(file, false, (file.name && file.name.trim()) ? file.name : pastedName(file));
          uploaded = { path: r.path, name: r.name };
          upStatus.textContent = '已上传，可在下方选择标注或插入。';
          renderUploaded();
          await refreshStateNow().catch(handleBgError);
        } catch (err) {
          upStatus.textContent = '上传失败：' + (err && err.message ? err.message : '请稍后重试');
          upStatus.classList.add('err');
          toast('上传图片失败：' + (err && err.message ? err.message : '请稍后重试'), true);
        } finally {
          busy = false;
          upBtn.disabled = false;
        }
      });

      body.append(el('div', 'section-label', '从已有资料选择'));
      const imgs = filesAll.filter((f) => isImagePath(f.path));
      if (!imgs.length) {
        body.append(el('div', 'inline-empty', '资料中还没有图片。可以先上传，或在对话中让 AI 生成配图。'));
      } else {
        const grid = el('div', 'insert-grid');
        for (const f of imgs) {
          const card = el('article', 'insert-card');
          card.append(makeThumb(f));
          const info = el('div', 'insert-info');
          const nm = el('b', '', f.name || basename(f.path));
          nm.title = nm.textContent;
          info.append(nm);
          info.append(el('span', 'flag ' + (f.shared ? 'blue' : 'gray'), f.shared ? '共享' : '本手册'));
          const acts = el('div', 'insert-acts');
          const ann = btn('mini', 'pen', '标注');
          ann.addEventListener('click', () => { closeDialog(); openImageEditor(f.path); });
          const ins = btn('mini primary-soft', 'plus', '插入');
          ins.addEventListener('click', async () => {
            if (ins.disabled) return;
            ins.disabled = true;
            try { await insertFile(f, ch, tg); closeDialog(); } catch (err) { ins.disabled = false; }
          });
          acts.append(ann, ins);
          info.append(acts);
          card.append(info);
          grid.append(card);
        }
        body.append(grid);
      }

      const actions = el('div', 'dialog-actions');
      const closeB = btn('outline', '', '关闭');
      closeB.addEventListener('click', closeDialog);
      actions.append(closeB);
      body.append(actions);
    }, { type: 'insert', wide: true });
  }

  /* ---------- 创作简报 ---------- */
  function openBrief() {
    openDialog('创作简报', (body) => {
      const meta = el('div', 'brief-meta');
      const total = chapters.length;
      const done = chapters.filter((c) => isConfirmedStatus(c.status)).length;
      meta.append(el('span', 'chip', '主题：' + themeName(docTheme())));
      meta.append(el('span', 'chip', total ? '章节：' + done + ' / ' + total + ' 已确认' : '章节：尚无'));
      const rem = unresolvedQuestions().length;
      if (rem) meta.append(el('span', 'chip', '待确认：' + rem + ' 项'));
      body.append(meta);

      body.append(el('h3', 'dialog-sub', '目标、范围与写作要求'));
      const pre = el('pre', 'brief-text');
      pre.textContent = briefText.trim() ? briefText.trim() : '尚无简报内容。AI 会在对话中澄清需求后写入 brief.md。';
      body.append(pre);

      body.append(el('h3', 'dialog-sub', '关键参数'));
      const names = Object.keys(parameters || {});
      if (!names.length) {
        body.append(el('div', 'inline-empty', '尚未记录参数。提交参数问题后，生效值会立即更新并显示在这里。'));
      } else {
        const table = document.createElement('table');
        const thead = document.createElement('thead');
        const hr = document.createElement('tr');
        hr.append(el('th', '', '参数'), el('th', '', '生效值'));
        thead.append(hr);
        table.append(thead);
        const tbody = document.createElement('tbody');
        for (const name of names) {
          const p = parameters[name];
          const tr = document.createElement('tr');
          tr.append(el('td', '', name));
          const val = formatParamValue(name);
          tr.append(el('td', 'num', val || '（未设置）'));
          tbody.append(tr);
        }
        table.append(tbody);
        body.append(table);
      }

      body.append(el('h3', 'dialog-sub', '最近更新与交付版本'));
      const act = el('div', 'act-panel');
      act.append(buildActivityLists(false));
      body.append(act);

      const actions = el('div', 'dialog-actions');
      const closeB = btn('outline', '', '关闭');
      closeB.addEventListener('click', closeDialog);
      actions.append(closeB);
      body.append(actions);
    }, { type: 'brief' });
  }

  /* ---------- 交付说明 ---------- */
  function buildDeliveryPrompt() {
    const rem = unresolvedQuestions().length;
    const drafts = draftNotes().length;
    const pending = pendingAnswers().length;
    const base = '请按当前工作区中已确认的内容构建交付版 HTML。';
    if (rem || drafts || pending) {
      return base + '目前还有 ' + rem + ' 项待确认问题、' + drafts + ' 条批注草稿、' + pending + ' 项待 AI 处理事项；如需我先确认取舍，请先向我说明。';
    }
    return base;
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) { /* 尝试降级方案 */ }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.append(ta);
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (err) {
      return false;
    }
  }

  function openDelivery() {
    openDialog('构建与交付', (body) => {
      body.append(el('p', '', '工作台不直接生成成品；交付由对话中的 AI 完成。确认内容后，在对话里说明要交付的章节，AI 会构建独立的离线 HTML 文件夹或压缩包。'));

      const steps = el('ol', 'delivery-steps');
      [
        '核对「待确认」「批注」与本页进度，确认要交付的章节和主题（当前主题：' + themeName(docTheme()) + '）。',
        '在对话中发送「构建交付」；需要节选时说明章节，例如「交付第 3、5、8 章」——节选版沿用完整文档编号并标注「节选版」。',
        'AI 会检查跨章引用、缺失依赖和附件范围；成品写入独立交付目录，后续构建不会覆盖旧成品。'
      ].forEach((t) => steps.append(el('li', '', t)));
      body.append(steps);

      const total = chapters.length;
      const done = chapters.filter((c) => isConfirmedStatus(c.status)).length;
      const rem = unresolvedQuestions().length;
      const drafts = draftNotes().length;
      const pending = pendingAnswers().length;
      const status = el('div', 'delivery-status');
      status.textContent = '当前状态：' + done + ' / ' + total + ' 章已确认 · ' + rem + ' 项待确认 · ' + drafts + ' 条批注草稿 · ' + pending + ' 项待 AI 处理';
      body.append(status);
      if (rem || drafts || pending) {
        body.append(el('div', 'delivery-warn', '还有未处理事项。交付前建议先在对话中确认哪些纳入本次交付，或补充说明要保留的章节。'));
      }

      const prompt = buildDeliveryPrompt();
      const box = el('div', 'prompt-box');
      box.append(el('small', '', '可直接发送给 AI 的提示词'));
      box.append(el('span', 'prompt-text', prompt));
      body.append(box);

      const actions = el('div', 'dialog-actions');
      const copyB = btn('outline', 'copy', '复制提示词');
      copyB.addEventListener('click', async () => {
        const ok = await copyText(prompt);
        toast(ok ? '已复制提示词，可粘贴到对话中发送' : '复制失败，请手动选中提示词复制', !ok);
      });
      const closeB = btn('outline', '', '关闭');
      closeB.addEventListener('click', closeDialog);
      actions.append(copyB, closeB);
      body.append(actions);
    }, { type: 'delivery' });
  }

  /* ---------- 主题 ---------- */
  function openThemeDialog() {
    themeCards = new Map();
    themeStatusEl = null;
    openDialog('主题预览与请求', (body) => {
      body.append(el('p', 'note', '先在本地预览三种主题。点击「请求采用」会保存为作者请求，等待 AI 更新 document.json 后生效；交付版只保留最终选定的主题。'));
      const grid = el('div', 'theme-grid');
      for (const t of THEMES) {
        const card = el('article', 'theme-card');
        const sw = el('div', 'swatch ' + t.id);
        sw.setAttribute('aria-hidden', 'true');
        card.append(sw);
        const titleRow = el('div', 'theme-title');
        titleRow.append(el('b', '', t.name));
        const tag = el('span', 'tag');
        tag.hidden = true;
        titleRow.append(tag);
        card.append(titleRow);
        card.append(el('small', '', t.desc));

        const acts = el('div', 'theme-actions');
        const previewB = btn('outline', '', '预览');
        const adoptB = btn('primary', '', '请求采用');
        previewB.addEventListener('click', () => {
          themeOverride = t.id;
          updateThemeDialog();
          if ((themeOverride || docTheme()) !== currentPreviewTheme) reloadPreview();
        });
        adoptB.addEventListener('click', async () => {
          if (adoptB.disabled) return;
          adoptB.disabled = true;
          try {
            await api('/api/theme', { method: 'POST', body: JSON.stringify({ theme: t.id }) });
            requestedTheme = t.id;
            themeOverride = t.id;
            renderHeader();
            closeDialog();
            toast('已请求主题「' + t.name + '」，等待 AI 更新文档主题');
          } catch (err) {
            toast('主题请求失败：' + (err && err.message ? err.message : '请稍后重试'), true);
            updateThemeDialog();
          }
        });
        acts.append(previewB, adoptB);
        card.append(acts);
        themeCards.set(t.id, { card, tag, previewB, adoptB });
        grid.append(card);
      }
      body.append(grid);
      themeStatusEl = el('div', 'theme-status');
      body.append(themeStatusEl);
      updateThemeDialog();
    }, {
      type: 'theme',
      onClose: () => {
        themeOverride = requestedTheme || null;
        if ((themeOverride || docTheme()) !== currentPreviewTheme) reloadPreview();
        renderHeader();
      }
    });
  }

  function updateThemeDialog() {
    const docT = docTheme();
    const eff = themeOverride || docT;
    for (const t of THEMES) {
      const refs = themeCards.get(t.id);
      if (!refs) continue;
      const adopted = docT === t.id;
      const pending = requestedTheme === t.id && !adopted;
      const previewing = eff === t.id && !adopted && !pending;
      refs.card.classList.toggle('current', adopted);
      refs.card.classList.toggle('previewing', previewing);
      let tagText = '';
      let tagCls = 'tag';
      if (pending) { tagText = '已请求 · 等待 AI 应用'; tagCls += ' pending'; }
      else if (adopted) { tagText = '当前采用'; tagCls += ' current'; }
      else if (previewing) { tagText = '预览中'; }
      refs.tag.textContent = tagText;
      refs.tag.className = tagCls;
      refs.tag.hidden = !tagText;
      refs.previewB.disabled = (eff === t.id);
      refs.previewB.textContent = eff === t.id ? '预览中' : '预览';
      refs.adoptB.disabled = adopted || pending;
      refs.adoptB.textContent = adopted ? '已采用' : (pending ? '已请求' : '请求采用');
    }
    if (themeStatusEl) {
      if (requestedTheme && requestedTheme !== docT) {
        themeStatusEl.textContent = '已请求「' + themeName(requestedTheme) + '」，正在等待 AI 更新 document.json…当前仍显示预览效果，生效后自动同步。';
      } else if (eff !== docT) {
        themeStatusEl.textContent = '当前生效主题：' + themeName(docT) + ' · 正在本地预览：' + themeName(eff) + '（关闭对话框将恢复为生效主题）';
      } else {
        themeStatusEl.textContent = '当前生效主题：' + themeName(docT) + '。选择其他主题可先预览，再请求采用。';
      }
    }
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    // 顶部与工具栏
    const sideBtn = $('#sideBtn');
    if (sideBtn) sideBtn.addEventListener('click', () => {
      document.body.classList.toggle('showleft');
      document.body.classList.remove('showright');
    });
    const themeBtn = $('#themeBtn');
    if (themeBtn) themeBtn.addEventListener('click', openThemeDialog);
    const deliveryBtn = $('#deliveryBtn');
    if (deliveryBtn) deliveryBtn.addEventListener('click', openDelivery);
    const deliveryBtn2 = $('#deliveryBtn2');
    if (deliveryBtn2) deliveryBtn2.addEventListener('click', openDelivery);
    const previewBtn = $('#previewBtn');
    if (previewBtn) previewBtn.addEventListener('click', toggleQuiet);
    const reviewBtn = $('#reviewBtn');
    if (reviewBtn) reviewBtn.addEventListener('click', onReviewClick);
    const briefBtn = $('#briefBtn');
    if (briefBtn) briefBtn.addEventListener('click', openBrief);

    // 左侧
    const tabChapters = $('#tabChapters');
    if (tabChapters) tabChapters.addEventListener('click', () => setLeftTab('chapters'));
    const tabFiles = $('#tabFiles');
    if (tabFiles) tabFiles.addEventListener('click', () => setLeftTab('files'));
    const scopeDoc = $('#scopeDoc');
    if (scopeDoc) scopeDoc.addEventListener('click', () => setUploadScope(0));
    const scopeShared = $('#scopeShared');
    if (scopeShared) scopeShared.addEventListener('click', () => setUploadScope(1));
    const dropBtn = $('#dropBtn');
    if (dropBtn) {
      dropBtn.addEventListener('click', () => {
        filePickerEl.value = '';
        filePickerEl.click();
      });
      dropBtn.addEventListener('dragover', (e) => { e.preventDefault(); dropBtn.classList.add('hover'); });
      dropBtn.addEventListener('dragleave', () => dropBtn.classList.remove('hover'));
      dropBtn.addEventListener('drop', (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropBtn.classList.remove('hover');
        const files = e.dataTransfer && e.dataTransfer.files;
        if (files && files.length) handleUploads(files, { shared: uploadScope });
      });
    }
    if (filePickerEl) {
      filePickerEl.addEventListener('change', () => {
        const files = filePickerEl.files;
        if (files && files.length) handleUploads(files, { shared: uploadScope });
        filePickerEl.value = '';
      });
    }

    // 中间
    const markBtn = $('#markBtn');
    if (markBtn) markBtn.addEventListener('click', () => setMarking(!marking));
    const insertBtn = $('#insertBtn');
    if (insertBtn) insertBtn.addEventListener('click', openInsertDialog);

    // 右侧
    const rtabQuestions = $('#rtabQuestions');
    if (rtabQuestions) rtabQuestions.addEventListener('click', () => setRightTab('questions'));
    const rtabNotes = $('#rtabNotes');
    if (rtabNotes) rtabNotes.addEventListener('click', () => setRightTab('notes'));
    const rtabSent = $('#rtabSent');
    if (rtabSent) rtabSent.addEventListener('click', () => setRightTab('sent'));
    const submitBtn = $('#submitBtn');
    if (submitBtn) submitBtn.addEventListener('click', handleSubmit);

    // 警告条
    const alertRetry = $('#alertRetry');
    if (alertRetry) alertRetry.addEventListener('click', () => {
      refreshStateNow().then(() => {
        if (!frameReady) reloadPreview();
      }).catch(handleBgError);
    });
    const bootRetry = $('#bootRetry');
    if (bootRetry) bootRetry.addEventListener('click', () => {
      refreshStateNow().then(() => {
        reloadPreview();
      }).catch(handleBgError);
    });

    // 对话框
    if (dialog) {
      const dialogClose = $('#dialogClose');
      if (dialogClose) dialogClose.addEventListener('click', closeDialog);
      dialog.addEventListener('click', (e) => {
        if (e.target === dialog) closeDialog();
      });
      dialog.addEventListener('close', () => {
        const cb = dialogOnClose;
        dialogOnClose = null;
        activeDialog = null;
        themeCards = new Map();
        themeStatusEl = null;
        if (cb) {
          try { cb(); } catch (err) { /* 忽略关闭回调异常 */ }
        }
      });
    }

    // 预览消息与加载
    if (frame) {
      frame.addEventListener('load', onFrameLoad);
    }
    window.addEventListener('message', onPreviewMessage);

    // 键盘
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (dialog && dialog.open) return;
      if (marking) { setMarking(false); return; }
      if (document.body.classList.contains('quiet')) { toggleQuiet(); return; }
      if (document.body.classList.contains('showleft') || document.body.classList.contains('showright')) {
        document.body.classList.remove('showleft', 'showright');
      }
    });

    // 粘贴与拖放上传
    document.addEventListener('paste', (e) => {
      if (dialog && dialog.open) return;
      const t = e.target;
      if (t && t.closest && t.closest('input, textarea, [contenteditable="true"]')) return;
      const files = e.clipboardData && e.clipboardData.files;
      if (files && files.length) {
        e.preventDefault();
        handleUploads(files, { shared: uploadScope });
      }
    });
    document.addEventListener('dragover', (e) => {
      if (dialog && dialog.open) return;
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) e.preventDefault();
    });
    document.addEventListener('drop', (e) => {
      if (dialog && dialog.open) return;
      const files = e.dataTransfer && e.dataTransfer.files;
      if (files && files.length) {
        e.preventDefault();
        handleUploads(files, { shared: uploadScope });
      }
    });

    // 页面关闭前尽量落盘草稿
    window.addEventListener('pagehide', flushAllDraftsKeepalive);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') flushAllDraftsKeepalive();
    });
    window.addEventListener('online', () => {
      refreshStateNow().catch(handleBgError);
    });

    // 与图片标注组件的可选联动
    window.addEventListener('doc:refresh', (e) => {
      const detail = e && e.detail;
      refreshStateNow().catch(handleBgError).then(() => {
        if (!detail || detail.content !== false) reloadPreview();
      });
    });
    window.addEventListener('doc:content', () => queueContentRefresh());
  }

  /* ---------- 初始化 ---------- */
  async function init() {
    dialog = $('#dialog');
    dialogTitle = $('#dialogTitle');
    dialogBody = $('#dialogBody');
    frame = $('#previewFrame');
    filePickerEl = $('#filePicker');
    rightScrollEl = $('#rightScroll');

    bindEvents();
    setConn('connecting');
    renderAll();

    try {
      await refreshStateNow();
    } catch (err) {
      handleBgError(err);
    }

    reloadPreview();
    connectEvents();

    if (initialLoaded) {
      const rem = unresolvedQuestions().length;
      const dn = draftNotes().length;
      setRightTab(rem ? 'questions' : (dn ? 'notes' : (submissions.length ? 'sent' : 'questions')));
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
