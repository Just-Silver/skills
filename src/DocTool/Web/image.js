/* 工作台图片标注与脱敏：原生 JS、Canvas 与自注入样式；只访问同源 /api/*，不引用外部资源，不使用内联事件。 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  var STYLE_ID = 'doc-image-style';
  var MODAL_ID = 'doc-image-modal';
  var DEFAULT_COLOR = '#e5484d';
  var DEFAULT_REDACT_COLOR = '#111827';
  var COLORS = ['#e5484d', '#f08c00', '#2f6fed', '#0f9d76', '#7c4dff', '#111827', '#ffffff'];
  var TOOLS = [
    { id: 'select', label: '选择', title: '选择、移动或删除标注' },
    { id: 'rect', label: '矩形', title: '矩形框标注' },
    { id: 'ellipse', label: '椭圆', title: '椭圆框标注' },
    { id: 'arrow', label: '箭头', title: '箭头标注' },
    { id: 'line', label: '直线', title: '直线标注' },
    { id: 'pen', label: '画笔', title: '自由画笔标注' },
    { id: 'text', label: '文字', title: '文字标注' },
    { id: 'redact', label: '遮挡', title: '敏感区域遮挡（整图所有引用共用）' }
  ];
  var TYPE_LABELS = { rect: '矩形', ellipse: '椭圆', arrow: '箭头', line: '直线', pen: '画笔', text: '文字' };
  var STYLE_LABELS = { solid: '实心遮挡', mosaic: '马赛克', blur: '模糊' };
  var FONT_STACK = '"Microsoft YaHei", "PingFang SC", "Segoe UI", system-ui, sans-serif';

  var CSS = [
    '#doc-image-modal{position:fixed;inset:0;z-index:2147483200;display:flex;align-items:center;justify-content:center;padding:16px;font-family:"Microsoft YaHei UI","Microsoft YaHei","PingFang SC","Segoe UI",system-ui,sans-serif;font-size:14px;line-height:1.45;color:#17201e;text-align:left;}',
    '#doc-image-modal *,#doc-image-modal *::before,#doc-image-modal *::after{box-sizing:border-box;}',
    '#doc-image-modal [hidden]{display:none !important;}',
    '#doc-image-modal button,#doc-image-modal input,#doc-image-modal select{font-family:inherit;}',
    '#doc-image-modal .dim-backdrop{position:absolute;inset:0;background:rgba(9,24,22,.54);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px);}',
    '#doc-image-modal .dim-dialog{position:relative;z-index:1;display:flex;flex-direction:column;width:min(1240px,100%);height:min(880px,100%);max-height:100%;background:#fff;border-radius:16px;overflow:hidden;box-shadow:0 26px 80px rgba(5,24,21,.4),0 0 0 1px rgba(15,118,110,.14);outline:none;}',
    '#doc-image-modal .dim-header{display:flex;align-items:center;gap:14px;padding:13px 18px;border-bottom:1px solid #d9e2df;background:linear-gradient(180deg,#fbfdfc,#f5faf8);flex:0 0 auto;}',
    '#doc-image-modal .dim-head-main{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;min-width:0;flex:1;}',
    '#doc-image-modal .dim-badge{display:inline-flex;align-items:center;padding:2px 9px;border-radius:999px;background:#e1f1ec;color:#0f665f;font-size:11.5px;font-weight:700;letter-spacing:.04em;white-space:nowrap;}',
    '#doc-image-modal .dim-title{margin:0;font-size:17px;font-weight:650;letter-spacing:.01em;color:#132520;white-space:nowrap;}',
    '#doc-image-modal .dim-sub{flex-basis:100%;font-size:12.5px;color:#647571;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '#doc-image-modal .dim-close{flex:0 0 auto;width:34px;height:34px;border:0;border-radius:9px;background:transparent;color:#556763;font-size:24px;line-height:1;cursor:pointer;}',
    '#doc-image-modal .dim-close:hover:not(:disabled){background:#e7efec;color:#17201e;}',
    '#doc-image-modal .dim-close:disabled{opacity:.35;cursor:default;}',
    '#doc-image-modal .dim-notices{flex:0 0 auto;}',
    '#doc-image-modal .dim-slot:empty{display:none;}',
    '#doc-image-modal .dim-notice{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;padding:8px 18px;font-size:12.5px;line-height:1.55;border-bottom:1px solid transparent;}',
    '#doc-image-modal .dim-notice-info{background:#eff7f5;border-bottom-color:#c6e0d9;color:#1f4b45;}',
    '#doc-image-modal .dim-notice-success{background:#eef8f3;border-bottom-color:#bfe2d1;color:#145043;}',
    '#doc-image-modal .dim-notice-warn{background:#fff8e8;border-bottom-color:#f0d9a8;color:#6c4a10;}',
    '#doc-image-modal .dim-notice-error{background:#fdf0ee;border-bottom-color:#f1c3bd;color:#8e2a24;}',
    '#doc-image-modal .dim-notice > div{min-width:0;overflow-wrap:anywhere;}',
    '#doc-image-modal .dim-link-btn{appearance:none;border:1px solid currentColor;background:transparent;color:inherit;font:inherit;font-size:12px;font-weight:600;padding:3px 9px;border-radius:7px;cursor:pointer;white-space:nowrap;}',
    '#doc-image-modal .dim-link-btn:hover{background:rgba(255,255,255,.55);}',
    '#doc-image-modal .dim-content{flex:1;min-height:0;display:flex;flex-direction:column;}',
    '#doc-image-modal .dim-toolbar{display:flex;flex-wrap:wrap;align-items:center;gap:7px 9px;padding:8px 16px;border-bottom:1px solid #d9e2df;background:#fbfdfc;flex:0 0 auto;}',
    '#doc-image-modal .dim-group{display:flex;align-items:center;gap:3px;padding:3px;border-radius:10px;background:#edf3f1;}',
    '#doc-image-modal .dim-tool{appearance:none;border:0;background:transparent;color:#3a4946;font:inherit;font-size:12.5px;padding:5px 9px;border-radius:7px;cursor:pointer;white-space:nowrap;}',
    '#doc-image-modal .dim-tool:hover{background:rgba(255,255,255,.72);color:#17201e;}',
    '#doc-image-modal .dim-tool.is-active{background:#fff;color:#0f766e;font-weight:650;box-shadow:0 1px 2px rgba(15,35,30,.14),0 0 0 1px rgba(15,118,110,.2);}',
    '#doc-image-modal .dim-swatches{gap:5px;padding:4px 6px;}',
    '#doc-image-modal .dim-swatch{width:22px;height:22px;padding:0;border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px rgba(23,32,30,.25);cursor:pointer;}',
    '#doc-image-modal .dim-swatch.is-active{box-shadow:0 0 0 2px #0f766e;}',
    '#doc-image-modal .dim-inline{display:inline-flex;align-items:center;gap:6px;padding:0 4px;font-size:12px;color:#53615e;white-space:nowrap;}',
    '#doc-image-modal .dim-range{width:82px;accent-color:#0f766e;cursor:pointer;}',
    '#doc-image-modal .dim-range-value{min-width:22px;font-variant-numeric:tabular-nums;color:#263531;font-weight:600;text-align:right;}',
    '#doc-image-modal .dim-select{font:inherit;font-size:12.5px;padding:4px 6px;border-radius:7px;border:1px solid #cbd8d4;background:#fff;color:#17201e;}',
    '#doc-image-modal .dim-mini{appearance:none;border:0;background:transparent;color:#3a4946;font:inherit;font-size:12.5px;padding:5px 8px;border-radius:7px;cursor:pointer;white-space:nowrap;}',
    '#doc-image-modal .dim-mini:hover:not(:disabled){background:rgba(255,255,255,.78);color:#17201e;}',
    '#doc-image-modal .dim-mini:disabled{opacity:.38;cursor:default;}',
    '#doc-image-modal .dim-zoom-label{min-width:46px;text-align:center;font-size:12px;color:#53615e;font-variant-numeric:tabular-nums;}',
    '#doc-image-modal .dim-body{flex:1;min-height:0;display:flex;}',
    '#doc-image-modal .dim-pane{flex:1;min-width:0;min-height:0;display:flex;flex-direction:column;background:#edf2f0;}',
    '#doc-image-modal .dim-stage{flex:1;min-height:0;overflow:auto;padding:18px;background-color:#e9efec;background-image:radial-gradient(rgba(23,32,30,.07) 1px,transparent 1px);background-size:18px 18px;}',
    '#doc-image-modal .dim-wrap{position:relative;margin:0 auto;}',
    '#doc-image-modal .dim-canvas{display:block;border-radius:4px;background:#fff;box-shadow:0 10px 30px rgba(15,30,27,.18),0 0 0 1px rgba(23,32,30,.08);touch-action:none;user-select:none;-webkit-user-select:none;}',
    '#doc-image-modal .dim-text-input{position:absolute;z-index:3;margin:0;padding:3px 7px;border:1.5px solid #0f766e;border-radius:6px;background:#fff;color:#17201e;font-family:inherit;line-height:1.3;box-shadow:0 6px 18px rgba(15,30,27,.22);outline:none;}',
    '#doc-image-modal .dim-statusbar{display:flex;align-items:center;justify-content:space-between;gap:12px;min-height:42px;padding:6px 16px;border-top:1px solid #d9e2df;background:#fff;flex:0 0 auto;}',
    '#doc-image-modal .dim-hint{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;color:#5c6c68;}',
    '#doc-image-modal .dim-btn{appearance:none;flex:0 0 auto;font:inherit;font-size:13px;font-weight:550;padding:8px 13px;border-radius:9px;border:1px solid #cbd8d4;background:#fff;color:#263531;cursor:pointer;white-space:nowrap;transition:background .15s,border-color .15s;}',
    '#doc-image-modal .dim-btn:hover:not(:disabled){background:#f3f8f6;border-color:#b6c8c2;}',
    '#doc-image-modal .dim-btn:disabled{opacity:.55;cursor:default;}',
    '#doc-image-modal .dim-btn-primary{flex:1;background:#0f766e;border-color:#0f766e;color:#fff;font-weight:650;}',
    '#doc-image-modal .dim-btn-primary:hover:not(:disabled){background:#0c655e;border-color:#0c655e;}',
    '#doc-image-modal .dim-btn-small{padding:4px 10px;font-size:12px;border-radius:7px;}',
    '#doc-image-modal .dim-btn-danger{color:#a8322c;border-color:#e6c4c0;background:#fff;}',
    '#doc-image-modal .dim-btn-danger:hover:not(:disabled){background:#fdf0ee;border-color:#dba9a4;}',
    '#doc-image-modal .dim-side{flex:0 0 322px;width:322px;min-height:0;display:flex;flex-direction:column;border-left:1px solid #d9e2df;background:#fbfdfc;}',
    '#doc-image-modal .dim-side-scroll{flex:1;min-height:0;overflow:auto;padding:12px;display:flex;flex-direction:column;gap:10px;}',
    '#doc-image-modal .dim-card{background:#fff;border:1px solid #dde6e3;border-radius:12px;padding:11px 12px;box-shadow:0 1px 2px rgba(15,30,27,.03);}',
    '#doc-image-modal .dim-card-head{display:flex;align-items:center;gap:8px;margin-bottom:7px;}',
    '#doc-image-modal .dim-card-title{margin:0;flex:1;font-size:13px;font-weight:650;color:#1c2b28;}',
    '#doc-image-modal .dim-pill{display:inline-block;max-width:170px;padding:2px 7px;border-radius:999px;background:#eef4f2;color:#475753;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
    '#doc-image-modal .dim-pill-accent{background:#e2f2ee;color:#0f665f;}',
    '#doc-image-modal .dim-kv{display:flex;gap:8px;align-items:baseline;padding:2px 0;font-size:12px;}',
    '#doc-image-modal .dim-kv-k{flex:0 0 58px;color:#788984;}',
    '#doc-image-modal .dim-kv-v{flex:1;min-width:0;color:#2a3935;overflow-wrap:anywhere;}',
    '#doc-image-modal .is-mono{font-family:ui-monospace,"Cascadia Code",Consolas,monospace;font-size:11.5px;}',
    '#doc-image-modal .dim-list-head{display:flex;align-items:center;justify-content:space-between;margin:9px 0 4px;font-size:12px;font-weight:600;color:#3a4946;}',
    '#doc-image-modal .dim-count{padding:1px 7px;border-radius:999px;background:#eef4f2;color:#5f6f6b;font-size:11px;font-weight:600;}',
    '#doc-image-modal .dim-list{display:flex;flex-direction:column;gap:2px;max-height:190px;overflow:auto;margin:0 -3px;padding:0 3px;}',
    '#doc-image-modal .dim-row{display:flex;align-items:center;gap:4px;padding:2px 2px 2px 0;border-radius:8px;}',
    '#doc-image-modal .dim-row:hover{background:#f2f7f5;}',
    '#doc-image-modal .dim-row.is-selected{background:#e3f1ed;box-shadow:inset 0 0 0 1px rgba(15,118,110,.22);}',
    '#doc-image-modal .dim-row-main{flex:1;min-width:0;display:flex;align-items:baseline;gap:6px;padding:4px 6px;border:0;border-radius:7px;background:transparent;font:inherit;font-size:12px;color:#24332f;text-align:left;cursor:pointer;}',
    '#doc-image-modal .dim-row-type{flex:0 0 auto;font-size:11px;font-weight:650;color:#0f665f;}',
    '#doc-image-modal .dim-row-summary{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:11.5px;color:#5e6d69;}',
    '#doc-image-modal .dim-row-del{flex:0 0 auto;width:22px;height:22px;border:0;border-radius:6px;background:transparent;color:#8a9894;font-size:15px;line-height:1;cursor:pointer;}',
    '#doc-image-modal .dim-row-del:hover{background:#fbe9e7;color:#a8322c;}',
    '#doc-image-modal .dim-empty{margin:2px 0 0;font-size:12px;line-height:1.5;color:#84928e;}',
    '#doc-image-modal .dim-card-note{margin:-2px 0 6px;font-size:11.5px;line-height:1.45;color:#788984;}',
    '#doc-image-modal .dim-ref-list{display:flex;flex-direction:column;gap:6px;}',
    '#doc-image-modal .dim-ref-row{border:1px solid #e5ece9;border-radius:9px;padding:6px 8px;background:#fbfdfc;}',
    '#doc-image-modal .dim-ref-row.is-current{border-color:#b9ddd4;background:#f3fbf8;}',
    '#doc-image-modal .dim-ref-top{display:flex;align-items:center;gap:6px;font-size:12px;font-weight:600;color:#24332f;}',
    '#doc-image-modal .dim-ref-name{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '#doc-image-modal .dim-ref-id{margin-top:1px;font-size:11px;color:#6d7c78;overflow-wrap:anywhere;}',
    '#doc-image-modal .dim-ref-out{margin-top:1px;font-family:ui-monospace,"Cascadia Code",Consolas,monospace;font-size:10.5px;color:#84928e;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
    '#doc-image-modal .dim-side-footer{flex:0 0 auto;display:flex;flex-direction:column;gap:8px;padding:10px 12px 12px;border-top:1px solid #d9e2df;background:#fff;}',
    '#doc-image-modal .dim-dirty{min-height:16px;font-size:11.5px;color:#6e7c78;}',
    '#doc-image-modal .dim-dirty.is-dirty{color:#9a5b12;font-weight:600;}',
    '#doc-image-modal .dim-actions{display:flex;align-items:stretch;gap:8px;}',
    '#doc-image-modal .dim-foot-hint{margin:0;font-size:11px;line-height:1.5;color:#84928e;}',
    '#doc-image-modal .dim-state{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:32px;text-align:center;}',
    '#doc-image-modal .dim-spinner{width:34px;height:34px;border-radius:50%;border:3px solid #d7e3df;border-top-color:#0f766e;animation:dim-spin .8s linear infinite;}',
    '@keyframes dim-spin{to{transform:rotate(360deg);}}',
    '#doc-image-modal .dim-state-icon{width:44px;height:44px;border-radius:50%;display:flex;align-items:center;justify-content:center;background:#fdeceb;color:#a8322c;font-size:22px;font-weight:700;}',
    '#doc-image-modal .dim-state-title{margin:0;font-size:16px;color:#1c2b28;}',
    '#doc-image-modal .dim-state-msg{margin:0;max-width:560px;font-size:13px;line-height:1.6;color:#5e6d69;overflow-wrap:anywhere;}',
    '#doc-image-modal .dim-state-actions{display:flex;gap:8px;margin-top:6px;}',
    '#doc-image-modal button:focus-visible,#doc-image-modal input:focus-visible,#doc-image-modal select:focus-visible{outline:2px solid #0f766e;outline-offset:2px;}',
    '@media (max-width:900px){#doc-image-modal{padding:0;}#doc-image-modal .dim-dialog{width:100%;height:100%;border-radius:0;}#doc-image-modal .dim-body{flex-direction:column;}#doc-image-modal .dim-side{width:100%;flex:0 0 auto;max-height:44%;border-left:0;border-top:1px solid #d9e2df;}#doc-image-modal .dim-pane{min-height:280px;}#doc-image-modal .dim-header{padding:11px 14px;}#doc-image-modal .dim-toolbar{padding:7px 12px;}#doc-image-modal .dim-notice{padding:7px 14px;}#doc-image-modal .dim-statusbar{padding:6px 12px;}}',
    '@media (prefers-reduced-motion:reduce){#doc-image-modal .dim-spinner{animation-duration:2.5s;}#doc-image-modal *{transition:none !important;}}'
  ].join('\n');

  injectStyles();

  // ---------- 基础工具 ----------

  var uidSeq = 0;

  function injectStyles() {
    if (document.getElementById(STYLE_ID)) return;
    var style = document.createElement('style');
    style.id = STYLE_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function el(tag, opts, children) {
    var node = document.createElement(tag);
    opts = opts || {};
    if (opts.cls) node.className = opts.cls;
    if (opts.text != null) node.textContent = String(opts.text);
    if (opts.attrs) {
      Object.keys(opts.attrs).forEach(function (key) {
        var value = opts.attrs[key];
        if (value === false || value == null) return;
        node.setAttribute(key, value === true ? '' : String(value));
      });
    }
    (children || []).forEach(function (child) {
      if (child == null) return;
      node.appendChild(typeof child === 'object' && child.nodeType ? child : document.createTextNode(String(child)));
    });
    return node;
  }

  function clamp(n, lo, hi) { return Math.min(hi, Math.max(lo, n)); }

  function toNum(value, fallback) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
    if (typeof value === 'string' && value.trim() !== '') {
      var n = Number(value);
      if (Number.isFinite(n)) return n;
    }
    return fallback;
  }

  function round2(n) { return Math.round(n * 100) / 100; }

  function normalizeColor(value, fallback) {
    if (typeof value !== 'string') return fallback;
    var s = value.trim();
    if (/^#[0-9a-fA-F]{3}$/.test(s)) {
      s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
    }
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase();
    return fallback;
  }

  function colorLuminance(hex) {
    var r = parseInt(hex.slice(1, 3), 16) / 255;
    var g = parseInt(hex.slice(3, 5), 16) / 255;
    var b = parseInt(hex.slice(5, 7), 16) / 255;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  function casingColor(hex) {
    return colorLuminance(hex) > 0.75 ? 'rgba(17,24,39,.55)' : 'rgba(255,255,255,.92)';
  }

  function uid(prefix) {
    uidSeq += 1;
    var part = '';
    try {
      if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
        var arr = new Uint32Array(1);
        window.crypto.getRandomValues(arr);
        part = arr[0].toString(36);
      }
    } catch (e) { /* 使用时间与计数回退 */ }
    if (!part) part = Math.random().toString(36).slice(2);
    return prefix + '-' + part.slice(0, 7) + uidSeq.toString(36);
  }

  function fnv1a32(str) {
    var h = 0x811c9dc5;
    for (var i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return h >>> 0;
  }

  function sanitizeIdentPart(value) {
    var s = String(value == null ? '' : value).trim().replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
    return s || 'x';
  }

  function hex8(n) {
    var s = (n >>> 0).toString(16);
    while (s.length < 8) s = '0' + s;
    return s;
  }

  function pathDigest(path) {
    var text = String(path == null ? '' : path);
    return hex8(fnv1a32('doc-image-path-1\u0000' + text)) + hex8(fnv1a32('doc-image-path-2\u0000' + text));
  }

  function makeRefId(chapter, target, imagePath) {
    var chapterRaw = String(chapter == null ? '' : chapter).trim();
    var targetRaw = String(target == null ? '' : target).trim();
    var c = sanitizeIdentPart(chapterRaw || 'doc');
    var t = targetRaw ? sanitizeIdentPart(targetRaw) : 'img';
    var suffix = '_' + pathDigest(imagePath);
    var prefix = c + '_' + t;
    if (!/^[A-Za-z]/.test(prefix)) prefix = 'ref_' + prefix;
    var budget = 64 - suffix.length;
    if (prefix.length > budget) prefix = prefix.slice(0, budget).replace(/[_-]+$/g, '');
    if (!prefix) prefix = 'ref';
    return prefix + suffix;
  }

  function uniqueIdWithSuffix(base, used, maxLen) {
    var id = base;
    var n = 2;
    while (used.has(id)) {
      var suffix = '_' + n;
      n += 1;
      id = base.slice(0, Math.max(1, maxLen - suffix.length)) + suffix;
    }
    used.add(id);
    return id;
  }

  function outputPath(refId) { return 'assets/marked-' + refId + '.png'; }

  function digestText(text) {
    var a = fnv1a32(text).toString(16);
    var b = fnv1a32('doc-image\u0000' + text).toString(16);
    while (a.length < 8) a = '0' + a;
    while (b.length < 8) b = '0' + b;
    return a + b;
  }

  function stableStringify(value) {
    if (value === null || typeof value !== 'object') {
      return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
      return '[' + value.map(function (item) { return stableStringify(item); }).join(',') + ']';
    }
    var keys = Object.keys(value).sort();
    return '{' + keys.map(function (key) {
      return JSON.stringify(key) + ':' + stableStringify(value[key]);
    }).join(',') + '}';
  }

  function clone(value) { return JSON.parse(JSON.stringify(value)); }

  // ---------- 标注模型 ----------

  function normalizeId(rawId, prefix, used) {
    var id = typeof rawId === 'string' ? rawId.trim() : '';
    if (!id || used.has(id)) {
      do { id = uid(prefix); } while (used.has(id));
    }
    used.add(id);
    return id;
  }

  function normalizeRefId(rawId, chapter, target, used, imagePath) {
    var id = '';
    if (typeof rawId === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(rawId.trim())) {
      id = rawId.trim();
    }
    if (!id) id = (chapter || target) ? makeRefId(chapter, target, imagePath) : makeRefId('ref', rawId || 'item', imagePath);
    return uniqueIdWithSuffix(id, used, 64);
  }

  function pointsFrom(raw) {
    var pts = [];
    if (!Array.isArray(raw)) return pts;
    for (var i = 0; i < raw.length; i += 1) {
      var p = raw[i];
      var px;
      var py;
      if (Array.isArray(p)) { px = toNum(p[0], NaN); py = toNum(p[1], NaN); }
      else if (p && typeof p === 'object') { px = toNum(p.x, NaN); py = toNum(p.y, NaN); }
      else continue;
      if (Number.isFinite(px) && Number.isFinite(py)) pts.push([px, py]);
    }
    return pts;
  }

  function normalizeAnnotation(raw, sx, sy, su, used) {
    if (!raw || typeof raw !== 'object') return null;
    var type = String(raw.type || '').trim().toLowerCase();
    var aliases = { rectangle: 'rect', box: 'rect', circle: 'ellipse', oval: 'ellipse', path: 'pen', freehand: 'pen', brush: 'pen', label: 'text' };
    type = aliases[type] || type;
    if (['rect', 'ellipse', 'arrow', 'line', 'pen', 'text'].indexOf(type) < 0) return null;
    var id = normalizeId(raw.id, 'an', used);
    var color = normalizeColor(raw.color, DEFAULT_COLOR);
    var width = clamp(toNum(raw.width, 5) * su, 1, 40);

    if (type === 'rect' || type === 'ellipse') {
      var x = toNum(raw.x, NaN);
      var y = toNum(raw.y, NaN);
      var w = toNum(raw.w, NaN);
      var h = toNum(raw.h, NaN);
      if (![x, y, w, h].every(Number.isFinite)) return null;
      x *= sx; y *= sy; w *= sx; h *= sy;
      if (w < 0) { x += w; w = -w; }
      if (h < 0) { y += h; h = -h; }
      if (w < 0.5 || h < 0.5) return null;
      return { id: id, type: type, x: x, y: y, w: w, h: h, color: color, width: width };
    }
    if (type === 'line' || type === 'arrow') {
      var x1 = toNum(raw.x1, NaN);
      var y1 = toNum(raw.y1, NaN);
      var x2 = toNum(raw.x2, NaN);
      var y2 = toNum(raw.y2, NaN);
      if (![x1, y1, x2, y2].every(Number.isFinite)) return null;
      return { id: id, type: type, x1: x1 * sx, y1: y1 * sy, x2: x2 * sx, y2: y2 * sy, color: color, width: width };
    }
    if (type === 'pen') {
      var pts = pointsFrom(raw.points);
      if (pts.length < 2) return null;
      return {
        id: id, type: 'pen',
        points: pts.map(function (p) { return [p[0] * sx, p[1] * sy]; }),
        color: color, width: width
      };
    }
    if (type === 'text') {
      var tx = toNum(raw.x, NaN);
      var ty = toNum(raw.y, NaN);
      var text = typeof raw.text === 'string' ? raw.text : '';
      if (!Number.isFinite(tx) || !Number.isFinite(ty) || !text.trim()) return null;
      var fontSize = clamp(toNum(raw.fontSize, toNum(raw.width, 5) * 4) * su, 8, 400);
      return { id: id, type: 'text', x: tx * sx, y: ty * sy, text: text, color: color, width: width, fontSize: fontSize };
    }
    return null;
  }

  function normalizeRedaction(raw, sx, sy, su, used) {
    if (!raw || typeof raw !== 'object') return null;
    var shape = String(raw.shape || raw.type || 'rect').trim().toLowerCase();
    var shapeAliases = { box: 'rect', rectangle: 'rect', circle: 'ellipse', oval: 'ellipse', poly: 'polygon' };
    shape = shapeAliases[shape] || shape;
    if (['rect', 'ellipse', 'polygon'].indexOf(shape) < 0) return null;
    var style = String(raw.style || raw.mode || 'solid').trim().toLowerCase();
    var styleAliases = { pixelate: 'mosaic', pixel: 'mosaic', black: 'solid', fill: 'solid', bar: 'solid', opaque: 'solid', solid: 'solid', mosaic: 'mosaic', blur: 'blur' };
    style = styleAliases[style] || 'solid';
    var id = normalizeId(raw.id, 'rd', used);
    var out = { id: id, shape: shape, style: style };

    if (shape === 'rect' || shape === 'ellipse') {
      var x = toNum(raw.x, NaN);
      var y = toNum(raw.y, NaN);
      var w = toNum(raw.w, NaN);
      var h = toNum(raw.h, NaN);
      if (![x, y, w, h].every(Number.isFinite)) return null;
      x *= sx; y *= sy; w *= sx; h *= sy;
      if (w < 0) { x += w; w = -w; }
      if (h < 0) { y += h; h = -h; }
      if (w < 0.5 || h < 0.5) return null;
      out.x = x; out.y = y; out.w = w; out.h = h;
    } else {
      var pts = pointsFrom(raw.points);
      if (pts.length < 3) return null;
      out.points = pts.map(function (p) { return [p[0] * sx, p[1] * sy]; });
    }

    if (style === 'solid') {
      out.color = normalizeColor(raw.color, DEFAULT_REDACT_COLOR);
    } else if (style === 'mosaic') {
      var block = toNum(raw.block, NaN);
      if (Number.isFinite(block) && block > 0) out.block = clamp(block * su, 4, 200);
    } else if (style === 'blur') {
      var radius = toNum(raw.radius, NaN);
      if (Number.isFinite(radius) && radius > 0) out.radius = clamp(radius * su, 4, 120);
    }
    return out;
  }

  function normalizeRef(raw, sx, sy, su, usedRefs, imagePath) {
    if (!raw || typeof raw !== 'object') return null;
    var chapter = typeof raw.chapter === 'string' ? raw.chapter.trim() : '';
    var target = typeof raw.target === 'string' ? raw.target.trim() : '';
    var id = normalizeRefId(raw.id, chapter, target, usedRefs, imagePath);
    var annotations = [];
    var usedAnn = new Set();
    if (Array.isArray(raw.annotations)) {
      raw.annotations.forEach(function (a) {
        var na = normalizeAnnotation(a, sx, sy, su, usedAnn);
        if (na) annotations.push(na);
      });
    } else if (raw.annotations && typeof raw.annotations === 'object') {
      Object.keys(raw.annotations).forEach(function (key) {
        var a = raw.annotations[key];
        if (!a || typeof a !== 'object') return;
        if (!a.id) a = Object.assign({ id: key }, a);
        var na = normalizeAnnotation(a, sx, sy, su, usedAnn);
        if (na) annotations.push(na);
      });
    }
    var ref = { id: id, chapter: chapter, target: target, output: outputPath(id), annotations: annotations };
    return ref;
  }

  function normalizeModel(raw, imgW, imgH, imagePath) {
    var obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    var srcW = toNum(obj.width, NaN);
    var srcH = toNum(obj.height, NaN);
    if (!Number.isFinite(srcW) || srcW <= 0) srcW = imgW;
    if (!Number.isFinite(srcH) || srcH <= 0) srcH = imgH;
    var sx = imgW / srcW;
    var sy = imgH / srcH;
    var su = Math.min(sx, sy);
    if (!Number.isFinite(su) || su <= 0) su = 1;

    var out = {
      schemaVersion: 1,
      path: typeof obj.path === 'string' ? obj.path : '',
      width: imgW,
      height: imgH,
      appliedRequest: typeof obj.appliedRequest === 'string' ? obj.appliedRequest : '',
      refs: [],
      redactions: []
    };

    var redList = [];
    if (Array.isArray(obj.redactions)) redList = obj.redactions.slice();
    else if (obj.redactions && typeof obj.redactions === 'object') {
      Object.keys(obj.redactions).forEach(function (key) {
        var r = obj.redactions[key];
        if (!r || typeof r !== 'object') return;
        redList.push(Object.prototype.hasOwnProperty.call(r, 'id') ? r : Object.assign({ id: key }, r));
      });
    }
    var usedRed = new Set();
    redList.forEach(function (item) {
      var r = normalizeRedaction(item, sx, sy, su, usedRed);
      if (r) out.redactions.push(r);
    });

    var refList = [];
    if (Array.isArray(obj.refs)) refList = obj.refs.slice();
    else if (obj.refs && typeof obj.refs === 'object') {
      Object.keys(obj.refs).forEach(function (key) {
        var r = obj.refs[key];
        if (!r || typeof r !== 'object') return;
        var item = Object.assign({}, r);
        if (!item.id) item.id = key;
        if ((!item.chapter || !item.target) && key.indexOf('/') >= 0) {
          var slash = key.indexOf('/');
          if (!item.chapter) item.chapter = key.slice(0, slash);
          if (!item.target) item.target = key.slice(slash + 1);
        }
        refList.push(item);
      });
    }
    var usedRefs = new Set();
    refList.forEach(function (item) {
      var r = normalizeRef(item, sx, sy, su, usedRefs, imagePath);
      if (r) out.refs.push(r);
    });

    return out;
  }

  function isModelMeaningful(model) {
    return !!(model && (model.redactions.length > 0 || model.refs.length > 0));
  }

  function mergeModel(base, req, imagePath) {
    var redIndex = new Map();
    base.redactions.forEach(function (r, i) { redIndex.set(r.id, i); });
    req.redactions.forEach(function (r) {
      if (redIndex.has(r.id)) base.redactions[redIndex.get(r.id)] = r;
      else { redIndex.set(r.id, base.redactions.length); base.redactions.push(r); }
    });

    req.refs.forEach(function (rr) {
      var idx = -1;
      if (rr.chapter && rr.target) {
        idx = base.refs.findIndex(function (x) { return x.chapter === rr.chapter && x.target === rr.target; });
      }
      if (idx < 0) {
        var byId = base.refs.findIndex(function (x) { return x.id === rr.id; });
        if (byId >= 0) {
          var candidate = base.refs[byId];
          var chapterClash = rr.chapter && candidate.chapter && rr.chapter !== candidate.chapter;
          var targetClash = rr.target && candidate.target && rr.target !== candidate.target;
          if (!chapterClash && !targetClash) idx = byId;
        }
      }
      if (idx < 0) {
        var used = new Set(base.refs.map(function (x) { return x.id; }));
        var stem = makeRefId(rr.chapter || 'ref', rr.target || rr.id || 'item', imagePath);
        var freshId = uniqueIdWithSuffix(stem, used, 64);
        base.refs.push(Object.assign({}, rr, { id: freshId, output: outputPath(freshId) }));
        return;
      }
      var ex = base.refs[idx];
      if (!ex.chapter && rr.chapter) ex.chapter = rr.chapter;
      if (!ex.target && rr.target) ex.target = rr.target;
      ex.output = outputPath(ex.id);
      var annIndex = new Map();
      ex.annotations.forEach(function (a, i) { annIndex.set(a.id, i); });
      rr.annotations.forEach(function (a) {
        if (annIndex.has(a.id)) ex.annotations[annIndex.get(a.id)] = a;
        else { annIndex.set(a.id, ex.annotations.length); ex.annotations.push(a); }
      });
    });
    return base;
  }

  function parseModelResponse(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { model: {}, request: null };
    if (raw.model && typeof raw.model === 'object' && !Array.isArray(raw.model)) {
      var innerReq = raw.request != null ? raw.request : raw.model.request;
      return {
        model: raw.model,
        request: innerReq && typeof innerReq === 'object' && !Array.isArray(innerReq) ? innerReq : null
      };
    }
    var request = null;
    if (raw.request && typeof raw.request === 'object' && !Array.isArray(raw.request)) request = raw.request;
    var model = {};
    Object.keys(raw).forEach(function (key) {
      if (key !== 'request') model[key] = raw[key];
    });
    return { model: model, request: request };
  }

  function makeRefObject(chapter, target, annotations, imagePath) {
    var id = makeRefId(chapter, target, imagePath);
    return { id: id, chapter: chapter, target: target, output: outputPath(id), annotations: annotations || [] };
  }

  // ---------- 几何、命中与绘制 ----------

  var measureCanvas = null;

  function measureCtx() {
    if (!measureCanvas) measureCanvas = document.createElement('canvas');
    return measureCanvas.getContext('2d');
  }

  function textMetrics(a) {
    var lines = String(a.text == null ? '' : a.text).split(/\r?\n/);
    var fontSize = clamp(toNum(a.fontSize, 24), 8, 400);
    var lineHeight = fontSize * 1.28;
    var padX = Math.max(6, fontSize * 0.36);
    var padY = Math.max(4, fontSize * 0.24);
    var m = measureCtx();
    m.font = '600 ' + fontSize + 'px ' + FONT_STACK;
    var maxW = 0;
    for (var i = 0; i < lines.length; i += 1) {
      maxW = Math.max(maxW, m.measureText(lines[i] || ' ').width);
    }
    return {
      lines: lines,
      fontSize: fontSize,
      lineHeight: lineHeight,
      padX: padX,
      padY: padY,
      w: maxW + padX * 2,
      h: lines.length * lineHeight + padY * 2
    };
  }

  function itemBBox(item) {
    if (!item) return { x: 0, y: 0, w: 0, h: 0 };
    if (item.type === 'text') {
      var tm = textMetrics(item);
      return { x: item.x, y: item.y, w: tm.w, h: tm.h };
    }
    if (item.type === 'line' || item.type === 'arrow') {
      return {
        x: Math.min(item.x1, item.x2),
        y: Math.min(item.y1, item.y2),
        w: Math.abs(item.x2 - item.x1),
        h: Math.abs(item.y2 - item.y1)
      };
    }
    if ((item.type === 'pen' || item.shape === 'polygon') && Array.isArray(item.points)) {
      var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      item.points.forEach(function (p) {
        if (p[0] < minX) minX = p[0];
        if (p[1] < minY) minY = p[1];
        if (p[0] > maxX) maxX = p[0];
        if (p[1] > maxY) maxY = p[1];
      });
      if (!Number.isFinite(minX)) return { x: 0, y: 0, w: 0, h: 0 };
      return { x: minX, y: minY, w: Math.max(0, maxX - minX), h: Math.max(0, maxY - minY) };
    }
    return { x: item.x, y: item.y, w: Math.abs(item.w), h: Math.abs(item.h) };
  }

  function applyShapePath(ctx, r) {
    ctx.beginPath();
    if (r.shape === 'ellipse') {
      var rx = Math.max(0.01, Math.abs(r.w) / 2);
      var ry = Math.max(0.01, Math.abs(r.h) / 2);
      ctx.ellipse(r.x + Math.abs(r.w) / 2, r.y + Math.abs(r.h) / 2, rx, ry, 0, 0, Math.PI * 2);
    } else if (r.shape === 'polygon' && Array.isArray(r.points) && r.points.length >= 3) {
      ctx.moveTo(r.points[0][0], r.points[0][1]);
      for (var i = 1; i < r.points.length; i += 1) ctx.lineTo(r.points[i][0], r.points[i][1]);
      ctx.closePath();
    } else {
      ctx.rect(r.x, r.y, Math.abs(r.w), Math.abs(r.h));
    }
  }

  function clampedBox(r, W, H) {
    var bb = itemBBox(r);
    var x0 = clamp(bb.x, 0, W);
    var y0 = clamp(bb.y, 0, H);
    var x1 = clamp(bb.x + bb.w, 0, W);
    var y1 = clamp(bb.y + bb.h, 0, H);
    return { x: x0, y: y0, w: Math.max(0, x1 - x0), h: Math.max(0, y1 - y0) };
  }

  function drawMosaic(ctx, r, img, W, H) {
    var bb = clampedBox(r, W, H);
    if (bb.w < 0.5 || bb.h < 0.5) return;
    var block = toNum(r.block, NaN);
    if (!Number.isFinite(block) || block <= 0) {
      block = Math.max(10, Math.min(40, Math.round(Math.min(bb.w, bb.h) / 3) || 12));
    }
    block = clamp(block, 4, 200);
    var cols = Math.max(1, Math.round(bb.w / block));
    var rows = Math.max(1, Math.round(bb.h / block));
    var tmp = document.createElement('canvas');
    tmp.width = cols;
    tmp.height = rows;
    var tctx = tmp.getContext('2d');
    tctx.imageSmoothingEnabled = true;
    tctx.drawImage(img, bb.x, bb.y, bb.w, bb.h, 0, 0, cols, rows);
    ctx.save();
    applyShapePath(ctx, r);
    ctx.clip();
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(tmp, 0, 0, cols, rows, bb.x, bb.y, bb.w, bb.h);
    ctx.restore();
  }

  function drawBlur(ctx, r, img, W, H) {
    var bb = clampedBox(r, W, H);
    if (bb.w < 0.5 || bb.h < 0.5) return;
    var radius = toNum(r.radius, NaN);
    if (!Number.isFinite(radius) || radius <= 0) {
      radius = Math.max(10, Math.min(60, Math.round(Math.min(bb.w, bb.h) / 3) || 12));
    }
    radius = clamp(radius, 4, 120);
    var pad = Math.ceil(radius * 2);
    var sx = Math.max(0, bb.x - pad);
    var sy = Math.max(0, bb.y - pad);
    var ex = Math.min(W, bb.x + bb.w + pad);
    var ey = Math.min(H, bb.y + bb.h + pad);
    ctx.save();
    applyShapePath(ctx, r);
    ctx.clip();
    ctx.filter = 'blur(' + radius + 'px)';
    ctx.drawImage(img, sx, sy, ex - sx, ey - sy, sx, sy, ex - sx, ey - sy);
    ctx.restore();
  }

  function drawRedaction(ctx, r, img, W, H) {
    if (!r) return;
    var style = r.style === 'mosaic' || r.style === 'blur' ? r.style : 'solid';
    if (style === 'mosaic') { drawMosaic(ctx, r, img, W, H); return; }
    if (style === 'blur') {
      if (typeof ctx.filter === 'string') { drawBlur(ctx, r, img, W, H); return; }
      drawMosaic(ctx, r, img, W, H);
      return;
    }
    var color = normalizeColor(r.color, DEFAULT_REDACT_COLOR);
    ctx.save();
    ctx.globalAlpha = 1;
    applyShapePath(ctx, r);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  function strokeBuiltPath(ctx, build, lw, color, casing) {
    ctx.beginPath();
    if (build() === false) return;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = casing;
    ctx.lineWidth = lw + Math.max(2.5, lw * 0.75);
    ctx.stroke();
    ctx.beginPath();
    if (build() === false) return;
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.stroke();
  }

  function tracePen(ctx, points) {
    if (!Array.isArray(points) || points.length < 2) return false;
    ctx.moveTo(points[0][0], points[0][1]);
    if (points.length === 2) {
      ctx.lineTo(points[1][0], points[1][1]);
      return true;
    }
    for (var i = 1; i < points.length - 1; i += 1) {
      var p = points[i];
      var n = points[i + 1];
      ctx.quadraticCurveTo(p[0], p[1], (p[0] + n[0]) / 2, (p[1] + n[1]) / 2);
    }
    var last = points[points.length - 1];
    ctx.lineTo(last[0], last[1]);
    return true;
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    var rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.lineTo(x + w - rr, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
    ctx.lineTo(x + w, y + h - rr);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
    ctx.lineTo(x + rr, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
    ctx.lineTo(x, y + rr);
    ctx.quadraticCurveTo(x, y, x + rr, y);
    ctx.closePath();
  }

  function drawAnnotation(ctx, a) {
    if (!a) return;
    var color = normalizeColor(a.color, DEFAULT_COLOR);
    var lw = clamp(toNum(a.width, 5), 1, 40);
    var casing = casingColor(color);
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (a.type === 'rect') {
      strokeBuiltPath(ctx, function () { ctx.rect(a.x, a.y, a.w, a.h); }, lw, color, casing);
    } else if (a.type === 'ellipse') {
      strokeBuiltPath(ctx, function () {
        var rx = Math.max(0.01, a.w / 2);
        var ry = Math.max(0.01, a.h / 2);
        ctx.ellipse(a.x + rx, a.y + ry, rx, ry, 0, 0, Math.PI * 2);
      }, lw, color, casing);
    } else if (a.type === 'line') {
      strokeBuiltPath(ctx, function () {
        ctx.moveTo(a.x1, a.y1);
        ctx.lineTo(a.x2, a.y2);
      }, lw, color, casing);
    } else if (a.type === 'arrow') {
      var dx = a.x2 - a.x1;
      var dy = a.y2 - a.y1;
      var len = Math.hypot(dx, dy);
      if (len >= 0.5) {
        var ux = dx / len;
        var uy = dy / len;
        var hl = Math.min(len * 0.75, Math.max(12, lw * 3.2));
        var hw = Math.max(6, lw * 1.9);
        var bx = a.x2 - ux * hl;
        var by = a.y2 - uy * hl;
        strokeBuiltPath(ctx, function () {
          ctx.moveTo(a.x1, a.y1);
          ctx.lineTo(bx, by);
        }, lw, color, casing);
        var p1x = bx - uy * hw;
        var p1y = by + ux * hw;
        var p2x = bx + uy * hw;
        var p2y = by - ux * hw;
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(a.x2, a.y2);
        ctx.lineTo(p1x, p1y);
        ctx.lineTo(p2x, p2y);
        ctx.closePath();
        ctx.lineJoin = 'round';
        ctx.strokeStyle = casing;
        ctx.lineWidth = Math.max(2.5, lw * 0.75);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fill();
        ctx.restore();
      }
    } else if (a.type === 'pen') {
      strokeBuiltPath(ctx, function () { return tracePen(ctx, a.points); }, lw, color, casing);
    } else if (a.type === 'text') {
      var tm = textMetrics(a);
      var light = colorLuminance(color) > 0.72;
      var textColor = light ? '#17201e' : color;
      var borderColor = light ? '#17201e' : color;
      var radius = Math.min(10, tm.fontSize * 0.35);
      ctx.save();
      roundRectPath(ctx, a.x, a.y, tm.w, tm.h, radius);
      ctx.fillStyle = 'rgba(255,255,255,.94)';
      ctx.fill();
      ctx.lineWidth = clamp(lw * 0.35, 1.25, 3);
      ctx.strokeStyle = borderColor;
      ctx.stroke();
      ctx.font = '600 ' + tm.fontSize + 'px ' + FONT_STACK;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = textColor;
      for (var i = 0; i < tm.lines.length; i += 1) {
        ctx.fillText(tm.lines[i], a.x + tm.padX, a.y + tm.padY + tm.lineHeight * (i + 0.5));
      }
      ctx.restore();
    }
    ctx.restore();
  }

  function distanceToSegment(px, py, x1, y1, x2, y2) {
    var dx = x2 - x1;
    var dy = y2 - y1;
    var lenSq = dx * dx + dy * dy;
    if (lenSq < 1e-9) return Math.hypot(px - x1, py - y1);
    var t = clamp(((px - x1) * dx + (py - y1) * dy) / lenSq, 0, 1);
    return Math.hypot(px - (x1 + dx * t), py - (y1 + dy * t));
  }

  function pointInPolygon(x, y, pts) {
    var inside = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
      var xi = pts[i][0], yi = pts[i][1];
      var xj = pts[j][0], yj = pts[j][1];
      if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / ((yj - yi) || 1e-12) + xi)) inside = !inside;
    }
    return inside;
  }

  function hitTestItem(item, x, y, tol) {
    if (!item) return false;
    if (item.type === 'line' || item.type === 'arrow') {
      var lw = Math.max(tol, toNum(item.width, 5) / 2 + tol * 0.25);
      return distanceToSegment(x, y, item.x1, item.y1, item.x2, item.y2) <= lw;
    }
    if (item.type === 'pen') {
      var pts = item.points || [];
      var pw = Math.max(tol, toNum(item.width, 5) / 2 + tol * 0.25);
      for (var i = 0; i < pts.length - 1; i += 1) {
        if (distanceToSegment(x, y, pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]) <= pw) return true;
      }
      return false;
    }
    if (item.shape === 'polygon') {
      var poly = item.points || [];
      if (poly.length >= 3 && pointInPolygon(x, y, poly)) return true;
      for (var k = 0; k < poly.length; k += 1) {
        var a = poly[k];
        var b = poly[(k + 1) % poly.length];
        if (distanceToSegment(x, y, a[0], a[1], b[0], b[1]) <= tol) return true;
      }
      return false;
    }
    var bb = itemBBox(item);
    if (item.type === 'ellipse' || item.shape === 'ellipse') {
      var rx = bb.w / 2 + tol;
      var ry = bb.h / 2 + tol;
      if (rx <= 0 || ry <= 0) return false;
      var ex = (x - (bb.x + bb.w / 2)) / rx;
      var ey = (y - (bb.y + bb.h / 2)) / ry;
      return ex * ex + ey * ey <= 1;
    }
    return x >= bb.x - tol && x <= bb.x + bb.w + tol && y >= bb.y - tol && y <= bb.y + bb.h + tol;
  }

  function translateItem(item, dx, dy) {
    if (!item) return;
    if (item.type === 'line' || item.type === 'arrow') {
      item.x1 += dx; item.y1 += dy; item.x2 += dx; item.y2 += dy;
    } else if (item.type === 'pen' || item.shape === 'polygon') {
      item.points = (item.points || []).map(function (p) { return [p[0] + dx, p[1] + dy]; });
    } else {
      item.x += dx;
      item.y += dy;
    }
  }

  // ---------- 状态与 DOM ----------

  var sess = null;

  function currentRef(s) {
    if (!s || !s.model) return null;
    var ref = s.model.refs.find(function (r) { return r.id === s.currentRefId; });
    if (!ref) ref = s.model.refs.find(function (r) { return r.chapter === s.chapter && r.target === s.target; });
    if (ref) s.currentRefId = ref.id;
    return ref || null;
  }

  function findItem(s, kind, id) {
    if (!s || !s.model) return null;
    if (kind === 'redaction') {
      return s.model.redactions.find(function (r) { return r.id === id; }) || null;
    }
    var ref = currentRef(s);
    if (!ref) return null;
    return ref.annotations.find(function (a) { return a.id === id; }) || null;
  }

  function describeItem(kind, item) {
    if (kind === 'annotation') {
      var type = TYPE_LABELS[item.type] || item.type || '标注';
      var detail = '';
      if (item.type === 'text') {
        detail = String(item.text || '').replace(/\s+/g, ' ').slice(0, 22);
      } else if (item.type === 'line' || item.type === 'arrow') {
        detail = Math.round(item.x1) + ',' + Math.round(item.y1) + ' → ' + Math.round(item.x2) + ',' + Math.round(item.y2);
      } else {
        var abb = itemBBox(item);
        detail = Math.round(abb.x) + ',' + Math.round(abb.y) + ' · ' + Math.round(abb.w) + '×' + Math.round(abb.h);
      }
      return { label: type, summary: detail };
    }
    var style = STYLE_LABELS[item.style] || '遮挡';
    var label = style + (item.shape === 'ellipse' ? '（椭圆）' : item.shape === 'polygon' ? '（多边形）' : '');
    var bb = itemBBox(item);
    return { label: label, summary: Math.round(bb.x) + ',' + Math.round(bb.y) + ' · ' + Math.round(bb.w) + '×' + Math.round(bb.h) };
  }

  function cursorFor(s) {
    if (s.tool === 'select') return 'default';
    if (s.tool === 'text') return 'text';
    return 'crosshair';
  }

  function pushHistory(s) {
    s.undo.push(stableStringify(s.model));
    if (s.undo.length > 40) s.undo.shift();
    s.redo.length = 0;
    updateHistoryButtons(s);
  }

  function updateDirty(s) {
    s.dirty = stableStringify(s.model) !== s.baselineText;
    if (s.dirtyTag) {
      s.dirtyTag.textContent = s.dirty ? '● 有未保存修改' : '已与已保存内容一致';
      s.dirtyTag.classList.toggle('is-dirty', s.dirty);
    }
  }

  function updateHistoryButtons(s) {
    if (s.undoBtn) s.undoBtn.disabled = !!s.busy || s.undo.length === 0;
    if (s.redoBtn) s.redoBtn.disabled = !!s.busy || s.redo.length === 0;
  }

  function updateBusy(s, busy) {
    s.busy = !!busy;
    if (s.saveBtn) {
      s.saveBtn.disabled = s.busy;
      s.saveBtn.textContent = s.busy
        ? '正在生成并保存…'
        : '保存并生成 PNG（' + (s.model ? s.model.refs.length : 0) + ' 个引用）';
    }
    if (s.closeBtn) s.closeBtn.disabled = s.busy;
    if (s.closeX) s.closeX.disabled = s.busy;
    if (s.delBtn) s.delBtn.disabled = s.busy || !s.selected;
    updateHistoryButtons(s);
  }

  function updateSelectionActions(s) {
    if (s.delBtn) s.delBtn.disabled = !!s.busy || !s.selected;
    if (!s.hint) return;
    var text = '';
    if (s.selected) {
      var item = findItem(s, s.selected.kind, s.selected.id);
      var desc = item ? describeItem(s.selected.kind, item) : null;
      text = desc
        ? '已选：' + desc.label + ' ' + desc.summary + '。可拖动移动，Delete 或「删除所选」删除。'
        : '点击图上的标注或遮挡可选中，拖动可移动，Delete 删除。';
    } else if (s.tool === 'select') {
      text = '选择工具：点击标注或遮挡选中并拖动，Delete 删除；点击空白取消选择。';
    } else if (s.tool === 'redact') {
      text = '遮挡工具：在敏感区域拖出矩形；保存后固化到同一原图的所有引用。';
    } else if (s.tool === 'text') {
      text = '文字工具：点击图面输入文字，回车确认，Esc 取消。';
    } else if (s.tool === 'pen') {
      text = '画笔工具：按住拖动绘制自由曲线；Esc 取消当前绘制。';
    } else {
      text = '在图上按住拖动绘制；Esc 取消当前绘制，Delete 删除所选。';
    }
    s.hint.textContent = text;
  }

  function updateWidthLabel(s) {
    if (!s.widthRange) return;
    var isText = s.tool === 'text';
    if (s.widthLabel) s.widthLabel.textContent = isText ? '字号' : '粗细';
    if (s.widthValue) s.widthValue.textContent = String(isText ? Math.max(14, Math.round(s.strokeWidth * 4)) : s.strokeWidth);
  }

  function updateToolContext(s) {
    if (s.toolButtons) {
      s.toolButtons.forEach(function (btn, id) {
        var active = id === s.tool;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
    }
    if (s.colorGroup) s.colorGroup.hidden = s.tool === 'select' || s.tool === 'redact';
    if (s.widthGroup) s.widthGroup.hidden = s.tool === 'select' || s.tool === 'redact';
    if (s.redactGroup) s.redactGroup.hidden = s.tool !== 'redact';
    if (s.colorButtons) {
      s.colorButtons.forEach(function (btn, color) {
        btn.classList.toggle('is-active', color === s.color);
      });
    }
    if (s.canvas) s.canvas.style.cursor = cursorFor(s);
    updateWidthLabel(s);
    updateSelectionActions(s);
  }

  function getBaseCanvas(s) {
    if (s.baseCanvas && !s.baseDirty) return s.baseCanvas;
    var canvas = s.baseCanvas || document.createElement('canvas');
    canvas.width = s.width;
    canvas.height = s.height;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.drawImage(s.img, 0, 0, s.width, s.height);
    for (var i = 0; i < s.model.redactions.length; i += 1) {
      drawRedaction(ctx, s.model.redactions[i], s.img, s.width, s.height);
    }
    s.baseCanvas = canvas;
    s.baseDirty = false;
    return canvas;
  }

  function draftRect(d) {
    return {
      x: Math.min(d.start.x, d.current.x),
      y: Math.min(d.start.y, d.current.y),
      w: Math.abs(d.current.x - d.start.x),
      h: Math.abs(d.current.y - d.start.y)
    };
  }

  function draftToAnnotation(s, d) {
    var color = s.color;
    var width = s.strokeWidth;
    if (d.tool === 'rect' || d.tool === 'ellipse') {
      var r = draftRect(d);
      if (r.w < 0.01 && r.h < 0.01) return null;
      return { type: d.tool, x: r.x, y: r.y, w: r.w, h: r.h, color: color, width: width };
    }
    if (d.tool === 'line' || d.tool === 'arrow') {
      return { type: d.tool, x1: d.start.x, y1: d.start.y, x2: d.current.x, y2: d.current.y, color: color, width: width };
    }
    if (d.tool === 'pen') {
      if (!d.points || d.points.length < 1) return null;
      return { type: 'pen', points: d.points, color: color, width: width };
    }
    return null;
  }

  function drawOverlays(s, ctx) {
    var unit = 1 / (s.viewScale || 1);
    ctx.save();
    for (var i = 0; i < s.model.redactions.length; i += 1) {
      ctx.save();
      ctx.setLineDash([4 * unit, 3 * unit]);
      ctx.lineWidth = Math.max(1, 1.25 * unit);
      ctx.strokeStyle = 'rgba(180,83,9,.85)';
      applyShapePath(ctx, s.model.redactions[i]);
      ctx.stroke();
      ctx.restore();
    }
    if (s.selected) {
      var item = findItem(s, s.selected.kind, s.selected.id);
      if (item) {
        var bb = itemBBox(item);
        var pad = 4 * unit;
        ctx.save();
        ctx.lineWidth = 3 * unit;
        ctx.strokeStyle = 'rgba(255,255,255,.86)';
        ctx.strokeRect(bb.x - pad, bb.y - pad, bb.w + pad * 2, bb.h + pad * 2);
        ctx.setLineDash([6 * unit, 4 * unit]);
        ctx.lineWidth = 2 * unit;
        ctx.strokeStyle = s.selected.kind === 'redaction' ? '#b45309' : '#0f766e';
        ctx.strokeRect(bb.x - pad, bb.y - pad, bb.w + pad * 2, bb.h + pad * 2);
        ctx.restore();
      }
    }
    ctx.restore();
  }

  function drawPreview(s) {
    if (!s || !s.canvas || !s.img || !s.model) return;
    var cw = s.canvas.width;
    var ch = s.canvas.height;
    if (!cw || !ch) return;
    if (!s.ctx) s.ctx = s.canvas.getContext('2d');
    var ctx = s.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.clearRect(0, 0, cw, ch);
    ctx.setTransform(cw / s.width, 0, 0, ch / s.height, 0, 0);
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(getBaseCanvas(s), 0, 0, s.width, s.height);
    var ref = currentRef(s);
    if (ref) {
      for (var i = 0; i < ref.annotations.length; i += 1) drawAnnotation(ctx, ref.annotations[i]);
    }
    if (s.draft) {
      var d = s.draft;
      if (d.kind === 'redaction') {
        var r = draftRect(d);
        var unit = 1 / (s.viewScale || 1);
        ctx.save();
        ctx.fillStyle = 'rgba(17,24,39,.35)';
        ctx.fillRect(r.x, r.y, r.w, r.h);
        ctx.setLineDash([5 * unit, 4 * unit]);
        ctx.lineWidth = 2 * unit;
        ctx.strokeStyle = '#b45309';
        ctx.strokeRect(r.x, r.y, r.w, r.h);
        ctx.restore();
      } else {
        var a = draftToAnnotation(s, d);
        if (a) drawAnnotation(ctx, a);
      }
    }
    drawOverlays(s, ctx);
  }

  function applyViewScale(s, scale) {
    if (!s || !s.canvas) return;
    s.viewScale = clamp(scale, 0.02, 8);
    var cssW = Math.max(1, s.width * s.viewScale);
    var cssH = Math.max(1, s.height * s.viewScale);
    s.canvas.style.width = cssW + 'px';
    s.canvas.style.height = cssH + 'px';
    if (s.wrap) {
      s.wrap.style.width = cssW + 'px';
      s.wrap.style.height = cssH + 'px';
    }
    var dpr = window.devicePixelRatio || 1;
    var dev = s.viewScale * dpr;
    var maxByDim = Math.min(4096 / s.width, 4096 / s.height);
    dev = clamp(dev, 0.05, Math.max(0.05, maxByDim));
    s.canvas.width = Math.max(1, Math.round(s.width * dev));
    s.canvas.height = Math.max(1, Math.round(s.height * dev));
    s.renderScale = s.canvas.width / s.width;
    s.ctx = null;
    if (s.zoomLabel) s.zoomLabel.textContent = Math.round(s.viewScale * 100) + '%';
    drawPreview(s);
  }

  function fitView(s) {
    if (!s || !s.stage || !s.width) return;
    var availW = Math.max(40, s.stage.clientWidth - 36);
    var availH = Math.max(40, s.stage.clientHeight - 36);
    var scale = Math.min(availW / s.width, availH / s.height);
    if (!Number.isFinite(scale) || scale <= 0) scale = 1;
    scale = clamp(scale, 0.02, 2);
    s.fitMode = true;
    s.stage.scrollLeft = 0;
    s.stage.scrollTop = 0;
    applyViewScale(s, scale);
  }

  function clientToImage(s, clientX, clientY, limit) {
    if (!s.canvas) return null;
    var rect = s.canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    var x = (clientX - rect.left) / rect.width * s.width;
    var y = (clientY - rect.top) / rect.height * s.height;
    if (limit) { x = clamp(x, 0, s.width); y = clamp(y, 0, s.height); }
    return { x: x, y: y };
  }

  function zoomAround(s, target, clientX, clientY) {
    if (!s || !s.stage) return;
    if (s.pendingText) commitPendingText(s, false);
    var before = clientToImage(s, clientX, clientY, false);
    s.fitMode = false;
    applyViewScale(s, target);
    if (before) {
      var rect = s.canvas.getBoundingClientRect();
      s.stage.scrollLeft += rect.left + before.x * s.viewScale - clientX;
      s.stage.scrollTop += rect.top + before.y * s.viewScale - clientY;
    }
  }

  function zoomBy(s, factor) {
    if (!s.stage) return;
    var r = s.stage.getBoundingClientRect();
    zoomAround(s, s.viewScale * factor, r.left + r.width / 2, r.top + r.height / 2);
  }

  // ---------- 编辑操作 ----------

  function setTool(s, tool) {
    if (s.busy || s.tool === tool) return;
    if (s.pendingText) commitPendingText(s, false);
    s.tool = tool;
    s.draft = null;
    s.selected = null;
    s.drag = null;
    updateToolContext(s);
    rebuildSidebar(s);
    drawPreview(s);
  }

  function setColor(s, color) {
    if (s.busy) return;
    s.color = color;
    updateToolContext(s);
  }

  function selectItem(s, hit) {
    if (!hit) {
      if (!s.selected) return;
      s.selected = null;
    } else {
      if (s.selected && s.selected.kind === hit.kind && s.selected.id === hit.id) return;
      s.selected = { kind: hit.kind, id: hit.id };
    }
    rebuildSidebar(s);
    updateSelectionActions(s);
    drawPreview(s);
  }

  function hitTestAt(s, x, y) {
    var tol = Math.max(3, 8 / (s.viewScale || 1));
    var ref = currentRef(s);
    if (ref) {
      for (var i = ref.annotations.length - 1; i >= 0; i -= 1) {
        if (hitTestItem(ref.annotations[i], x, y, tol)) return { kind: 'annotation', id: ref.annotations[i].id };
      }
    }
    for (var j = s.model.redactions.length - 1; j >= 0; j -= 1) {
      if (hitTestItem(s.model.redactions[j], x, y, tol)) return { kind: 'redaction', id: s.model.redactions[j].id };
    }
    return null;
  }

  function deleteItemById(s, kind, id) {
    if (s.busy || !s.model) return false;
    var found = false;
    if (kind === 'annotation') {
      var ref = currentRef(s);
      if (ref) {
        var idx = ref.annotations.findIndex(function (a) { return a.id === id; });
        if (idx >= 0) {
          pushHistory(s);
          ref.annotations.splice(idx, 1);
          found = true;
        }
      }
    } else {
      var ridx = s.model.redactions.findIndex(function (r) { return r.id === id; });
      if (ridx >= 0) {
        pushHistory(s);
        s.model.redactions.splice(ridx, 1);
        s.baseDirty = true;
        found = true;
      }
    }
    if (!found) return false;
    if (s.selected && s.selected.kind === kind && s.selected.id === id) s.selected = null;
    updateDirty(s);
    updateAll(s);
    return true;
  }

  function deleteSelected(s) {
    if (!s.selected) return;
    deleteItemById(s, s.selected.kind, s.selected.id);
  }

  function restoreSnapshot(s, snapshot) {
    try { s.model = JSON.parse(snapshot); } catch (e) { return; }
    var ref = currentRef(s);
    if (!ref) {
      ref = makeRefObject(s.chapter, s.target, [], s.path);
      s.model.refs.push(ref);
      s.currentRefId = ref.id;
    }
    s.baseDirty = true;
    s.draft = null;
    s.drag = null;
    if (s.selected && !findItem(s, s.selected.kind, s.selected.id)) s.selected = null;
    updateDirty(s);
    updateAll(s);
  }

  function undo(s) {
    if (s.busy || !s.undo.length) return;
    if (s.pendingText) commitPendingText(s, false);
    s.redo.push(stableStringify(s.model));
    var snap = s.undo.pop();
    restoreSnapshot(s, snap);
    updateHistoryButtons(s);
  }

  function redo(s) {
    if (s.busy || !s.redo.length) return;
    if (s.pendingText) commitPendingText(s, false);
    s.undo.push(stableStringify(s.model));
    var snap = s.redo.pop();
    restoreSnapshot(s, snap);
    updateHistoryButtons(s);
  }

  function commitPendingText(s, cancel) {
    if (!s.pendingText) return;
    var pending = s.pendingText;
    var input = s.textInput;
    var raw = input ? input.value : '';
    s.pendingText = null;
    if (input) {
      input.hidden = true;
      input.value = '';
    }
    if (cancel) return;
    var text = String(raw).replace(/^\s+|\s+$/g, '');
    if (!text) return;
    var ref = currentRef(s);
    if (!ref) return;
    pushHistory(s);
    var item = {
      id: uid('an'),
      type: 'text',
      x: round2(pending.x),
      y: round2(pending.y),
      text: text,
      color: s.color,
      width: s.strokeWidth,
      fontSize: pending.fontSize
    };
    ref.annotations.push(item);
    s.selected = null;
    updateDirty(s);
    updateAll(s);
  }

  function openTextInput(s, p) {
    if (!s.textInput || !s.wrap) return;
    if (s.pendingText) commitPendingText(s, false);
    var fontSize = Math.max(14, Math.round(s.strokeWidth * 4));
    s.pendingText = { x: p.x, y: p.y, fontSize: fontSize };
    var input = s.textInput;
    var cssW = s.width * s.viewScale;
    var cssH = s.height * s.viewScale;
    var left = p.x * s.viewScale + 2;
    var top = p.y * s.viewScale + 2;
    left = clamp(left, 0, Math.max(0, cssW - 150));
    top = clamp(top, 0, Math.max(0, cssH - 30));
    input.value = '';
    input.hidden = false;
    input.style.left = left + 'px';
    input.style.top = top + 'px';
    input.style.width = Math.max(130, Math.min(240, cssW - left)) + 'px';
    input.style.fontSize = clamp(fontSize * s.viewScale, 13, 24) + 'px';
    window.requestAnimationFrame(function () {
      if (sess === s && s.pendingText) {
        input.focus();
        input.select();
      }
    });
  }

  function finishDraft(s, draft, endPoint) {
    if (!draft) return;
    if (endPoint) draft.current = endPoint;
    if (draft.kind === 'redaction') {
      var rr = draftRect(draft);
      if (rr.w < 3 || rr.h < 3) { drawPreview(s); return; }
      pushHistory(s);
      var red = {
        id: uid('rd'),
        shape: 'rect',
        style: s.redactStyle,
        x: round2(rr.x),
        y: round2(rr.y),
        w: round2(rr.w),
        h: round2(rr.h)
      };
      if (s.redactStyle === 'solid') red.color = DEFAULT_REDACT_COLOR;
      s.model.redactions.push(red);
      s.baseDirty = true;
      s.selected = null;
      updateDirty(s);
      updateAll(s);
      return;
    }
    var color = s.color;
    var width = s.strokeWidth;
    var annotation = null;
    if (draft.tool === 'rect' || draft.tool === 'ellipse') {
      var r = draftRect(draft);
      if (r.w < 3 || r.h < 3) { drawPreview(s); return; }
      annotation = {
        id: uid('an'), type: draft.tool,
        x: round2(r.x), y: round2(r.y), w: round2(r.w), h: round2(r.h),
        color: color, width: width
      };
    } else if (draft.tool === 'line' || draft.tool === 'arrow') {
      var dx = draft.current.x - draft.start.x;
      var dy = draft.current.y - draft.start.y;
      if (Math.hypot(dx, dy) < 5) { drawPreview(s); return; }
      annotation = {
        id: uid('an'), type: draft.tool,
        x1: round2(draft.start.x), y1: round2(draft.start.y),
        x2: round2(draft.current.x), y2: round2(draft.current.y),
        color: color, width: width
      };
    } else if (draft.tool === 'pen') {
      var pts = draft.points || [];
      if (pts.length) {
        var last = pts[pts.length - 1];
        if (Math.abs(last[0] - draft.current.x) > 0.5 || Math.abs(last[1] - draft.current.y) > 0.5) {
          pts.push([draft.current.x, draft.current.y]);
        }
      }
      if (pts.length < 2) { drawPreview(s); return; }
      var total = 0;
      for (var i = 1; i < pts.length; i += 1) total += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
      if (total < 4) { drawPreview(s); return; }
      annotation = {
        id: uid('an'), type: 'pen',
        points: pts.map(function (p) { return [round2(p[0]), round2(p[1])]; }),
        color: color, width: width
      };
    }
    if (!annotation) { drawPreview(s); return; }
    var ref = currentRef(s);
    if (!ref) { drawPreview(s); return; }
    pushHistory(s);
    ref.annotations.push(annotation);
    s.selected = null;
    updateDirty(s);
    updateAll(s);
  }

  // ---------- 指针与键盘 ----------

  function capturePointer(s, pointerId) {
    if (!s.canvas || !s.canvas.setPointerCapture) return;
    try { s.canvas.setPointerCapture(pointerId); } catch (e) { /* 忽略不支持 */ }
  }

  function releasePointer(s, e) {
    if (!s.canvas || !s.canvas.hasPointerCapture || !e) return;
    try {
      if (s.canvas.hasPointerCapture(e.pointerId)) s.canvas.releasePointerCapture(e.pointerId);
    } catch (e2) { /* 忽略 */ }
  }

  function onCanvasPointerDown(s, e) {
    if (sess !== s || s.busy || !s.img) return;
    if (typeof e.button === 'number' && e.button !== 0) return;
    if (s.pendingText) commitPendingText(s, false);
    var p = clientToImage(s, e.clientX, e.clientY, true);
    if (!p) return;
    e.preventDefault();
    if (s.tool === 'text') {
      openTextInput(s, p);
      return;
    }
    if (s.tool === 'select') {
      var hit = hitTestAt(s, p.x, p.y);
      selectItem(s, hit);
      if (hit) {
        capturePointer(s, e.pointerId);
        s.drag = {
          kind: hit.kind, id: hit.id,
          lastX: p.x, lastY: p.y,
          moved: false, pointerId: e.pointerId, before: stableStringify(s.model)
        };
        s.canvas.style.cursor = 'grabbing';
      }
      return;
    }
    capturePointer(s, e.pointerId);
    s.selected = null;
    s.draft = {
      tool: s.tool,
      kind: s.tool === 'redact' ? 'redaction' : 'annotation',
      start: { x: p.x, y: p.y },
      current: { x: p.x, y: p.y },
      points: s.tool === 'pen' ? [[p.x, p.y]] : [],
      pointerId: e.pointerId
    };
    drawPreview(s);
  }

  function onCanvasPointerMove(s, e) {
    if (sess !== s) return;
    if (s.drag) {
      if (e.pointerId !== s.drag.pointerId) return;
      var p = clientToImage(s, e.clientX, e.clientY, true);
      if (!p) return;
      var dx = p.x - s.drag.lastX;
      var dy = p.y - s.drag.lastY;
      if (!dx && !dy) return;
      var dragItem = findItem(s, s.drag.kind, s.drag.id);
      if (!dragItem) return;
      if (!s.drag.moved) {
        s.undo.push(s.drag.before);
        if (s.undo.length > 40) s.undo.shift();
        s.redo.length = 0;
        s.drag.moved = true;
        updateHistoryButtons(s);
      }
      translateItem(dragItem, dx, dy);
      if (s.drag.kind === 'redaction') s.baseDirty = true;
      s.drag.lastX = p.x;
      s.drag.lastY = p.y;
      updateDirty(s);
      drawPreview(s);
      return;
    }
    if (s.draft) {
      if (e.pointerId !== s.draft.pointerId) return;
      var np = clientToImage(s, e.clientX, e.clientY, true);
      if (!np) return;
      s.draft.current = np;
      if (s.draft.tool === 'pen') {
        var pts = s.draft.points;
        var last = pts[pts.length - 1];
        if (!last || Math.hypot(np.x - last[0], np.y - last[1]) >= 1.5) pts.push([np.x, np.y]);
      }
      drawPreview(s);
    }
  }

  function onCanvasPointerUp(s, e, cancelled) {
    if (sess !== s) return;
    if (s.drag) {
      if (e && e.pointerId !== undefined && e.pointerId !== s.drag.pointerId) return;
      var moved = s.drag.moved;
      releasePointer(s, e);
      s.drag = null;
      s.canvas.style.cursor = cursorFor(s);
      if (moved) {
        updateDirty(s);
        updateAll(s);
      }
      return;
    }
    if (!s.draft) return;
    if (e && e.pointerId !== undefined && e.pointerId !== s.draft.pointerId) return;
    var draft = s.draft;
    var p = e ? clientToImage(s, e.clientX, e.clientY, true) : null;
    releasePointer(s, e);
    s.draft = null;
    if (cancelled) { drawPreview(s); return; }
    finishDraft(s, draft, p || draft.current);
  }

  function onStageWheel(s, e) {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    zoomAround(s, s.viewScale * (e.deltaY < 0 ? 1.12 : 1 / 1.12), e.clientX, e.clientY);
  }

  function cancelDraftOrSelection(s) {
    if (s.draft) {
      s.draft = null;
      drawPreview(s);
      return true;
    }
    if (s.selected) {
      selectItem(s, null);
      return true;
    }
    return false;
  }

  function focusableIn(modal) {
    var nodes = modal.querySelectorAll('button, input, select, textarea, a[href], [tabindex]:not([tabindex="-1"])');
    var list = [];
    for (var i = 0; i < nodes.length; i += 1) {
      var node = nodes[i];
      if (node.disabled) continue;
      if (node.hidden) continue;
      if (node.closest && node.closest('[hidden]')) continue;
      if (node.getClientRects().length === 0) continue;
      list.push(node);
    }
    return list;
  }

  function onModalKeyDown(s, e) {
    if (sess !== s) return;
    e.stopPropagation();
    var t = e.target;
    var tag = t && t.tagName ? t.tagName : '';
    var isField = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (t && t.isContentEditable);
    if (e.key === 'Escape') {
      if (isField) return;
      e.preventDefault();
      if (cancelDraftOrSelection(s)) return;
      requestClose(s);
      return;
    }
    if (isField) return;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (s.selected) {
        e.preventDefault();
        deleteSelected(s);
      }
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      var key = String(e.key || '').toLowerCase();
      if (key === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo(s); else undo(s);
        return;
      }
      if (key === 'y') { e.preventDefault(); redo(s); return; }
      if (key === 's') { e.preventDefault(); saveAll(s); return; }
    }
    if (e.key === 'Tab' && s.modal) {
      var list = focusableIn(s.modal);
      if (!list.length) return;
      var first = list[0];
      var last = list[list.length - 1];
      var active = document.activeElement;
      if (e.shiftKey) {
        if (active === first || !s.modal.contains(active)) {
          e.preventDefault();
          last.focus();
        }
      } else if (active === last || !s.modal.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    }
  }

  // ---------- 网络 ----------

  async function loadImageFile(path) {
    var res;
    try {
      res = await fetch('/api/file?path=' + encodeURIComponent(path), {
        method: 'GET',
        credentials: 'same-origin',
        headers: { 'X-Doc': '1' },
        cache: 'no-store'
      });
    } catch (err) {
      throw new Error('无法连接本地工作台服务：' + (err && err.message ? err.message : String(err)));
    }
    if (!res.ok) throw new Error('读取图片失败（HTTP ' + res.status + '）');
    var blob = await res.blob();
    var url = URL.createObjectURL(blob);
    try {
      var img = await new Promise(function (resolve, reject) {
        var image = new Image();
        image.addEventListener('load', function () { resolve(image); }, { once: true });
        image.addEventListener('error', function () { reject(new Error('图片无法解码')); }, { once: true });
        image.src = url;
      });
      return { img: img, url: url };
    } catch (err) {
      try { URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ }
      throw err;
    }
  }

  async function fetchModelRaw(path) {
    var res;
    try {
      res = await fetch('/api/image?path=' + encodeURIComponent(path), {
        method: 'GET',
        credentials: 'same-origin',
        headers: { 'X-Doc': '1' },
        cache: 'no-store'
      });
    } catch (err) {
      throw new Error('无法连接本地工作台服务：' + (err && err.message ? err.message : String(err)));
    }
    if (res.status === 404) return {};
    if (!res.ok) throw new Error('读取标注数据失败（HTTP ' + res.status + '）');
    var text = await res.text();
    if (!text || !text.trim()) return {};
    try {
      var data = JSON.parse(text);
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch (err) {
      throw new Error('标注数据不是有效的 JSON');
    }
  }

  async function postJson(url, body) {
    var res;
    try {
      res = await fetch(url, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-Doc': '1' },
        body: JSON.stringify(body)
      });
    } catch (err) {
      throw new Error('无法连接本地工作台服务：' + (err && err.message ? err.message : String(err)));
    }
    var text = '';
    try { text = await res.text(); } catch (e) { /* 忽略读取失败 */ }
    var data = null;
    if (text && text.trim()) {
      try { data = JSON.parse(text); } catch (e2) { data = text; }
    }
    if (!res.ok) {
      var message = 'HTTP ' + res.status;
      if (data && typeof data === 'object') {
        if (data.error) message += '：' + String(data.error);
        else if (data.message) message += '：' + String(data.message);
        else if (data.title) message += '：' + String(data.title);
        else { try { message += '：' + JSON.stringify(data).slice(0, 300); } catch (e3) { /* 忽略 */ } }
      } else if (typeof data === 'string' && data.trim()) {
        message += '：' + data.trim().slice(0, 300);
      }
      throw new Error(message);
    }
    return data;
  }

  // ---------- 界面构建 ----------

  function makeRow(s, kind, item) {
    var isSel = s.selected && s.selected.kind === kind && s.selected.id === item.id;
    var desc = describeItem(kind, item);
    var row = el('div', { cls: 'dim-row' + (isSel ? ' is-selected' : '') });
    var main = el('button', { cls: 'dim-row-main', attrs: { type: 'button', title: desc.label + ' ' + desc.summary } });
    main.appendChild(el('span', { cls: 'dim-row-type', text: desc.label }));
    main.appendChild(el('span', { cls: 'dim-row-summary', text: desc.summary || '—' }));
    main.addEventListener('click', function () {
      if (s.busy) return;
      selectItem(s, { kind: kind, id: item.id });
    });
    var del = el('button', { cls: 'dim-row-del', text: '×', attrs: { type: 'button', title: '删除', 'aria-label': '删除此项' } });
    del.addEventListener('click', function (e) {
      e.stopPropagation();
      deleteItemById(s, kind, item.id);
    });
    row.appendChild(main);
    row.appendChild(del);
    return row;
  }

  function kvRow(label, value) {
    var row = el('div', { cls: 'dim-kv' });
    row.appendChild(el('span', { cls: 'dim-kv-k', text: label }));
    row.appendChild(el('span', { cls: 'dim-kv-v is-mono', text: value, attrs: { title: value } }));
    return row;
  }

  function rebuildSidebar(s) {
    if (!s.sideScroll || !s.model) return;
    var top = s.sideScroll.scrollTop;
    s.sideScroll.textContent = '';
    var ref = currentRef(s);
    var annCount = ref ? ref.annotations.length : 0;

    var refCard = el('section', { cls: 'dim-card' });
    var refHead = el('div', { cls: 'dim-card-head' });
    refHead.appendChild(el('h3', { cls: 'dim-card-title', text: '当前引用' }));
    refHead.appendChild(el('span', { cls: 'dim-pill', text: (s.chapter || '—') + ' / ' + (s.target || '—') }));
    refCard.appendChild(refHead);
    refCard.appendChild(kvRow('引用 ID', ref ? ref.id : '—'));
    refCard.appendChild(kvRow('输出文件', ref ? outputPath(ref.id) : '—'));
    var annHead = el('div', { cls: 'dim-list-head' });
    annHead.appendChild(el('span', { text: '本次引用标注' }));
    annHead.appendChild(el('span', { cls: 'dim-count', text: String(annCount) }));
    refCard.appendChild(annHead);
    if (!ref || annCount === 0) {
      refCard.appendChild(el('p', { cls: 'dim-empty', text: '尚未添加标注。选择上方工具，在图面上拖动或点击。' }));
    } else {
      var annList = el('div', { cls: 'dim-list' });
      ref.annotations.forEach(function (a) { annList.appendChild(makeRow(s, 'annotation', a)); });
      refCard.appendChild(annList);
    }
    s.sideScroll.appendChild(refCard);

    var redCard = el('section', { cls: 'dim-card' });
    var redHead = el('div', { cls: 'dim-card-head' });
    redHead.appendChild(el('h3', { cls: 'dim-card-title', text: '整图遮挡（共享）' }));
    redHead.appendChild(el('span', { cls: 'dim-count', text: String(s.model.redactions.length) }));
    redCard.appendChild(redHead);
    redCard.appendChild(el('p', { cls: 'dim-card-note', text: '对同一原图的所有引用生效，保存后固化进每个输出 PNG。' }));
    if (s.model.redactions.length === 0) {
      redCard.appendChild(el('p', { cls: 'dim-empty', text: '尚未设置敏感遮挡。选择「遮挡」工具，在图上拖出矩形。' }));
    } else {
      var redList = el('div', { cls: 'dim-list' });
      s.model.redactions.forEach(function (r) { redList.appendChild(makeRow(s, 'redaction', r)); });
      redCard.appendChild(redList);
    }
    s.sideScroll.appendChild(redCard);

    var refsCard = el('section', { cls: 'dim-card' });
    var refsHead = el('div', { cls: 'dim-card-head' });
    refsHead.appendChild(el('h3', { cls: 'dim-card-title', text: '全部引用（保存时重画）' }));
    refsHead.appendChild(el('span', { cls: 'dim-count', text: String(s.model.refs.length) }));
    refsCard.appendChild(refsHead);
    var refsList = el('div', { cls: 'dim-ref-list' });
    s.model.refs.forEach(function (r) {
      var cur = ref && r.id === ref.id;
      var row = el('div', { cls: 'dim-ref-row' + (cur ? ' is-current' : '') });
      var rowTop = el('div', { cls: 'dim-ref-top' });
      rowTop.appendChild(el('span', { cls: 'dim-ref-name', text: (r.chapter || '—') + ' / ' + (r.target || '—') }));
      if (cur) rowTop.appendChild(el('span', { cls: 'dim-pill dim-pill-accent', text: '当前' }));
      row.appendChild(rowTop);
      row.appendChild(el('div', { cls: 'dim-ref-id', text: r.id + ' · ' + r.annotations.length + ' 条标注' }));
      row.appendChild(el('div', { cls: 'dim-ref-out', text: outputPath(r.id), attrs: { title: outputPath(r.id) } }));
      refsList.appendChild(row);
    });
    refsCard.appendChild(refsList);
    s.sideScroll.appendChild(refsCard);

    s.sideScroll.scrollTop = top;
    if (s.selected) {
      var selRow = s.sideScroll.querySelector('.dim-row.is-selected');
      if (selRow) {
        var c = s.sideScroll;
        var r = selRow.getBoundingClientRect();
        var cr = c.getBoundingClientRect();
        if (r.top < cr.top + 4) c.scrollTop += r.top - cr.top - 8;
        else if (r.bottom > cr.bottom - 4) c.scrollTop += r.bottom - cr.bottom + 8;
      }
    }
    updateSelectionActions(s);
  }

  function buildToolbar(s) {
    var bar = el('div', { cls: 'dim-toolbar' });

    var toolsGroup = el('div', { cls: 'dim-group' });
    toolsGroup.setAttribute('role', 'group');
    toolsGroup.setAttribute('aria-label', '标注工具');
    s.toolButtons = new Map();
    TOOLS.forEach(function (tool) {
      var btn = el('button', { cls: 'dim-tool', text: tool.label, attrs: { type: 'button', title: tool.title, 'aria-pressed': 'false' } });
      btn.addEventListener('click', function () { setTool(s, tool.id); });
      s.toolButtons.set(tool.id, btn);
      toolsGroup.appendChild(btn);
    });
    bar.appendChild(toolsGroup);

    s.colorGroup = el('div', { cls: 'dim-group dim-swatches' });
    s.colorGroup.setAttribute('role', 'group');
    s.colorGroup.setAttribute('aria-label', '标注颜色');
    s.colorButtons = new Map();
    COLORS.forEach(function (color) {
      var btn = el('button', { cls: 'dim-swatch', attrs: { type: 'button', title: '标注颜色 ' + color, 'aria-label': '标注颜色 ' + color } });
      btn.style.backgroundColor = color;
      btn.addEventListener('click', function () { setColor(s, color); });
      s.colorButtons.set(color, btn);
      s.colorGroup.appendChild(btn);
    });
    bar.appendChild(s.colorGroup);

    s.widthGroup = el('div', { cls: 'dim-group' });
    var widthWrap = el('label', { cls: 'dim-inline' });
    s.widthLabel = el('span', { text: '粗细' });
    s.widthRange = el('input', {
      cls: 'dim-range',
      attrs: { type: 'range', min: '1', max: '20', step: '1', 'aria-label': '线宽或字号' }
    });
    s.widthRange.value = String(s.strokeWidth);
    s.widthValue = el('span', { cls: 'dim-range-value', text: String(s.strokeWidth) });
    s.widthRange.addEventListener('input', function () {
      s.strokeWidth = clamp(parseInt(s.widthRange.value, 10) || 5, 1, 20);
      updateWidthLabel(s);
    });
    widthWrap.appendChild(s.widthLabel);
    widthWrap.appendChild(s.widthRange);
    widthWrap.appendChild(s.widthValue);
    s.widthGroup.appendChild(widthWrap);
    bar.appendChild(s.widthGroup);

    s.redactGroup = el('div', { cls: 'dim-group' });
    var redLabel = el('label', { cls: 'dim-inline' });
    redLabel.appendChild(el('span', { text: '遮挡样式' }));
    s.redactSelect = el('select', { cls: 'dim-select', attrs: { 'aria-label': '遮挡样式' } });
    [['solid', '实心遮挡'], ['mosaic', '马赛克'], ['blur', '模糊']].forEach(function (pair) {
      s.redactSelect.appendChild(el('option', { text: pair[1], attrs: { value: pair[0] } }));
    });
    s.redactSelect.value = s.redactStyle;
    s.redactSelect.addEventListener('change', function () {
      var v = s.redactSelect.value;
      s.redactStyle = (v === 'mosaic' || v === 'blur') ? v : 'solid';
    });
    redLabel.appendChild(s.redactSelect);
    s.redactGroup.appendChild(redLabel);
    bar.appendChild(s.redactGroup);

    var histGroup = el('div', { cls: 'dim-group' });
    s.undoBtn = el('button', { cls: 'dim-mini', text: '撤销', attrs: { type: 'button', title: '撤销（Ctrl+Z）' } });
    s.undoBtn.addEventListener('click', function () { undo(s); });
    s.redoBtn = el('button', { cls: 'dim-mini', text: '重做', attrs: { type: 'button', title: '重做（Ctrl+Y 或 Ctrl+Shift+Z）' } });
    s.redoBtn.addEventListener('click', function () { redo(s); });
    histGroup.appendChild(s.undoBtn);
    histGroup.appendChild(s.redoBtn);
    bar.appendChild(histGroup);

    var zoomGroup = el('div', { cls: 'dim-group' });
    var zoomOut = el('button', { cls: 'dim-mini', text: '−', attrs: { type: 'button', title: '缩小', 'aria-label': '缩小' } });
    zoomOut.addEventListener('click', function () { zoomBy(s, 1 / 1.25); });
    var zoomIn = el('button', { cls: 'dim-mini', text: '+', attrs: { type: 'button', title: '放大', 'aria-label': '放大' } });
    zoomIn.addEventListener('click', function () { zoomBy(s, 1.25); });
    var fitBtn = el('button', { cls: 'dim-mini', text: '适应', attrs: { type: 'button', title: '适应窗口' } });
    fitBtn.addEventListener('click', function () { fitView(s); });
    s.zoomLabel = el('span', { cls: 'dim-zoom-label', text: '100%' });
    zoomGroup.appendChild(zoomOut);
    zoomGroup.appendChild(s.zoomLabel);
    zoomGroup.appendChild(zoomIn);
    zoomGroup.appendChild(fitBtn);
    bar.appendChild(zoomGroup);

    return bar;
  }

  function buildCanvasPane(s) {
    var pane = el('div', { cls: 'dim-pane' });
    s.stage = el('div', { cls: 'dim-stage' });
    s.wrap = el('div', { cls: 'dim-wrap' });
    s.canvas = el('canvas', { cls: 'dim-canvas', attrs: { 'aria-label': '图片标注画布' } });
    s.wrap.appendChild(s.canvas);
    s.textInput = el('input', {
      cls: 'dim-text-input',
      attrs: { type: 'text', placeholder: '输入文字，回车确认', 'aria-label': '标注文字', autocomplete: 'off', spellcheck: 'false' }
    });
    s.textInput.hidden = true;
    s.wrap.appendChild(s.textInput);
    s.stage.appendChild(s.wrap);
    s.stage.addEventListener('wheel', function (e) { onStageWheel(s, e); }, { passive: false });

    s.canvas.addEventListener('pointerdown', function (e) { onCanvasPointerDown(s, e); });
    s.canvas.addEventListener('pointermove', function (e) { onCanvasPointerMove(s, e); });
    s.canvas.addEventListener('pointerup', function (e) { onCanvasPointerUp(s, e, false); });
    s.canvas.addEventListener('pointercancel', function (e) { onCanvasPointerUp(s, e, true); });
    s.canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });

    s.textInput.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') {
        e.preventDefault();
        commitPendingText(s, false);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        commitPendingText(s, true);
      }
    });
    s.textInput.addEventListener('blur', function () {
      if (sess === s && s.pendingText) commitPendingText(s, false);
    });

    var statusbar = el('div', { cls: 'dim-statusbar' });
    s.hint = el('span', { cls: 'dim-hint' });
    s.delBtn = el('button', { cls: 'dim-btn dim-btn-small dim-btn-danger', text: '删除所选', attrs: { type: 'button', title: '删除所选标注（Delete）' } });
    s.delBtn.addEventListener('click', function () { deleteSelected(s); });
    statusbar.appendChild(s.hint);
    statusbar.appendChild(s.delBtn);
    pane.appendChild(s.stage);
    pane.appendChild(statusbar);
    return pane;
  }

  function buildSidebar(s) {
    var side = el('aside', { cls: 'dim-side' });
    s.sideScroll = el('div', { cls: 'dim-side-scroll' });
    side.appendChild(s.sideScroll);
    var footer = el('div', { cls: 'dim-side-footer' });
    s.dirtyTag = el('div', { cls: 'dim-dirty' });
    var actions = el('div', { cls: 'dim-actions' });
    s.saveBtn = el('button', { cls: 'dim-btn dim-btn-primary dim-save', text: '保存并生成 PNG', attrs: { type: 'button' } });
    s.saveBtn.addEventListener('click', function () { saveAll(s); });
    s.closeBtn = el('button', { cls: 'dim-btn', text: '关闭', attrs: { type: 'button' } });
    s.closeBtn.addEventListener('click', function () { requestClose(s); });
    actions.appendChild(s.saveBtn);
    actions.appendChild(s.closeBtn);
    footer.appendChild(s.dirtyTag);
    footer.appendChild(actions);
    footer.appendChild(el('p', { cls: 'dim-foot-hint', text: '保存会写入模型并生成全部引用的扁平 PNG；关闭后工作台刷新。' }));
    side.appendChild(footer);
    s.side = side;
    return side;
  }

  function buildEditor(s) {
    s.content.textContent = '';
    s.tool = 'select';
    s.selected = null;
    s.draft = null;
    s.drag = null;
    s.pendingText = null;
    s.strokeWidth = 5;
    s.color = DEFAULT_COLOR;
    s.redactStyle = 'solid';
    s.baseCanvas = null;
    s.baseDirty = true;
    s.ctx = null;

    var toolbar = buildToolbar(s);
    var body = el('div', { cls: 'dim-body' });
    var pane = buildCanvasPane(s);
    var side = buildSidebar(s);
    body.appendChild(pane);
    body.appendChild(side);
    s.content.appendChild(toolbar);
    s.content.appendChild(body);

    updateToolContext(s);
    updateDirty(s);
    updateBusy(s, false);
    rebuildSidebar(s);
    updateHistoryButtons(s);

    if (s.resizeHandler) window.removeEventListener('resize', s.resizeHandler);
    s.resizeHandler = function () {
      if (sess === s && s.fitMode && s.loaded) fitView(s);
    };
    window.addEventListener('resize', s.resizeHandler);

    window.requestAnimationFrame(function () {
      if (sess === s && s.loaded) fitView(s);
    });
  }

  // ---------- 提示与保存 ----------

  function clearMessageSlot(s) {
    if (s && s.messageSlot) s.messageSlot.textContent = '';
  }

  function showMessage(s, type, lines) {
    if (!s || !s.messageSlot) return;
    s.messageSlot.textContent = '';
    var cls = type === 'error' ? 'error' : type === 'success' ? 'success' : type === 'warn' ? 'warn' : 'info';
    var box = el('div', { cls: 'dim-notice dim-notice-' + cls, attrs: { role: cls === 'error' ? 'alert' : 'status' } });
    (lines || []).forEach(function (line) { box.appendChild(el('div', { text: line })); });
    s.messageSlot.appendChild(box);
  }

  function updateSuggestionNotice(s) {
    if (!s || !s.suggestSlot) return;
    s.suggestSlot.textContent = '';
    if (!s.requestMerged) return;
    var box = el('div', { cls: 'dim-notice dim-notice-warn', attrs: { role: 'status' } });
    box.appendChild(el('div', { text: '已合并 Agent 标注建议（尚未保存）。请检查标注与遮挡后点击保存，或还原为已保存内容。' }));
    var btn = el('button', { cls: 'dim-link-btn', text: '还原为已保存内容', attrs: { type: 'button' } });
    btn.addEventListener('click', function () { revertSuggestion(s); });
    box.appendChild(btn);
    s.suggestSlot.appendChild(box);
  }

  function revertSuggestion(s) {
    if (!s || s.busy) return;
    if (s.pendingText) commitPendingText(s, true);
    try { s.model = JSON.parse(s.baselineText); } catch (e) { return; }
    var ref = currentRef(s);
    if (!ref) {
      ref = makeRefObject(s.chapter, s.target, [], s.path);
      s.model.refs.push(ref);
      s.currentRefId = ref.id;
    }
    s.requestMerged = false;
    s.pendingRequestDigest = null;
    s.selected = null;
    s.draft = null;
    s.drag = null;
    s.undo = [];
    s.redo = [];
    s.baseDirty = true;
    updateSuggestionNotice(s);
    updateDirty(s);
    updateAll(s);
    showMessage(s, 'info', ['已还原为上次保存的标注内容。']);
  }

  function updateAll(s) {
    if (!s || !s.model || !s.loaded) return;
    rebuildSidebar(s);
    updateToolContext(s);
    updateHistoryButtons(s);
    updateDirtyTag(s);
    updateBusy(s, s.busy);
    drawPreview(s);
  }

  function updateDirtyTag(s) {
    if (!s.dirtyTag) return;
    s.dirtyTag.textContent = s.dirty ? '● 有未保存修改' : '已与已保存内容一致';
    s.dirtyTag.classList.toggle('is-dirty', s.dirty);
  }

  function renderRef(s, model, ref, canvas) {
    canvas.width = s.width;
    canvas.height = s.height;
    var ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.filter = 'none';
    ctx.imageSmoothingEnabled = true;
    ctx.clearRect(0, 0, s.width, s.height);
    ctx.drawImage(s.img, 0, 0, s.width, s.height);
    for (var i = 0; i < model.redactions.length; i += 1) {
      drawRedaction(ctx, model.redactions[i], s.img, s.width, s.height);
    }
    var refData = ref || { annotations: [] };
    for (var j = 0; j < refData.annotations.length; j += 1) {
      drawAnnotation(ctx, refData.annotations[j]);
    }
  }

  async function saveAll(s) {
    if (!s || sess !== s || s.busy || !s.model || !s.img) return;
    if (s.pendingText) commitPendingText(s, false);
    s.busy = true;
    clearMessageSlot(s);
    updateDirtyTag(s);
    updateBusy(s, true);

    try {
      var model = s.model;
      model.schemaVersion = 1;
      model.path = s.path;
      model.width = s.width;
      model.height = s.height;
      if (s.pendingRequestDigest && stableStringify(model) !== s.baselineText) {
        model.appliedRequest = s.pendingRequestDigest;
      }
      model.refs.forEach(function (r) {
        r.output = outputPath(r.id);
      });
      var current = currentRef(s);
      if (!current) throw new Error('未找到当前引用');
      current.chapter = s.chapter;
      current.target = s.target;

      var renderCanvas = document.createElement('canvas');
      var renders = [];
      var outputs = [];
      for (var i = 0; i < model.refs.length; i += 1) {
        var ref = model.refs[i];
        renderRef(s, model, ref, renderCanvas);
        var dataUrl = renderCanvas.toDataURL('image/png');
        var comma = dataUrl.indexOf(',');
        if (comma < 0) throw new Error('生成 PNG 失败');
        var outPath = outputPath(ref.id);
        renders.push({ path: outPath, data: dataUrl.slice(comma + 1) });
        outputs.push(outPath);
      }
      if (!renders.length) throw new Error('没有可生成的引用');

      await postJson('/api/image?path=' + encodeURIComponent(s.path), { model: clone(model), renders: renders });

      s.baselineText = stableStringify(model);
      s.dirty = false;
      s.savedOnce = true;
      s.lastOutputs = outputs.slice();
      s.requestMerged = false;
      s.pendingRequestDigest = null;

      var insertOk = true;
      var insertErr = '';
      try {
        await postJson('/api/insert', { chapter: current.chapter, target: current.target, path: outputPath(current.id) });
      } catch (err) {
        insertOk = false;
        insertErr = err && err.message ? err.message : String(err);
      }

      s.busy = false;
      updateSuggestionNotice(s);
      updateDirty(s);
      updateAll(s);

      var lines = ['已保存标注模型并生成 ' + outputs.length + ' 个 PNG 文件：'];
      outputs.forEach(function (p) { lines.push('· ' + p); });
      if (insertOk) {
        lines.push('已记录插图请求：' + (current.chapter || '—') + ' / ' + (current.target || '—') + ' → ' + outputPath(current.id) + '。关闭弹窗后工作台将刷新，Agent 可据此更新正文。');
      } else {
        lines.push('图片已保存，但记录插图请求失败：' + insertErr + '。关闭弹窗后工作台刷新，可重新保存重试。');
      }
      showMessage(s, insertOk ? 'success' : 'warn', lines);

      try {
        window.dispatchEvent(new CustomEvent('doc:image-saved', {
          detail: {
            path: s.path,
            chapter: s.chapter,
            target: s.target,
            refId: current.id,
            outputs: outputs.slice(),
            insertRecorded: insertOk
          }
        }));
      } catch (e) { /* 自定义事件不可用时忽略 */ }
    } catch (err) {
      showMessage(s, 'error', ['保存失败：' + (err && err.message ? err.message : String(err))]);
    } finally {
      if (sess === s) {
        s.busy = false;
        updateBusy(s, false);
        updateDirtyTag(s);
        updateSelectionActions(s);
      }
    }
  }

  // ---------- 会话生命周期 ----------

  function setLoading(s) {
    if (!s || !s.content) return;
    s.content.textContent = '';
    var box = el('div', { cls: 'dim-state' });
    box.appendChild(el('div', { cls: 'dim-spinner', attrs: { 'aria-hidden': 'true' } }));
    box.appendChild(el('p', { cls: 'dim-state-msg', text: '正在加载图片与标注…' }));
    s.content.appendChild(box);
  }

  function showLoadError(s, err) {
    if (!s || !s.content) return;
    clearMessageSlot(s);
    if (s.suggestSlot) s.suggestSlot.textContent = '';
    s.content.textContent = '';
    var box = el('div', { cls: 'dim-state' });
    box.appendChild(el('div', { cls: 'dim-state-icon', text: '!', attrs: { 'aria-hidden': 'true' } }));
    box.appendChild(el('h3', { cls: 'dim-state-title', text: '无法打开图片标注' }));
    box.appendChild(el('p', { cls: 'dim-state-msg', text: err && err.message ? err.message : String(err) }));
    var actions = el('div', { cls: 'dim-state-actions' });
    var retry = el('button', { cls: 'dim-btn dim-btn-primary', text: '重试', attrs: { type: 'button' } });
    retry.addEventListener('click', function () { reloadSession(s); });
    var close = el('button', { cls: 'dim-btn', text: '关闭', attrs: { type: 'button' } });
    close.addEventListener('click', function () { requestClose(s); });
    actions.appendChild(retry);
    actions.appendChild(close);
    box.appendChild(actions);
    s.content.appendChild(box);
  }

  function reloadSession(s) {
    if (!s || sess !== s || s.busy) return;
    if (s.imgUrl) {
      try { URL.revokeObjectURL(s.imgUrl); } catch (e) { /* 忽略 */ }
      s.imgUrl = null;
    }
    s.img = null;
    s.model = null;
    s.loaded = false;
    s.selected = null;
    s.draft = null;
    s.drag = null;
    s.undo = [];
    s.redo = [];
    s.baseCanvas = null;
    s.baseDirty = true;
    s.ctx = null;
    s.pendingText = null;
    clearMessageSlot(s);
    if (s.suggestSlot) s.suggestSlot.textContent = '';
    loadSession(s);
  }

  async function loadSession(s) {
    if (!s || sess !== s) return;
    s.loadToken = (s.loadToken || 0) + 1;
    var token = s.loadToken;
    setLoading(s);
    try {
      var imgPromise = loadImageFile(s.path);
      var rawPromise = fetchModelRaw(s.path);
      var results;
      try {
        results = await Promise.all([imgPromise, rawPromise]);
      } catch (loadErr) {
        imgPromise.then(function (loaded) {
          try { URL.revokeObjectURL(loaded.url); } catch (e) { /* 忽略 */ }
        }, function () { /* 忽略 */ });
        throw loadErr;
      }
      if (sess !== s || s.loadToken !== token) {
        try { URL.revokeObjectURL(results[0].url); } catch (e) { /* 忽略 */ }
        return;
      }
      var img = results[0].img;
      var url = results[0].url;
      var raw = results[1];
      var W = img.naturalWidth || img.width;
      var H = img.naturalHeight || img.height;
      if (!W || !H) {
        try { URL.revokeObjectURL(url); } catch (e) { /* 忽略 */ }
        throw new Error('无法确定图片尺寸');
      }
      if (s.imgUrl) {
        try { URL.revokeObjectURL(s.imgUrl); } catch (e) { /* 忽略 */ }
      }
      s.img = img;
      s.imgUrl = url;
      s.width = W;
      s.height = H;

      var parsed = parseModelResponse(raw);
      var savedModel = normalizeModel(parsed.model, W, H, s.path);
      savedModel.path = s.path;
      var ref = savedModel.refs.find(function (r) { return r.chapter === s.chapter && r.target === s.target; });
      if (!ref) {
        ref = makeRefObject(s.chapter, s.target, [], s.path);
        savedModel.refs.push(ref);
      }
      if (savedModel.refs.some(function (r) { return r.id === ref.id && r !== ref; })) {
        var usedIds = new Set(savedModel.refs.filter(function (r) { return r !== ref; }).map(function (r) { return r.id; }));
        var freshId = uniqueIdWithSuffix(makeRefId(s.chapter, s.target, s.path), usedIds, 64);
        ref.id = freshId;
        ref.output = outputPath(freshId);
      }

      s.currentRefId = ref.id;
      s.model = clone(savedModel);
      s.baselineText = stableStringify(savedModel);
      s.requestMerged = false;
      s.request = null;
      s.pendingRequestDigest = null;

      if (parsed.request) {
        var reqModel = normalizeModel(parsed.request, W, H, s.path);
        if (isModelMeaningful(reqModel)) {
          var digest = digestText(stableStringify(reqModel));
          if (digest !== (savedModel.appliedRequest || '')) {
            var before = stableStringify(s.model);
            mergeModel(s.model, reqModel, s.path);
            var cur = currentRef(s);
            if (!cur) {
              cur = makeRefObject(s.chapter, s.target, [], s.path);
              s.model.refs.push(cur);
              s.currentRefId = cur.id;
            }
            s.currentRefId = cur.id;
            s.request = parsed.request;
            s.requestMerged = stableStringify(s.model) !== before;
            if (s.requestMerged) s.pendingRequestDigest = digest;
          }
        }
      }

      s.loaded = true;
      s.undo = [];
      s.redo = [];
      s.selected = null;
      s.draft = null;
      s.drag = null;
      s.viewScale = 1;
      s.fitMode = true;
      updateSuggestionNotice(s);
      buildEditor(s);
      updateDirty(s);
    } catch (err) {
      if (sess !== s || s.loadToken !== token) return;
      showLoadError(s, err);
    }
  }

  function requestClose(s, force) {
    if (!s || sess !== s) return;
    if (s.busy) return;
    if (s.pendingText) commitPendingText(s, true);
    if (!force && s.dirty) {
      var ok = window.confirm('当前图片有未保存的标注修改，确定关闭吗？');
      if (!ok) return;
    }
    closeSession(s);
  }

  function closeSession(s) {
    if (!s || sess !== s) return;
    sess = null;
    if (s.loadToken) s.loadToken += 1;
    if (s.resizeHandler) {
      window.removeEventListener('resize', s.resizeHandler);
      s.resizeHandler = null;
    }
    if (s.imgUrl) {
      try { URL.revokeObjectURL(s.imgUrl); } catch (e) { /* 忽略 */ }
      s.imgUrl = null;
    }
    if (s.modal && s.modal.parentNode) s.modal.parentNode.removeChild(s.modal);
    if (s.prevFocus && typeof s.prevFocus.focus === 'function') {
      try { s.prevFocus.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
    }
    var outputs = s.lastOutputs.slice();
    try {
      window.dispatchEvent(new CustomEvent('doc:image-closed', {
        detail: { path: s.path, chapter: s.chapter, target: s.target, saved: !!s.savedOnce, outputs: outputs.slice() }
      }));
    } catch (e) { /* 忽略 */ }
    if (s.savedOnce) {
      try {
        window.dispatchEvent(new CustomEvent('doc:refresh', {
          detail: { content: true, source: 'image', path: s.path, chapter: s.chapter, target: s.target, outputs: outputs.slice() }
        }));
      } catch (e) { /* 忽略 */ }
    }
    var resolve = s.resolve;
    s.modal = null;
    if (typeof resolve === 'function') resolve({ saved: !!s.savedOnce, outputs: outputs });
  }

  function createSession(path, chapter, target) {
    var prevFocus = document.activeElement;
    var s = {
      path: path, chapter: chapter, target: target,
      loadToken: 0, loaded: false,
      img: null, imgUrl: null, width: 0, height: 0,
      model: null, baselineText: '', currentRefId: '',
      request: null, requestMerged: false, pendingRequestDigest: null,
      tool: 'select', color: DEFAULT_COLOR, strokeWidth: 5, redactStyle: 'solid',
      selected: null, draft: null, drag: null,
      viewScale: 1, fitMode: true, renderScale: 1,
      baseCanvas: null, baseDirty: true, ctx: null,
      undo: [], redo: [],
      dirty: false, busy: false, savedOnce: false, lastOutputs: [],
      pendingText: null, prevFocus: prevFocus, resolve: null,
      modal: null, content: null, suggestSlot: null, messageSlot: null, closeX: null,
      dialog: null, stage: null, wrap: null, canvas: null, textInput: null,
      hint: null, delBtn: null, side: null, sideScroll: null, dirtyTag: null,
      saveBtn: null, closeBtn: null, resizeHandler: null
    };

    var modal = el('div', { cls: 'dim-root', attrs: { id: MODAL_ID, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'dim-title' } });
    var backdrop = el('div', { cls: 'dim-backdrop' });
    var dialog = el('div', { cls: 'dim-dialog', attrs: { tabindex: '-1' } });
    var header = el('header', { cls: 'dim-header' });
    var headMain = el('div', { cls: 'dim-head-main' });
    var subText = path + ' · ' + (chapter || '—') + ' / ' + (target || '—');
    headMain.appendChild(el('span', { cls: 'dim-badge', text: '图片标注' }));
    headMain.appendChild(el('h2', { cls: 'dim-title', text: '图片标注与脱敏', attrs: { id: 'dim-title' } }));
    headMain.appendChild(el('div', { cls: 'dim-sub', text: subText, attrs: { title: subText } }));
    var closeX = el('button', { cls: 'dim-close', text: '×', attrs: { type: 'button', 'aria-label': '关闭', title: '关闭（Esc）' } });
    closeX.addEventListener('click', function () { requestClose(s); });
    header.appendChild(headMain);
    header.appendChild(closeX);

    var notices = el('div', { cls: 'dim-notices' });
    var suggestSlot = el('div', { cls: 'dim-slot' });
    var messageSlot = el('div', { cls: 'dim-slot' });
    notices.appendChild(suggestSlot);
    notices.appendChild(messageSlot);
    var content = el('div', { cls: 'dim-content' });

    dialog.appendChild(header);
    dialog.appendChild(notices);
    dialog.appendChild(content);
    modal.appendChild(backdrop);
    modal.appendChild(dialog);

    s.modal = modal;
    s.dialog = dialog;
    s.content = content;
    s.suggestSlot = suggestSlot;
    s.messageSlot = messageSlot;
    s.closeX = closeX;

    backdrop.addEventListener('click', function () { requestClose(s); });
    ['pointerdown', 'click', 'dblclick', 'wheel', 'contextmenu', 'input', 'change'].forEach(function (evt) {
      modal.addEventListener(evt, function (e) { e.stopPropagation(); });
    });
    modal.addEventListener('keydown', function (e) { onModalKeyDown(s, e); });
    modal.addEventListener('keyup', function (e) { e.stopPropagation(); });

    return s;
  }

  function editImage(path, chapter, target) {
    if (typeof path !== 'string' || !path.trim() ||
        (chapter != null && typeof chapter !== 'string') ||
        (target != null && typeof target !== 'string')) {
      console.warn('[doc-image] editImage(path, chapter, target) 需要图片路径与字符串形式的章节、对象 ID');
      return Promise.resolve({ saved: false, error: 'invalid-arguments' });
    }
    var chapterText = typeof chapter === 'string' ? chapter.trim() : '';
    var targetText = typeof target === 'string' ? target.trim() : '';
    if (!document.body) {
      console.warn('[doc-image] 页面尚未就绪，无法打开图片标注');
      return Promise.resolve({ saved: false, error: 'not-ready' });
    }
    if (sess) {
      if (sess.busy) return Promise.resolve({ saved: false, busy: true });
      if (sess.dirty && !window.confirm('当前图片有未保存的标注修改，确定关闭并打开另一张图片吗？')) {
        return Promise.resolve({ saved: false, cancelled: true });
      }
      closeSession(sess);
    }

    var pathText = path.trim();
    var s = createSession(pathText, chapterText, targetText);
    sess = s;
    return new Promise(function (resolve) {
      s.resolve = resolve;
      document.body.appendChild(s.modal);
      try { s.dialog.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
      loadSession(s);
    });
  }

  window.editImage = editImage;
  window.docImage = { editImage: editImage, version: '1.0' };
})();
