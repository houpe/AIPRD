// Standalone "PRD 预览" share page: the reading view of onePRD's
// ProjectPreviewPage (page tree | prototype | requirements) as ONE
// self-contained HTML, so a shared link looks like the in-app preview.
// Prototype pages and the project doc reach the DOM only through
// iframe.srcdoc built from the escaped JSON block; every other piece of
// user text is written with textContent, so that block is the whole
// injection boundary (same contract as studio/review.ts).
import { findRealTagOffset, HTML_TAG_PATTERNS } from '@open-design/contracts/runtime/html-injection-points';
import type { ProjectPrd, RuleStatus } from '@open-design/contracts/studio';

const STATUS_LABEL: Record<RuleStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  question: '待确认',
};

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data:',
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

// Base + share-only rules. Everything with a pv-* / oneprd-* class comes
// from the app itself (`css`), so the page follows the app's theme.
const BASE_CSS = String.raw`*,*::before,*::after{box-sizing:border-box}
html,body{height:100%;margin:0}
body{font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--text,#0f172a);background:var(--bg,#fff)}
[hidden]{display:none!important}
.pv-shell{display:flex;height:100vh;overflow:hidden}
.pv-sidebar{flex:0 0 264px;width:264px;overflow:auto;border-right:1px solid var(--border,#e5e7eb)}
.oneprd-prototype{flex:1;min-width:0;display:flex;flex-direction:column}
.oneprd-prototype-stage{position:relative;flex:1;min-height:0}
.oneprd-prototype iframe{display:block;width:100%;height:100%;border:0;background:#fff}
.pv-main{flex:0 0 368px;width:368px;overflow:auto;border-left:1px solid var(--border,#e5e7eb);padding:20px}
.pv-view-switch button:disabled{opacity:.45;cursor:default}
#pv-overlay{position:absolute;inset:0;pointer-events:none}
.pv-share-badge{position:absolute;z-index:3;display:flex;align-items:center;justify-content:center;width:22px;height:22px;padding:0;border:0;border-radius:999px;background:var(--accent,#0f766e);color:#fff;font:600 12px/1 -apple-system,BlinkMacSystemFont,"PingFang SC",sans-serif;cursor:pointer;box-shadow:0 1px 4px rgba(0,0,0,.25);pointer-events:auto;transition:transform .12s ease-out}
.pv-share-badge:hover{transform:scale(1.12)}
.pv-share-badge[aria-current="true"]{box-shadow:0 0 0 3px #fff,0 1px 4px rgba(0,0,0,.25)}
.pv-share-paper{display:block;width:100%;height:72vh;border:0;border-radius:12px;background:#fff}`;

// Runs inside the sandboxed prototype: reports where annotated elements are,
// scrolls to one on request and reports clicks on them. `manual` holds
// hand-drawn anchors as bare CSS selectors ("@<selector>").
const BRIDGE = String.raw`(function (manual) {
  var anchors = [];
  function anchorOf(node) {
    while (node && node.nodeType === 1) {
      var anchor = node.getAttribute('data-aiprd');
      if (anchor) return anchor;
      for (var i = 0; i < manual.length; i++) { try { if (node.matches(manual[i])) return '@' + manual[i]; } catch (e) {} }
      node = node.parentElement;
    }
    return null;
  }
  function nodesFor(anchor) {
    var out = [];
    if (anchor.charAt(0) === '@') {
      try { out = Array.prototype.slice.call(document.querySelectorAll(anchor.slice(1))); } catch (e) { out = []; }
    } else {
      Array.prototype.forEach.call(document.querySelectorAll('[data-aiprd]'), function (node) {
        if (node.getAttribute('data-aiprd') === anchor) out.push(node);
      });
    }
    return out;
  }
  function probe() {
    var out = [];
    anchors.forEach(function (anchor) {
      var nodes = nodesFor(anchor);
      var rect = null, visible = false, label = '';
      if (nodes.length) {
        var box = nodes[0].getBoundingClientRect();
        var style = getComputedStyle(nodes[0]);
        rect = { x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height) };
        visible = box.width > 0 && box.height > 0 && style.visibility !== 'hidden' && box.bottom > 0 && box.right > 0 && box.top < innerHeight && box.left < innerWidth;
        label = (nodes[0].getAttribute('aria-label') || nodes[0].textContent || '').trim().slice(0, 60);
      }
      out.push({ anchor: anchor, count: nodes.length, visible: visible, label: label, x: rect ? rect.x : 0, y: rect ? rect.y : 0, w: rect ? rect.w : 0, h: rect ? rect.h : 0 });
    });
    parent.postMessage({ type: 'pv:rects', rects: out }, '*');
  }
  function focus(anchor) {
    var nodes = nodesFor(anchor);
    if (!nodes.length) return;
    nodes[0].scrollIntoView({ block: 'center', inline: 'nearest' });
    nodes[0].style.outline = '2px solid #0f766e';
    nodes[0].style.outlineOffset = '2px';
    setTimeout(function () { nodes[0].style.outline = ''; nodes[0].style.outlineOffset = ''; }, 1600);
    setTimeout(probe, 400);
  }
  document.addEventListener('click', function (event) {
    var anchor = anchorOf(event.target);
    if (anchor) parent.postMessage({ type: 'pv:anchor', anchor: anchor }, '*');
  }, true);
  window.addEventListener('message', function (event) {
    var message = event.data || {};
    if (message.type === 'pv:probe') { anchors = Array.isArray(message.anchors) ? message.anchors : []; probe(); }
    if (message.type === 'pv:focus' && typeof message.anchor === 'string') focus(message.anchor);
  });
  var queued = false;
  function schedule() {
    if (queued || !anchors.length) return;
    queued = true;
    requestAnimationFrame(function () { queued = false; probe(); });
  }
  window.addEventListener('scroll', schedule, true);
  window.addEventListener('resize', schedule);
})`;

const CHEVRON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" class="od-icon"><path d="M11.9999 13.1714L16.9497 8.22168L18.3639 9.63589L11.9999 15.9999L5.63599 9.63589L7.0502 8.22168L11.9999 13.1714Z"></path></svg>';
const FILE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" focusable="false" class="od-icon"><path d="M21 8V20.9932C21 21.5501 20.5552 22 20.0066 22H3.9934C3.44495 22 3 21.556 3 21.0082V2.9918C3 2.45531 3.4487 2 4.00221 2H14.9968L21 8ZM19 9H14V4H5V20H19V9ZM8 7H11V9H8V7ZM8 11H16V13H8V11ZM8 15H16V17H8V15Z"></path></svg>';

const PAGE_ICON = FILE_ICON.replace('class="od-icon"', 'class="od-icon pv-icon--page"');

// The page: builds the page tree, the requirement panel and the prototype
// badges from #pv-data. ES5 on purpose — it ships as text, not as a module.
const PAGE_SCRIPT = String.raw`(function () {
  var data = JSON.parse(document.getElementById('pv-data').textContent);
  var labels = ${JSON.stringify(STATUS_LABEL)};
  var pages = data.pages || [];
  var navEl = document.getElementById('pv-pages');
  var docBtn = document.getElementById('pv-doc');
  var center = document.getElementById('pv-center');
  var stage = document.getElementById('pv-stage');
  var frame = document.getElementById('pv-frame');
  var overlay = document.getElementById('pv-overlay');
  var main = document.getElementById('pv-main');
  var navButtons = [];
  var current = -1;
  var focusId = null;
  var rectByAnchor = {};
  var anchors = [];
  function el(tag, cls, content) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (content != null) node.textContent = content;
    return node;
  }
  function inline(parent, text) {
    var pattern = /(\*\*[^*]+\*\*|\x60[^\x60]+\x60)/g;
    var source = String(text == null ? '' : text);
    var last = 0;
    var match;
    pattern.lastIndex = 0;
    while ((match = pattern.exec(source))) {
      if (match.index > last) parent.appendChild(document.createTextNode(source.slice(last, match.index)));
      var token = match[0];
      if (token.charAt(0) === '*') parent.appendChild(el('strong', null, token.slice(2, -2)));
      else parent.appendChild(el('code', null, token.slice(1, -1)));
      last = match.index + token.length;
    }
    if (last < source.length) parent.appendChild(document.createTextNode(source.slice(last)));
  }
  // Minimal, injection-safe Markdown: paragraphs, headings, lists, **bold**, \`code\`.
  function markdown(parent, text) {
    var box = el('div', 'oneprd-markdown');
    var list = null;
    var mode = '';
    function close() { list = null; mode = ''; }
    String(text == null ? '' : text).split('\n').forEach(function (raw) {
      var line = raw.replace(/\s+$/, '');
      if (!line.trim()) { close(); return; }
      var heading = /^(#{1,6})\s+(.*)$/.exec(line);
      if (heading) { close(); box.appendChild(el('h' + heading[1].length, null, heading[2])); return; }
      var bullet = /^\s*[-*]\s+(.*)$/.exec(line);
      var numbered = /^\s*\d+[.、)]\s*(.*)$/.exec(line);
      if (bullet || numbered) {
        var next = bullet ? 'ul' : 'ol';
        if (!list || mode !== next) { close(); list = document.createElement(next); mode = next; box.appendChild(list); }
        var item = document.createElement('li');
        inline(item, (bullet || numbered)[1]);
        list.appendChild(item);
        return;
      }
      close();
      var para = document.createElement('p');
      inline(para, line);
      box.appendChild(para);
    });
    parent.appendChild(box);
  }
  function chapter(parent, title, value) {
    if (!value || !value.trim()) return;
    var section = el('section', 'pv-section');
    section.appendChild(el('h3', 'pv-section__title', title));
    section.appendChild(el('p', 'pv-prose', value));
    parent.appendChild(section);
  }
  function currentRules() {
    return (pages[current] && pages[current].prd && pages[current].prd.rules) || [];
  }
  function ruleLabel(rule) {
    var rect = rectByAnchor[rule.anchor];
    if (!rule.anchor) return '未绑定';
    if (rect && rect.count > 1) return '匹配到多个要素';
    if (rect && (rect.count !== 1 || !rect.visible)) return '当前视图未显示';
    return (rect && rect.label) || rule.anchor.replace(/^@/, '');
  }
  function ruleBlocked(rule) {
    var rect = rectByAnchor[rule.anchor];
    return !!(rule.anchor && rect && (rect.count !== 1 || !rect.visible));
  }
  function renderRules(section, rules) {
    if (!rules.length) { section.appendChild(el('p', 'pv-muted', '还没有需求规则。')); return; }
    var list = el('ol', 'pv-rules');
    rules.forEach(function (rule) {
      var item = el('li', 'pv-rule');
      item.id = 'pv-rule-' + rule.id;
      item.setAttribute('aria-current', 'false');
      var head = el('div', 'pv-rule__head');
      head.appendChild(el('span', 'pv-rule__no', String(rule.number)));
      head.appendChild(el('h4', 'pv-rule__title', rule.title || '未命名需求'));
      head.appendChild(el('span', 'pv-status pv-status--' + rule.status, labels[rule.status] || rule.status));
      item.appendChild(head);
      if ((rule.detail || '').trim()) markdown(item, rule.detail);
      if ((rule.acceptance || '').trim()) {
        var acceptance = el('p', 'pv-acceptance');
        acceptance.appendChild(el('span', null, '验收标准'));
        acceptance.appendChild(document.createTextNode(rule.acceptance));
        item.appendChild(acceptance);
      }
      var footer = el('footer', 'pv-rule__target');
      footer.appendChild(el('span', null, '关联要素'));
      var target = el('span', null, ruleLabel(rule));
      target.setAttribute('data-anchor', rule.anchor || '');
      target.title = rule.anchor || '';
      footer.appendChild(target);
      if (rule.anchor) {
        var locate = el('button', 'oneprd-link pv-locate', '定位原型');
        locate.type = 'button';
        locate.disabled = ruleBlocked(rule);
        locate.addEventListener('click', function () { focusRule(rule.id, false); });
        footer.appendChild(locate);
      }
      item.appendChild(footer);
      list.appendChild(item);
    });
    section.appendChild(list);
  }
  function renderFlow(parent, prd) {
    if (!prd.nodes.length) return;
    var section = el('section', 'pv-section');
    var head = el('div', 'pv-section__head');
    head.appendChild(el('h3', 'pv-section__title', '流程'));
    head.appendChild(el('span', 'pv-count', prd.nodes.length + ' 步'));
    section.appendChild(head);
    var steps = el('ol', 'pv-flow');
    var names = {};
    prd.nodes.forEach(function (node) {
      names[node.id] = node.label;
      var step = el('li', 'pv-flow__step');
      step.appendChild(el('span', 'pv-flow__dot'));
      step.appendChild(el('span', null, node.label || '未命名步骤'));
      if (node.ruleIds && node.ruleIds.length) step.appendChild(el('small', null, '关联 ' + node.ruleIds.length + ' 条需求'));
      steps.appendChild(step);
    });
    section.appendChild(steps);
    if (prd.edges.length) {
      var edges = el('ul', 'pv-edges');
      prd.edges.forEach(function (edge) {
        edges.appendChild(el('li', null, (names[edge.from] || edge.from) + ' → ' + (names[edge.to] || edge.to) + (edge.label ? '（' + edge.label + '）' : '')));
      });
      section.appendChild(edges);
    }
    parent.appendChild(section);
  }
  function articleHead(title, path, metaValues) {
    var article = el('article', 'pv-article');
    var head = el('header', 'pv-article__head');
    head.appendChild(el('p', 'pv-path', path));
    head.appendChild(el('h2', 'pv-title', title));
    var meta = el('div', 'pv-meta');
    metaValues.forEach(function (value) { if (value) meta.appendChild(el('span', null, value)); });
    head.appendChild(meta);
    article.appendChild(head);
    return article;
  }
  // The shared page runs in a sandboxed opaque origin, where the History API throws.
  function setHash(hash) {
    try { if (location.hash !== hash) location.hash = hash; } catch (e) {}
  }
  function markNav(active) {
    docBtn.classList.toggle('is-active', active === -1);
    if (active === -1) docBtn.setAttribute('aria-current', 'page'); else docBtn.removeAttribute('aria-current');
    navButtons.forEach(function (button, at) {
      button.classList.toggle('is-active', at === active);
      if (at === active) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
    });
  }
  function showDoc() {
    current = -1;
    focusId = null;
    rectByAnchor = {};
    anchors = [];
    overlay.textContent = '';
    markNav(-1);
    center.hidden = true;
    main.className = 'pv-main pv-main--project';
    main.textContent = '';
    var withPrd = pages.filter(function (page) { return page.prd; }).length;
    var ruleCount = pages.reduce(function (sum, page) { return sum + ((page.prd && page.prd.rules.length) || 0); }, 0);
    var article = articleHead('基础信息', '文档汇总', [withPrd + ' 个页面', ruleCount + ' 条需求']);
    if (data.projectDoc) {
      var paper = document.createElement('iframe');
      paper.className = 'pv-share-paper';
      paper.title = '基础信息';
      paper.setAttribute('sandbox', '');
      paper.srcdoc = data.projectDoc;
      article.appendChild(paper);
    } else {
      article.appendChild(el('p', 'pv-empty', '还没有基础信息文档。'));
    }
    main.appendChild(article);
    setHash('#doc=project');
  }
  function showPage(index) {
    var page = pages[index];
    if (!page) return;
    current = index;
    focusId = null;
    rectByAnchor = {};
    anchors = [];
    overlay.textContent = '';
    markNav(index);
    center.hidden = false;
    main.className = 'pv-main';
    main.textContent = '';
    var prd = page.prd;
    var confirmed = prd ? prd.rules.filter(function (rule) { return rule.status === 'confirmed'; }).length : 0;
    var pending = prd ? prd.rules.filter(function (rule) { return rule.status === 'question'; }).length : 0;
    var article = articleHead(page.title, page.path, [
      page.version != null ? 'v' + page.version : '',
      prd ? prd.rules.length + ' 条需求' : '',
      confirmed ? confirmed + ' 条已确认' : '',
      pending ? pending + ' 条待确认' : '',
    ]);
    if (prd) {
      var body = el('div', 'pv-document');
      chapter(body, '背景', prd.background);
      chapter(body, '目标', prd.goal);
      var section = el('section', 'pv-section');
      var head = el('div', 'pv-section__head');
      head.appendChild(el('h3', 'pv-section__title', '需求规则'));
      head.appendChild(el('span', 'pv-count', String(prd.rules.length)));
      section.appendChild(head);
      renderRules(section, prd.rules);
      body.appendChild(section);
      chapter(body, 'AI 理想态', prd.ideal);
      chapter(body, '测试集', prd.testCases);
      chapter(body, '风险', prd.risks);
      renderFlow(body, prd);
      article.appendChild(body);
    } else {
      article.appendChild(el('p', 'pv-empty', '这个页面还没有保存的 PRD 信息，在项目中打开页面并保存需求后会显示在这里。'));
    }
    main.appendChild(article);
    prd && prd.rules.forEach(function (rule) {
      if (rule.anchor && anchors.indexOf(rule.anchor) < 0) anchors.push(rule.anchor);
    });
    frame.srcdoc = page.bridged;
    setHash('#page=' + (index + 1));
  }
  function focusRule(id, scrollCard) {
    focusId = id;
    var rule = currentRules().filter(function (item) { return item.id === id; })[0];
    if (!rule) return;
    Array.prototype.forEach.call(main.querySelectorAll('.pv-rule'), function (item) {
      item.setAttribute('aria-current', item.id === 'pv-rule-' + id ? 'true' : 'false');
    });
    if (scrollCard) {
      var card = document.getElementById('pv-rule-' + id);
      if (card) card.scrollIntoView({ block: 'nearest' });
    }
    Array.prototype.forEach.call(overlay.children, function (badge) {
      badge.setAttribute('aria-current', badge.getAttribute('data-rule') === id ? 'true' : 'false');
    });
    if (rule.anchor && frame.contentWindow) frame.contentWindow.postMessage({ type: 'pv:focus', anchor: rule.anchor }, '*');
  }
  function probe() {
    if (current >= 0 && anchors.length && frame.contentWindow) frame.contentWindow.postMessage({ type: 'pv:probe', anchors: anchors }, '*');
  }
  function drawBadges(rects) {
    (rects || []).forEach(function (rect) { rectByAnchor[rect.anchor] = rect; });
    var rules = currentRules();
    Array.prototype.forEach.call(main.querySelectorAll('.pv-rule__target [data-anchor]'), function (node) {
      var rule = rules.filter(function (item) { return (item.anchor || '') === node.getAttribute('data-anchor'); })[0];
      if (!rule) return;
      node.textContent = ruleLabel(rule);
      var locate = node.parentNode.querySelector('.pv-locate');
      if (locate) locate.disabled = ruleBlocked(rule);
    });
    overlay.textContent = '';
    if (current < 0) return;
    var base = frame.getBoundingClientRect();
    var origin = stage.getBoundingClientRect();
    rules.forEach(function (rule) {
      var rect = rectByAnchor[rule.anchor];
      if (!rule.anchor || !rect || rect.count !== 1 || !rect.visible) return;
      var badge = el('button', 'pv-share-badge', String(rule.number));
      badge.type = 'button';
      badge.title = rule.title || '';
      badge.setAttribute('data-rule', rule.id);
      badge.setAttribute('aria-current', focusId === rule.id ? 'true' : 'false');
      badge.style.left = (base.left - origin.left + rect.x + rect.w - 11) + 'px';
      badge.style.top = (base.top - origin.top + rect.y - 11) + 'px';
      badge.addEventListener('click', function () { focusRule(rule.id, true); });
      overlay.appendChild(badge);
    });
  }
  pages.forEach(function (page, index) {
    var button = el('button', 'pv-nav-item');
    button.type = 'button';
    button.title = page.path;
    var row = el('span', 'pv-nav-item__row');
    row.innerHTML = ${JSON.stringify(PAGE_ICON)};
    row.appendChild(el('span', 'pv-nav-item__name', page.title));
    if (page.prd && page.prd.rules.length) row.appendChild(el('span', 'pv-nav-item__badge', String(page.prd.rules.length)));
    button.appendChild(row);
    button.addEventListener('click', function () { showPage(index); });
    navEl.appendChild(button);
    navButtons.push(button);
  });
  docBtn.addEventListener('click', showDoc);
  Array.prototype.forEach.call(document.querySelectorAll('.pv-group__toggle'), function (toggle) {
    toggle.addEventListener('click', function () {
      var open = toggle.getAttribute('aria-expanded') === 'true';
      toggle.setAttribute('aria-expanded', open ? 'false' : 'true');
      var children = toggle.parentNode.parentNode.querySelector('.pv-group__children');
      if (children) children.hidden = open;
    });
  });
  frame.addEventListener('load', probe);
  window.addEventListener('resize', function () { drawBadges([]); });
  window.addEventListener('message', function (event) {
    if (!frame.contentWindow || event.source !== frame.contentWindow) return;
    var message = event.data || {};
    if (message.type === 'pv:rects' && Array.isArray(message.rects)) drawBadges(message.rects);
    if (message.type === 'pv:anchor' && typeof message.anchor === 'string') {
      var rule = currentRules().filter(function (item) { return item.anchor === message.anchor; })[0];
      if (rule) focusRule(rule.id, true);
    }
  });
  var paths = pages.map(function (page) { return page.path; });
  var initial = paths.indexOf(data.initialPath);
  if (initial < 0) initial = pages.map(function (page) { return !!page.prd; }).indexOf(true);
  if (location.hash === '#doc=project') showDoc();
  else showPage(initial >= 0 ? initial : 0);
})();`;

function escapeHtml(value: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/gu, (char) => map[char] as string);
}

export type PreviewDocPage = {
  path: string;
  title: string;
  version?: number;
  /** Standalone prototype HTML: local references already inlined. */
  html: string;
  prd: ProjectPrd | null;
};

export type PreviewDocInput = {
  projectName: string;
  pages: PreviewDocPage[];
  /** `oneprd-project.json` 的 html；没有文档时传空串。 */
  projectDoc: string;
  /** pv-* / oneprd-* 样式与主题变量，由应用在分享时收集；为空则只有内置兜底样式。 */
  css: string;
  /** 打开时停在的页面；不在列表里时选第一个带需求的页面。 */
  initialPath?: string;
};

export function previewDocument(input: PreviewDocInput): string {
  // 原型页的桥接脚本由服务端按真实 </body> 位置拼好（见 #7410，不在客户端按文本匹配）。
  const bridged = (html: string, prd: ProjectPrd | null): string => {
    const selectors: string[] = [];
    for (const rule of prd?.rules ?? []) {
      const anchor = rule.anchor;
      if (typeof anchor !== 'string' || anchor.charAt(0) !== '@' || anchor.length < 2) continue;
      const name = anchor.slice(1);
      if (!selectors.includes(name)) selectors.push(name);
    }
    // Escaped JSON keeps a selector from closing the script tag.
    const list = JSON.stringify(selectors).replace(/</gu, '\\u003c').replace(/>/gu, '\\u003e');
    const script = '<scr' + 'ipt>' + BRIDGE + '(' + list + ');</scr' + 'ipt>';
    const bodyClose = findRealTagOffset(html, HTML_TAG_PATTERNS.bodyClose);
    return bodyClose >= 0 ? `${html.slice(0, bodyClose)}${script}${html.slice(bodyClose)}` : html + script;
  };
  const slim = input.pages.map((page) => ({
    path: page.path,
    title: page.title,
    version: page.version,
    html: page.html,
    bridged: bridged(page.html, page.prd),
    prd: page.prd && {
      background: page.prd.background,
      goal: page.prd.goal,
      ideal: page.prd.ideal,
      testCases: page.prd.testCases,
      risks: page.prd.risks,
      rules: page.prd.rules.map((rule) => ({
        id: rule.id, number: rule.number, title: rule.title, detail: rule.detail,
        acceptance: rule.acceptance, status: rule.status, anchor: rule.anchor,
      })),
      nodes: page.prd.nodes.map((node) => ({ id: node.id, label: node.label, ruleIds: node.ruleIds })),
      edges: page.prd.edges.map((edge) => ({ from: edge.from, to: edge.to, label: edge.label })),
    },
  }));
  const data = JSON.stringify({
    projectDoc: input.projectDoc,
    initialPath: input.initialPath ?? '',
    pages: slim,
  }).replace(/[<>]/gu, (char) => (char === '<' ? '\\u003c' : '\\u003e'));
  // Collected CSS comes from the client; a stylesheet cannot close its tag.
  const css = `${BASE_CSS}\n${input.css.replace(/<\//gu, '<\\/')}`;
  const group = (id: string, name: string, count: number, body: string) => `
    <div class="pv-group">
      <div class="pv-group__head"><button type="button" class="pv-group__toggle" aria-expanded="true">${CHEVRON}<span class="pv-group__name">${name}</span><span class="pv-group__count">${count}</span></button></div>
      <div class="pv-group__children" id="${id}">${body}</div>
    </div>`;
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.projectName)} · PRD 预览</title>
<style>${css}</style>
</head>
<body>
<div class="pv-shell">
  <aside class="pv-sidebar" aria-label="项目页面">
    <header class="pv-sidebar__head">
      <span class="pv-eyebrow">PRD 预览</span>
      <h1 class="pv-project">${escapeHtml(input.projectName)}</h1>
      <span class="pv-count">${input.pages.length} 个页面</span>
      <div class="pv-view-switch" role="group" aria-label="预览视图">
        <button type="button" class="is-active" aria-pressed="true">阅读</button>
        <button type="button" aria-pressed="false" disabled title="分享页仅支持阅读视图">画布</button>
        <button type="button" aria-pressed="false" disabled title="分享页仅支持阅读视图">脑图</button>
      </div>
    </header>
    <nav class="pv-tree" aria-label="项目页面">
      ${group('pv-docs', '文档汇总', 1, `<div class="pv-doc-row"><button type="button" id="pv-doc" class="pv-nav-item" title="基础信息">${FILE_ICON}<span class="pv-nav-item__name">基础信息</span></button></div>`)}
      ${group('pv-pages', '页面', input.pages.length, '')}
    </nav>
  </aside>
  <section id="pv-center" class="oneprd-prototype">
    <div id="pv-stage" class="oneprd-prototype-stage"><iframe id="pv-frame" title="原型预览" sandbox="allow-scripts"></iframe><div id="pv-overlay"></div></div>
  </section>
  <main id="pv-main" class="pv-main"></main>
</div>
<script type="application/json" id="pv-data">${data}</script>
<script>${PAGE_SCRIPT}</script>
</body>
</html>`;
}
