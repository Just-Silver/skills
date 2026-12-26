/* 职责：离线交付文档的阅读交互（目录、滚动定位、交叉引用返回、全文搜索、计算器重置）与预览圈选桥接；不写：文档正文、读者状态持久化。 */
(function () {
  'use strict';

  var config = window.DocPublication || {
    id: '', title: '', theme: 'jade', excerpt: false, preview: false, params: {}, chapters: []
  };
  var docEl = document.documentElement;
  var body = document.body;
  var prefersReduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function qs(selector, root) { return (root || document).querySelector(selector); }
  function qsa(selector, root) { return Array.prototype.slice.call((root || document).querySelectorAll(selector)); }
  function make(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined && text !== null) el.textContent = text;
    return el;
  }
  function decodeHash(href) {
    var raw = (href || '').replace(/^#/, '');
    try { return decodeURIComponent(raw); } catch (err) { return raw; }
  }
  function prefersInstant() { return prefersReduced ? 'auto' : 'smooth'; }
  function scrollToEl(el, smooth) {
    if (!el) return;
    var offset = window.innerWidth <= 900 ? 64 : 72;
    var top = Math.max(0, el.getBoundingClientRect().top + window.pageYOffset - offset);
    if (!smooth || prefersReduced) {
      scrollWindowTo(top);
      return;
    }
    try {
      window.scrollTo({ top: top, behavior: 'smooth' });
    } catch (err) {
      scrollWindowTo(top);
    }
  }
  function scrollWindowTo(top) {
    var root = document.documentElement;
    var previous = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    try { window.scrollTo(0, Math.max(0, top)); } finally { root.style.scrollBehavior = previous; }
  }
  function scrollIntoViewInstant(el, block) {
    if (!el) return;
    var root = document.documentElement;
    var previous = root.style.scrollBehavior;
    root.style.scrollBehavior = 'auto';
    try {
      if (el.scrollIntoView) el.scrollIntoView({ block: block || 'start' });
      else window.scrollTo(0, el.getBoundingClientRect().top + window.pageYOffset);
    } catch (err) {
      try { el.scrollIntoView(); } catch (err2) { }
    } finally {
      root.style.scrollBehavior = previous;
    }
  }
  function setSpyOverride(id) {
    var el = id ? document.getElementById(id) : null;
    if (!el || !el.closest || !el.closest('.chapter')) return;
    spyOverrideId = id;
    spyOverrideAt = Date.now();
    updateSpy(false);
  }
  var flashTimers = typeof WeakMap === 'function' ? new WeakMap() : null;
  function flash(el) {
    if (!el || !el.classList) return;
    el.classList.remove('doc-flash');
    try { void el.offsetWidth; } catch (err) { }
    el.classList.add('doc-flash');
    if (flashTimers) {
      var old = flashTimers.get(el);
      if (old) clearTimeout(old);
      var timer = setTimeout(function () { el.classList.remove('doc-flash'); }, 1750);
      flashTimers.set(el, timer);
    } else {
      setTimeout(function () { el.classList.remove('doc-flash'); }, 1750);
    }
  }
  function clamp(value, min, max) {
    if (value < min) return min;
    if (value > max) return max;
    return value;
  }
  function round2(value) { return Math.round(value * 100) / 100; }

  var content = qs('#content');
  var toc = qs('#toc');
  var tocChapters = qsa('.toc-chapter');
  var mobileQuery = window.matchMedia ? window.matchMedia('(max-width: 900px)') : null;
  var manualCollapsed = {};
  var tocTouched = false;

  function tocChapterEl(id) {
    for (var i = 0; i < tocChapters.length; i++) {
      if (tocChapters[i].getAttribute('data-toc-chapter') === id) return tocChapters[i];
    }
    return null;
  }
  function isChapterExpanded(id) {
    var li = tocChapterEl(id);
    return !!(li && li.classList.contains('expanded'));
  }
  function setChapterExpanded(id, expanded) {
    var li = tocChapterEl(id);
    if (!li) return;
    li.classList.toggle('expanded', !!expanded);
    var btn = qs('.toc-chapter-title', li);
    if (btn) btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
    var list = qs('.toc-sections', li);
    if (list) {
      if (expanded) list.removeAttribute('hidden');
      else list.setAttribute('hidden', '');
    }
  }
  function expandOnly(id) {
    tocChapters.forEach(function (li) {
      setChapterExpanded(li.getAttribute('data-toc-chapter'), li.getAttribute('data-toc-chapter') === id);
    });
  }
  function expandAll() {
    tocChapters.forEach(function (li) { setChapterExpanded(li.getAttribute('data-toc-chapter'), true); });
    manualCollapsed = {};
  }
  function collapseAll() {
    tocChapters.forEach(function (li) {
      var id = li.getAttribute('data-toc-chapter');
      setChapterExpanded(id, false);
      manualCollapsed[id] = true;
    });
  }

  function initToc() {
    qsa('.toc-chapter-title').forEach(function (btn) {
      btn.addEventListener('click', function () {
        tocTouched = true;
        var id = btn.getAttribute('data-toc-toggle');
        var next = !isChapterExpanded(id);
        setChapterExpanded(id, next);
        if (next) delete manualCollapsed[id];
        else manualCollapsed[id] = true;
      });
    });
    var expandBtn = qs('#toc-expand');
    var collapseBtn = qs('#toc-collapse');
    if (expandBtn) expandBtn.addEventListener('click', function () { tocTouched = true; expandAll(); });
    if (collapseBtn) collapseBtn.addEventListener('click', function () { tocTouched = true; collapseAll(); });
  }

  /* 移动端侧栏 */
  function initMobile() {
    var menuBtn = qs('#menu-toggle');
    var closeBtn = qs('#sidebar-close');
    var scrim = qs('#sidebar-scrim');
    var searchBtn = qs('#mobile-search');
    function openSidebar() {
      body.classList.add('sidebar-open');
      if (scrim) scrim.hidden = false;
      if (menuBtn) menuBtn.setAttribute('aria-expanded', 'true');
    }
    function closeSidebar() {
      body.classList.remove('sidebar-open');
      if (scrim) scrim.hidden = true;
      if (menuBtn) menuBtn.setAttribute('aria-expanded', 'false');
    }
    window.__docCloseSidebar = closeSidebar;
    if (menuBtn) menuBtn.addEventListener('click', openSidebar);
    if (closeBtn) closeBtn.addEventListener('click', closeSidebar);
    if (scrim) scrim.addEventListener('click', closeSidebar);
    if (searchBtn) searchBtn.addEventListener('click', function () {
      openSidebar();
      var input = qs('#doc-search');
      setTimeout(function () { if (input) { input.focus(); input.select(); } }, 30);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && body.classList.contains('sidebar-open')) closeSidebar();
    });
  }
  function closeSidebarIfMobile() {
    if (mobileQuery && mobileQuery.matches && window.__docCloseSidebar) window.__docCloseSidebar();
  }

  /* 滚动定位：当前章、当前小节与位置通知 */
  var headingEls = [];
  var activeChapterId = '';
  var activeTargetId = '';
  var spyScheduled = false;
  var initializedSpy = false;
  var lastSentPosition = '';
  var spyOverrideId = '';
  var spyOverrideAt = 0;

  function initHeadings() {
    qsa('.chapter').forEach(function (chapter) {
      var chapterId = chapter.getAttribute('data-chapter');
      qsa('h1[id], h2[id], h3[id]', chapter).forEach(function (heading) {
        headingEls.push({ el: heading, id: heading.id, chapterId: chapterId });
      });
    });
  }

  function postToParent(message) {
    if (!window.parent || window.parent === window) return;
    try { window.parent.postMessage(message, '*'); } catch (err) { }
  }

  function updateSpy(initial) {
    spyScheduled = false;
    if (!headingEls.length) return;
    var threshold = window.innerWidth <= 900 ? 84 : 112;
    var active = null;
    if (spyOverrideId) {
      for (var oi = 0; oi < headingEls.length; oi++) {
        if (headingEls[oi].id === spyOverrideId) {
          var or = headingEls[oi].el.getBoundingClientRect();
          if (Date.now() - spyOverrideAt < 2500 || (or.bottom > 4 && or.top < window.innerHeight * 0.8)) active = headingEls[oi];
          else spyOverrideId = '';
          break;
        }
      }
      if (!active && spyOverrideId) spyOverrideId = '';
    }
    if (!active) {
      active = headingEls[0];
      for (var i = 0; i < headingEls.length; i++) {
        var top = headingEls[i].el.getBoundingClientRect().top;
        if (top <= threshold) active = headingEls[i];
        else break;
      }
      if (window.innerHeight + window.pageYOffset >= document.documentElement.scrollHeight - 4) {
        active = headingEls[headingEls.length - 1];
      }
    }
    var chapterChanged = active.chapterId !== activeChapterId;
    var targetChanged = active.id !== activeTargetId;
    activeChapterId = active.chapterId;
    activeTargetId = active.id;

    qsa('.toc-chapter').forEach(function (li) {
      li.classList.toggle('current', li.getAttribute('data-toc-chapter') === activeChapterId);
    });
    qsa('.toc-sections a').forEach(function (link) {
      var isActive = link.getAttribute('data-toc-link') === activeTargetId;
      link.classList.toggle('active', isActive);
      if (isActive) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
    if (!initial && !manualCollapsed[activeChapterId] && !isChapterExpanded(activeChapterId)) {
      setChapterExpanded(activeChapterId, true);
    }
    if (initializedSpy || initial) {
      if (config.preview) {
        var key = activeChapterId + '\u0000' + activeTargetId;
        if (key !== lastSentPosition || initial) {
          lastSentPosition = key;
          postToParent({ type: 'position', chapter: activeChapterId, target: activeTargetId });
        }
      }
    }
  }

  function scheduleSpy() {
    if (spyScheduled) return;
    spyScheduled = true;
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    raf(function () { updateSpy(false); });
  }

  function initSpy() {
    initHeadings();
    window.addEventListener('scroll', scheduleSpy, { passive: true });
    window.addEventListener('resize', scheduleSpy);
    window.addEventListener('wheel', function () { spyOverrideId = ''; }, { passive: true });
    window.addEventListener('touchmove', function () { spyOverrideId = ''; }, { passive: true });
    window.addEventListener('keydown', function (event) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'PageDown' || event.key === 'PageUp' || event.key === 'Home' || event.key === 'End' || event.key === ' ') {
        spyOverrideId = '';
      }
    });
    updateSpy(true);
    initializedSpy = true;
    if (activeChapterId) expandOnly(activeChapterId);
    window.addEventListener('load', function () {
      setTimeout(function () {
        updateSpy(false);
        if (!tocTouched && activeChapterId) expandOnly(activeChapterId);
        if (config.preview) {
          lastSentPosition = '';
          updateSpy(false);
        }
      }, 0);
    });
  }

  /* 交叉引用：跳转、返回来源小节、浏览器后退 */
  var backBar = qs('#back-bar');
  var navStack = [];
  var navSeq = 0;

  function sectionLabelFor(el) {
    if (!el || !el.closest) return '';
    var chapter = el.closest('.chapter');
    if (!chapter) return '';
    var part = el.closest('.chapter-part');
    var heading = part ? qs('h2[id], h3[id]', part) : null;
    if (heading) {
      var num = qs('.sec-num', heading);
      if (num && num.textContent.trim()) return num.textContent.trim();
    }
    var chNum = qs('.chapter-num', chapter);
    var h1 = qs('h1', chapter);
    var title = h1 ? h1.textContent.trim() : '';
    var prefix = chNum ? chNum.textContent.trim() : '';
    return (prefix + (prefix && title ? ' ' : '') + title).trim() || (config.title || '上一处');
  }

  function showBackBar(label) {
    if (!backBar) return;
    backBar.textContent = '返回 ' + (label || '上一处');
    backBar.hidden = false;
  }
  function hideBackBar() {
    if (backBar) backBar.hidden = true;
  }

  function pushNav(linkEl, targetId) {
    var label = sectionLabelFor(linkEl);
    var entry = {
      navId: ++navSeq,
      linkEl: linkEl,
      linkId: linkEl && linkEl.id ? linkEl.id : '',
      fromY: window.pageYOffset,
      targetId: targetId,
      fromLabel: label
    };
    navStack.push(entry);
    var state = {
      docNav: true,
      navId: entry.navId,
      target: targetId,
      backLabel: label,
      fromY: entry.fromY,
      fromElId: entry.linkId
    };
    try { history.pushState(state, '', '#' + encodeURIComponent(targetId)); } catch (err) { }
    showBackBar(label);
  }

  function restoreNavEntry(entry, doFlash) {
    if (entry.linkEl && document.documentElement.contains(entry.linkEl)) {
      scrollIntoViewInstant(entry.linkEl, 'center');
      if (doFlash) flash(entry.linkEl);
    } else {
      scrollWindowTo(entry.fromY || 0);
    }
  }

  function handleBackClick() {
    if (history.state && history.state.docNav) {
      history.back();
      return;
    }
    var entry = navStack.pop();
    if (entry) {
      restoreNavEntry(entry, true);
      if (navStack.length) showBackBar(navStack[navStack.length - 1].fromLabel);
      else hideBackBar();
    } else {
      hideBackBar();
    }
  }

  function initNav() {
    try { history.replaceState({ docNav: false }, '', location.href); } catch (err) { }
    if (backBar) backBar.addEventListener('click', handleBackClick);
    window.addEventListener('popstate', function (event) {
      var state = event.state;
      if (state && state.docNav) {
        while (navStack.length && navStack[navStack.length - 1].navId !== state.navId) navStack.pop();
        if (!navStack.length) {
          navStack.push({
            navId: state.navId || ++navSeq,
            linkEl: state.fromElId ? document.getElementById(state.fromElId) : null,
            linkId: state.fromElId || '',
            fromY: state.fromY || 0,
            targetId: state.target,
            fromLabel: state.backLabel
          });
        }
        var target = state.target ? document.getElementById(state.target) : null;
        if (target) {
          scrollToEl(target, false);
          flash(target);
        }
        showBackBar(state.backLabel);
        return;
      }
      var entry = navStack.pop();
      if (entry) {
        restoreNavEntry(entry, true);
        if (navStack.length) showBackBar(navStack[navStack.length - 1].fromLabel);
        else hideBackBar();
      } else {
        hideBackBar();
      }
    });
  }

  function handleHashAnchor(anchor) {
    var href = anchor.getAttribute('href') || '';
    if (href.charAt(0) !== '#') return;
    var targetId = decodeHash(href);
    if (!targetId) return;
    var target = document.getElementById(targetId);
    if (!target) return;

    if (anchor.closest('.toc')) {
      var chLi = anchor.closest('.toc-chapter');
      if (chLi) {
        var chId = chLi.getAttribute('data-toc-chapter');
        if (anchor.closest('.toc-sections')) {
          expandOnly(chId);
          delete manualCollapsed[chId];
        } else if (anchor.classList.contains('toc-jump')) {
          setChapterExpanded(chId, true);
          delete manualCollapsed[chId];
        }
      }
      tocTouched = true;
      scrollToEl(target, true);
      flash(target);
      setSpyOverride(targetId);
      closeSidebarIfMobile();
      return;
    }

    if (content && content.contains(anchor)) {
      pushNav(anchor, targetId);
      scrollToEl(target, false);
      flash(target);
      setSpyOverride(targetId);
      closeSidebarIfMobile();
      return;
    }

    if (anchor.classList.contains('skip-link')) {
      scrollToEl(target, false);
      if (target.focus) { try { target.focus({ preventScroll: true }); } catch (err) { target.focus(); } }
      return;
    }
    scrollToEl(target, true);
    flash(target);
  }

  function initAnchorClicks() {
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var anchor = target.closest('a[href^="#"]');
      if (!anchor) return;
      var href = anchor.getAttribute('href') || '';
      if (!href || href === '#') return;
      var id = decodeHash(href);
      if (!id || !document.getElementById(id)) return;
      event.preventDefault();
      handleHashAnchor(anchor);
    });
  }

  /* 全文搜索（正文与表格，离线索引） */
  var searchInput = qs('#doc-search');
  var searchClearBtn = qs('#search-clear');
  var searchResults = qs('#search-results');
  var searchNav = qs('#search-nav');
  var searchNavPos = qs('#search-nav-pos');
  var searchOverlay = qs('#search-overlay');
  var searchIndex = null;
  var hits = [];
  var currentHit = -1;
  var activeQuery = '';
  var MAX_HITS = 500;

  function headingTitleWithoutNumber(heading) {
    var clone = heading.cloneNode(true);
    qsa('.sec-num', clone).forEach(function (n) { n.parentNode.removeChild(n); });
    return clone.textContent.replace(/\s+/g, ' ').trim();
  }

  function buildSearchIndex() {
    var out = [];
    qsa('.chapter').forEach(function (chapter) {
      var chapterId = chapter.getAttribute('data-chapter');
      var chNumEl = qs('.chapter-num', chapter);
      var chNum = chNumEl ? chNumEl.textContent.trim() : '';
      var h1 = qs('h1', chapter);
      var chTitle = h1 ? h1.textContent.trim() : '';
      var chapterEntry = { id: chapterId, number: chNum, title: chTitle, sections: [] };
      qsa('.chapter-part', chapter).forEach(function (part) {
        var h2 = qs('h2', part);
        var secNumber = chNum;
        var secTitle = chTitle;
        if (h2) {
          var numEl = qs('.sec-num', h2);
          secNumber = numEl ? numEl.textContent.trim() : '';
          secTitle = headingTitleWithoutNumber(h2);
        }
        var nodes = [];
        var text = '';
        var walker = document.createTreeWalker(part, NodeFilter.SHOW_TEXT, {
          acceptNode: function (node) {
            var parent = node.parentElement;
            if (!parent) return NodeFilter.FILTER_REJECT;
            if (!node.nodeValue || !node.nodeValue.length) return NodeFilter.FILTER_REJECT;
            if (parent.closest('.num, .no-search, .chapter-empty, script, style')) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
        });
        var node;
        while ((node = walker.nextNode())) {
          var value = node.nodeValue;
          nodes.push({ node: node, start: text.length, end: text.length + value.length });
          text += value;
        }
        chapterEntry.sections.push({
          id: part.getAttribute('data-scope') || chapterId,
          number: secNumber,
          title: secTitle,
          part: part,
          nodes: nodes,
          text: text,
          lower: text.toLowerCase(),
          chapter: chapterEntry
        });
      });
      out.push(chapterEntry);
    });
    return out;
  }

  function clearOverlay() {
    if (searchOverlay) searchOverlay.textContent = '';
  }

  function updateSearchNav() {
    if (!searchNav || !searchNavPos) return;
    if (!hits.length) {
      searchNav.hidden = true;
      searchNavPos.textContent = '';
      return;
    }
    searchNav.hidden = false;
    if (currentHit >= 0 && currentHit < hits.length)
      searchNavPos.textContent = '第 ' + (currentHit + 1) + ' / ' + hits.length + ' 处';
    else
      searchNavPos.textContent = '共 ' + hits.length + ' 处 · 点击结果定位';
  }

  function setActiveSnippet(index) {
    if (!searchResults) return;
    qsa('.search-snippet.hit-active', searchResults).forEach(function (b) { b.classList.remove('hit-active'); });
    var btn = qs('.search-snippet[data-hit="' + index + '"]', searchResults);
    if (btn) btn.classList.add('hit-active');
  }

  function computeHitRects(hit) {
    var rects = [];
    var nodes = hit.section.nodes;
    for (var i = 0; i < nodes.length; i++) {
      var item = nodes[i];
      if (item.end <= hit.start) continue;
      if (item.start >= hit.end) break;
      var from = Math.max(hit.start, item.start) - item.start;
      var to = Math.min(hit.end, item.end) - item.start;
      if (to <= from) continue;
      try {
        var range = document.createRange();
        range.setStart(item.node, from);
        range.setEnd(item.node, to);
        var list = range.getClientRects();
        for (var j = 0; j < list.length; j++) {
          var r = list[j];
          if (r.width > 0 && r.height > 0) rects.push({ left: r.left, top: r.top, width: r.width, height: r.height });
        }
      } catch (err) { }
    }
    if (!rects.length) {
      var pr = hit.section.part.getBoundingClientRect();
      rects.push({ left: pr.left + 8, top: pr.top + 8, width: Math.max(48, Math.min(pr.width - 16, 260)), height: 24 });
    }
    return rects;
  }

  function goToHit(index) {
    if (!hits.length) return;
    if (index < 0) index = hits.length - 1;
    if (index >= hits.length) index = 0;
    currentHit = index;
    var hit = hits[index];
    spyOverrideId = '';
    clearOverlay();
    var rects = computeHitRects(hit);
    if (searchOverlay) {
      rects.forEach(function (r) {
        var box = make('span', 'search-hit-box');
        box.style.left = (r.left + window.pageXOffset) + 'px';
        box.style.top = (r.top + window.pageYOffset) + 'px';
        box.style.width = r.width + 'px';
        box.style.height = r.height + 'px';
        searchOverlay.appendChild(box);
      });
    }
    setActiveSnippet(index);
    updateSearchNav();
    if (rects.length) {
      var y = rects[0].top + window.pageYOffset - (window.innerWidth <= 900 ? 90 : 120);
      scrollWindowTo(y);
    }
  }

  function stepHit(delta) {
    if (!hits.length) return;
    if (currentHit < 0) goToHit(delta > 0 ? 0 : hits.length - 1);
    else goToHit((currentHit + delta + hits.length) % hits.length);
  }

  function buildSnippetButton(hit, index) {
    var section = hit.section;
    var text = section.text;
    var pre = Math.max(0, hit.start - 26);
    var post = Math.min(text.length, hit.end + 34);
    var btn = make('button', 'search-snippet');
    btn.type = 'button';
    btn.setAttribute('data-hit', String(index));
    btn.setAttribute('title', '跳转到这一处');
    if (pre > 0) btn.appendChild(document.createTextNode('…'));
    btn.appendChild(document.createTextNode(text.slice(pre, hit.start)));
    btn.appendChild(make('mark', '', text.slice(hit.start, hit.end)));
    btn.appendChild(document.createTextNode(text.slice(hit.end, post) + (post < text.length ? '…' : '')));
    return btn;
  }

  function sectionHead(section) {
    var head = make('span', 'search-sec-title');
    if (section.number) head.appendChild(make('span', 'search-sec-num', section.number));
    head.appendChild(document.createTextNode(section.title));
    return head;
  }

  function renderSearchResults(query, truncated) {
    if (!searchResults) return;
    searchResults.textContent = '';
    var summary = make('div', 'search-summary');
    var left = make('span');
    left.appendChild(document.createTextNode('“' + query + '” '));
    left.appendChild(make('strong', '', String(hits.length)));
    left.appendChild(document.createTextNode(' 处匹配'));
    summary.appendChild(left);
    if (hits.length > 0) {
      var actions = make('span', 'search-actions');
      var expand = make('button', '', '全部展开');
      expand.type = 'button';
      expand.setAttribute('data-search-action', 'expand');
      var collapse = make('button', '', '全部收起');
      collapse.type = 'button';
      collapse.setAttribute('data-search-action', 'collapse');
      actions.appendChild(expand);
      actions.appendChild(collapse);
      summary.appendChild(actions);
    }
    searchResults.appendChild(summary);

    if (!hits.length) {
      searchResults.appendChild(make('div', 'search-no-results', '未找到“' + query + '”。可尝试更短的关键词，搜索范围包含正文与表格文字。'));
      return;
    }

    var chapterGroups = [];
    var chapterMap = {};
    hits.forEach(function (hit, index) {
      var ch = hit.section.chapter;
      var cg = chapterMap[ch.id];
      if (!cg) {
        cg = { chapter: ch, count: 0, sections: [], sectionMap: {} };
        chapterMap[ch.id] = cg;
        chapterGroups.push(cg);
      }
      var key = hit.section.id + '\u0000' + hit.section.number + '\u0000' + hit.section.title;
      var sg = cg.sectionMap[key];
      if (!sg) {
        sg = { section: hit.section, hits: [] };
        cg.sectionMap[key] = sg;
        cg.sections.push(sg);
      }
      sg.hits.push(index);
      cg.count++;
    });

    chapterGroups.forEach(function (cg) {
      var group = make('section', 'search-chapter');
      var head = make('div', 'search-chapter-head');
      var titleWrap = make('span', '');
      if (cg.chapter.number) titleWrap.appendChild(make('span', 'search-chapter-num', cg.chapter.number));
      titleWrap.appendChild(document.createTextNode(cg.chapter.title));
      head.appendChild(titleWrap);
      head.appendChild(make('span', 'search-count', cg.count + ' 处'));
      group.appendChild(head);

      cg.sections.forEach(function (sg) {
        var count = sg.hits.length;
        var secHead = sectionHead(sg.section);
        if (count === 1) {
          var single = make('div', 'search-section search-single');
          var singleHead = make('div', 'search-sec-head');
          singleHead.appendChild(secHead);
          singleHead.appendChild(make('span', 'search-count', '1 处'));
          single.appendChild(singleHead);
          single.appendChild(buildSnippetButton(hits[sg.hits[0]], sg.hits[0]));
          group.appendChild(single);
        } else {
          var details = document.createElement('details');
          details.className = 'search-section search-multi';
          var summary = document.createElement('summary');
          summary.className = 'search-sec-head';
          summary.appendChild(secHead);
          summary.appendChild(make('span', 'search-count', count + ' 处'));
          details.appendChild(summary);
          var list = make('div', 'search-snippets');
          sg.hits.forEach(function (hitIndex) {
            list.appendChild(buildSnippetButton(hits[hitIndex], hitIndex));
          });
          details.appendChild(list);
          group.appendChild(details);
        }
      });
      searchResults.appendChild(group);
    });

    if (truncated) {
      searchResults.appendChild(make('div', 'search-truncated', '匹配过多，仅显示前 ' + MAX_HITS + ' 处。请使用更具体的关键词。'));
    }
  }

  function showTocView() {
    if (searchResults) searchResults.hidden = true;
    if (toc) toc.hidden = false;
    if (searchClearBtn) searchClearBtn.hidden = true;
    if (searchNav) searchNav.hidden = true;
    clearOverlay();
  }

  function runSearch(rawQuery) {
    var query = (rawQuery || '').trim();
    activeQuery = query;
    spyOverrideId = '';
    clearOverlay();
    currentHit = -1;
    hits = [];
    if (!query) {
      showTocView();
      return;
    }
    if (!searchIndex) searchIndex = buildSearchIndex();
    var q = query.toLowerCase();
    var qLen = q.length;
    var truncated = false;
    outer:
    for (var i = 0; i < searchIndex.length; i++) {
      var sections = searchIndex[i].sections;
      for (var s = 0; s < sections.length; s++) {
        var sec = sections[s];
        if (!qLen) continue;
        var from = 0;
        while (from <= sec.lower.length) {
          var at = sec.lower.indexOf(q, from);
          if (at < 0) break;
          if (at + qLen <= sec.text.length) {
            hits.push({ section: sec, start: at, end: Math.min(sec.text.length, at + qLen) });
            if (hits.length >= MAX_HITS) { truncated = true; break outer; }
          }
          from = at + Math.max(1, qLen);
        }
      }
    }
    if (searchResults) searchResults.hidden = false;
    if (toc) toc.hidden = true;
    if (searchClearBtn) searchClearBtn.hidden = false;
    renderSearchResults(query, truncated);
    updateSearchNav();
  }

  function clearSearch() {
    if (searchInput) searchInput.value = '';
    runSearch('');
    if (searchInput) searchInput.focus();
  }

  function initSearch() {
    if (!searchInput || !searchResults) return;
    var timer = null;
    searchInput.addEventListener('input', function () {
      clearTimeout(timer);
      timer = setTimeout(function () { runSearch(searchInput.value); }, 90);
    });
    searchInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') {
        event.preventDefault();
        if (timer) { clearTimeout(timer); timer = null; runSearch(searchInput.value); }
        stepHit(event.shiftKey ? -1 : 1);
      } else if (event.key === 'Escape') {
        event.preventDefault();
        clearSearch();
      }
    });
    if (searchClearBtn) searchClearBtn.addEventListener('click', clearSearch);
    searchResults.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var actionBtn = target.closest('[data-search-action]');
      if (actionBtn) {
        var open = actionBtn.getAttribute('data-search-action') === 'expand';
        qsa('details', searchResults).forEach(function (d) { d.open = open; });
        return;
      }
      var snippet = target.closest('.search-snippet');
      if (snippet) {
        var idx = parseInt(snippet.getAttribute('data-hit'), 10);
        if (!isNaN(idx)) goToHit(idx);
      }
    });
    var prev = qs('#hit-prev');
    var next = qs('#hit-next');
    var clearNav = qs('#hit-clear');
    if (prev) prev.addEventListener('click', function () { stepHit(-1); });
    if (next) next.addEventListener('click', function () { stepHit(1); });
    if (clearNav) clearNav.addEventListener('click', clearSearch);
  }

  /* 计算器：重置为文档默认值（不持久化输入） */
  function fireControl(ctrl) {
    try { ctrl.dispatchEvent(new Event('input', { bubbles: true })); } catch (err) { }
    try { ctrl.dispatchEvent(new Event('change', { bubbles: true })); } catch (err) { }
  }
  function resetContainer(container) {
    qsa('input, select, textarea', container).forEach(function (ctrl) {
      if (ctrl.type === 'checkbox' || ctrl.type === 'radio') {
        ctrl.checked = ctrl.defaultChecked;
      } else if (ctrl.tagName === 'SELECT') {
        var anyDefault = false;
        Array.prototype.forEach.call(ctrl.options, function (opt) {
          if (opt.defaultSelected) anyDefault = true;
        });
        Array.prototype.forEach.call(ctrl.options, function (opt) {
          opt.selected = anyDefault ? opt.defaultSelected : opt.index === 0;
        });
      } else {
        ctrl.value = ctrl.defaultValue;
      }
      fireControl(ctrl);
    });
    try { container.dispatchEvent(new CustomEvent('calculator:reset', { bubbles: true })); } catch (err) { }
  }
  function initCalculators() {
    qsa('[data-calculator], .calculator').forEach(function (box) {
      if (!qs('[data-calculator-reset]', box)) {
        var btn = make('button', 'calc-reset', '重置为文档默认值');
        btn.type = 'button';
        btn.setAttribute('data-calculator-reset', '');
        box.appendChild(btn);
      }
    });
    document.addEventListener('click', function (event) {
      var target = event.target;
      if (!target || !target.closest) return;
      var btn = target.closest('[data-calculator-reset]');
      if (!btn) return;
      var container = btn.closest('[data-calculator], .calculator, form');
      if (!container) container = btn.closest('.chapter') || document;
      resetContainer(container);
    });
    document.addEventListener('submit', function (event) {
      var form = event.target;
      if (form && form.closest && form.closest('.chapter')) event.preventDefault();
    });
  }

  /* 预览桥接：定位、圈选标注、位置通知 */
  var markEnabled = false;
  var markLayer = null;
  var markRect = null;
  var markDrag = null;

  function pointInfo(x, y) {
    if (document.caretRangeFromPoint) {
      var range = document.caretRangeFromPoint(x, y);
      if (range) return { node: range.startContainer, offset: range.startOffset };
    }
    if (document.caretPositionFromPoint) {
      var pos = document.caretPositionFromPoint(x, y);
      if (pos) return { node: pos.offsetNode, offset: pos.offset };
    }
    return null;
  }
  function elementFromPointInfo(info, x, y) {
    if (info && info.node) {
      var node = info.node;
      var el = node.nodeType === 1 ? node : node.parentElement;
      if (el) return el;
    }
    var direct = document.elementFromPoint(x, y);
    return direct || null;
  }
  function buildSelectionMessage(x1, y1, x2, y2) {
    var left = Math.min(x1, x2), top = Math.min(y1, y2);
    var width = Math.abs(x2 - x1), height = Math.abs(y2 - y1);
    if (width < 5 && height < 5) return null;
    var startInfo = pointInfo(left, top);
    var startEl = elementFromPointInfo(startInfo, left, top);
    if (!startEl || !startEl.closest) return null;
    var chapter = startEl.closest('.chapter');
    if (!chapter) return null;
    var chapterId = chapter.getAttribute('data-chapter') || '';
    var targetId = chapterId;
    var scopeEl = chapter;
    var obj = startEl.closest('figure[id], table[id], .formula-block[id]');
    if (obj && chapter.contains(obj)) {
      targetId = obj.id;
      scopeEl = obj;
    } else {
      var part = startEl.closest('.chapter-part');
      if (part) {
        scopeEl = part;
        targetId = part.getAttribute('data-scope') || chapterId;
      }
    }
    var sr = scopeEl.getBoundingClientRect();
    if (sr.width <= 0 || sr.height <= 0) return null;
    var xPct = clamp(((left - sr.left) / sr.width) * 100, 0, 100);
    var yPct = clamp(((top - sr.top) / sr.height) * 100, 0, 100);
    var wPct = clamp((width / sr.width) * 100, 0, 100 - xPct);
    var hPct = clamp((height / sr.height) * 100, 0, 100 - yPct);

    var selectedText = '';
    try {
      var endInfo = pointInfo(left + width, top + height);
      if (startInfo && endInfo) {
        var range = document.createRange();
        range.setStart(startInfo.node, startInfo.offset);
        range.setEnd(endInfo.node, endInfo.offset);
        selectedText = range.toString().replace(/\s+/g, ' ').trim();
      }
    } catch (err) { }
    if (!selectedText) {
      selectedText = (startEl.getAttribute('aria-label') || startEl.textContent || '').replace(/\s+/g, ' ').trim();
    }
    if (selectedText.length > 320) selectedText = selectedText.slice(0, 320) + '…';
    return {
      type: 'selection',
      chapter: chapterId,
      target: targetId,
      text: selectedText || '圈选区域',
      rect: [round2(xPct), round2(yPct), round2(wPct), round2(hPct)]
    };
  }
  function setMarkEnabled(enabled) {
    markEnabled = !!enabled;
    if (markEnabled && !markLayer) {
      markLayer = make('div', 'doc-mark-layer');
      markLayer.style.cssText = 'position:fixed;inset:0;z-index:2147483000;cursor:crosshair;touch-action:none;display:none;';
      markRect = make('div', 'doc-mark-rect');
      markRect.style.cssText = 'position:fixed;display:none;border:2px solid #0f766e;background:rgba(15,118,110,.15);border-radius:3px;box-sizing:border-box;pointer-events:none;';
      markLayer.appendChild(markRect);
      document.body.appendChild(markLayer);
      markLayer.addEventListener('pointerdown', onMarkDown);
      window.addEventListener('pointermove', onMarkMove, { passive: false });
      window.addEventListener('pointerup', onMarkUp);
      window.addEventListener('pointercancel', onMarkUp);
    }
    body.classList.toggle('mark-mode', markEnabled);
    if (markLayer) {
      markLayer.style.display = markEnabled ? 'block' : 'none';
      markLayer.style.pointerEvents = markEnabled ? 'auto' : 'none';
      if (!markEnabled) {
        markDrag = null;
        if (markRect) markRect.style.display = 'none';
      }
    }
  }
  function onMarkDown(event) {
    if (!markEnabled) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    event.preventDefault();
    markDrag = { x: event.clientX, y: event.clientY, pointerId: event.pointerId };
    if (markLayer && markDrag.pointerId !== undefined && markLayer.setPointerCapture) {
      try { markLayer.setPointerCapture(markDrag.pointerId); } catch (err) { }
    }
    if (markRect) {
      markRect.style.display = 'block';
      markRect.style.left = event.clientX + 'px';
      markRect.style.top = event.clientY + 'px';
      markRect.style.width = '0px';
      markRect.style.height = '0px';
    }
  }
  function onMarkMove(event) {
    if (!markDrag || !markRect) return;
    event.preventDefault();
    var left = Math.min(markDrag.x, event.clientX);
    var top = Math.min(markDrag.y, event.clientY);
    markRect.style.left = left + 'px';
    markRect.style.top = top + 'px';
    markRect.style.width = Math.abs(event.clientX - markDrag.x) + 'px';
    markRect.style.height = Math.abs(event.clientY - markDrag.y) + 'px';
  }
  function onMarkUp(event) {
    if (!markDrag) return;
    var drag = markDrag;
    markDrag = null;
    if (event && event.preventDefault) event.preventDefault();
    if (markRect) markRect.style.display = 'none';
    var x1 = drag.x, y1 = drag.y, x2 = event.clientX, y2 = event.clientY;
    if (markLayer) {
      markLayer.style.display = 'none';
      markLayer.style.pointerEvents = 'none';
    }
    var message = null;
    try { message = buildSelectionMessage(x1, y1, x2, y2); } catch (err) { message = null; }
    if (message) postToParent(message);
    setTimeout(function () {
      if (markEnabled && markLayer) {
        markLayer.style.display = 'block';
        markLayer.style.pointerEvents = 'auto';
      }
    }, 0);
  }
  function initPreviewBridge() {
    if (!config.preview) return;
    window.addEventListener('message', function (event) {
      var data = event.data;
      if (!data || typeof data !== 'object') return;
      if (data.type === 'goto' && typeof data.id === 'string') {
        var target = document.getElementById(data.id);
        if (target) {
          var ch = target.closest('.chapter');
          if (ch) {
            var cid = ch.getAttribute('data-chapter');
            if (!isChapterExpanded(cid)) setChapterExpanded(cid, true);
          }
          scrollToEl(target, false);
          flash(target);
          setSpyOverride(data.id);
        }
      } else if (data.type === 'mark') {
        setMarkEnabled(!!data.enabled);
      }
    });
    window.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && markEnabled) {
        setMarkEnabled(false);
        postToParent({ type: 'mark', enabled: false });
      }
    });
  }

  function init() {
    initToc();
    initMobile();
    initSpy();
    initSearch();
    initNav();
    initAnchorClicks();
    initCalculators();
    initPreviewBridge();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
