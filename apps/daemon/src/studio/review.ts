// Offline review sheet: one self-contained HTML with the prototype in a
// sandboxed iframe, the rule list and the flow. Ported from onePRD's
// aiprd-review.ts (MIT); markup is static and user text only reaches the DOM
// through textContent, so escaping the single JSON block is the whole
// injection boundary.
import type { RuleStatus, StudioReviewInput } from '@open-design/contracts/studio';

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

// Runs inside the sandboxed prototype: reports which annotated element was
// clicked. `manual` holds hand-drawn anchors as bare CSS selectors (stored as
// "@<selector>") because those markers never reach the exported html. It never
// blocks the prototype's own handlers.
const BRIDGE =
  '(function(manual){' +
  'function hit(node){' +
  'while(node&&node.nodeType===1){' +
  'var anchor=node.getAttribute("data-aiprd");' +
  'if(anchor)return anchor;' +
  'for(var i=0;i<manual.length;i++){try{if(node.matches(manual[i]))return "@"+manual[i]}catch(e){}}' +
  'node=node.parentElement;' +
  '}return null;' +
  '}' +
  'document.addEventListener("click",function(e){var anchor=hit(e.target);' +
  'if(anchor)parent.postMessage({type:"aiprd-anchor",anchor:anchor},"*")},true);' +
  '})';

export const REVIEW_SCRIPT = `(function () {
  var data = JSON.parse(document.getElementById('aiprd-data').textContent);
  var labels = ${JSON.stringify(STATUS_LABEL)};
  var pages = data.pages || [];
  var cards = [];
  var pagesEl = document.getElementById('pages');
  var rulesEl = document.getElementById('rules');
  var detailEl = document.getElementById('detail');
  var flowEl = document.getElementById('flow');
  var issuesEl = document.getElementById('issues');
  var titleEl = document.getElementById('page-title');
  var contextEl = document.getElementById('page-context');
  var previewEl = document.querySelector('.preview iframe');
  function el(tag, cls, content) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (content != null) node.textContent = content;
    return node;
  }
  function resetDetail() {
    detailEl.textContent = '';
    detailEl.appendChild(el('p', 'hint', '点选左侧规则，或点原型中的标注，查看需求与验收。'));
  }
  function showRule(rule) {
    cards.forEach(function (item) {
      item.card.setAttribute('aria-current', item.rule === rule ? 'true' : 'false');
    });
    detailEl.textContent = '';
    detailEl.appendChild(el('p', 'eyebrow', '规则 ' + rule.number));
    detailEl.appendChild(el('h2', null, rule.title));
    detailEl.appendChild(el('p', 'status ' + rule.status, labels[rule.status]));
    detailEl.appendChild(el('h3', null, '需求'));
    detailEl.appendChild(el('p', null, rule.detail || '未写明'));
    detailEl.appendChild(el('h3', null, '验收'));
    detailEl.appendChild(el('p', null, rule.acceptance || '未写明'));
    detailEl.appendChild(el('h3', null, '界面锚点'));
    detailEl.appendChild(el('p', 'mono', rule.anchor || '仅文档，无界面锚点'));
  }
  function renderRules(rules) {
    rulesEl.textContent = '';
    cards = [];
    if (rules.length === 0) {
      rulesEl.appendChild(el('p', 'hint', '本页暂未关联规则。'));
      return;
    }
    rules.forEach(function (rule) {
      var card = el('button', 'rule');
      card.type = 'button';
      card.appendChild(el('span', 'num', String(rule.number)));
      var body = el('span', 'body');
      body.appendChild(el('strong', null, rule.title));
      body.appendChild(el('small', null, labels[rule.status] + (rule.anchor ? ' · 锚点 ' + rule.anchor : ' · 仅文档')));
      card.appendChild(body);
      card.addEventListener('click', function () { showRule(rule); });
      rulesEl.appendChild(card);
      cards.push({ card: card, rule: rule });
    });
  }
  function renderFlow(page) {
    flowEl.textContent = '';
    var names = {};
    page.nodes.forEach(function (node) { names[node.id] = node.label; });
    var items = page.edges.map(function (edge) {
      return el('li', null, (names[edge.from] || edge.from) + ' → ' + (names[edge.to] || edge.to) + '（' + edge.label + '）');
    });
    if (items.length === 0) items.push(el('li', null, '暂无线条。'));
    items.forEach(function (item) { flowEl.appendChild(item); });
  }
  function renderContext(page) {
    titleEl.textContent = page.title;
    contextEl.textContent = '';
    contextEl.appendChild(el('p', null, '背景：' + (page.background || '未写明')));
    contextEl.appendChild(el('p', null, '目标：' + (page.goal || '未写明')));
  }
  var bridgeCode = ${JSON.stringify(BRIDGE)};
  function manualSelectors(page) {
    var out = [];
    (page.rules || []).forEach(function (rule) {
      var anchor = rule && rule.anchor;
      if (typeof anchor !== 'string' || anchor.charAt(0) !== '@' || anchor.length < 2) return;
      var selector = anchor.slice(1);
      if (out.indexOf(selector) < 0) out.push(selector);
    });
    return out;
  }
  function withBridge(html, selectors) {
    // Escaped JSON keeps a selector from closing the script tag.
    var list = JSON.stringify(selectors || []).replace(/</g, '\\\\u003c').replace(/>/g, '\\\\u003e');
    var script = '<scr' + 'ipt>' + bridgeCode + '(' + list + ');</scr' + 'ipt>';
    return /<\\/body>/i.test(html) ? html.replace(/<\\/body>/i, script + '</body>') : html + script;
  }
  function showPage(index) {
    var page = pages[index];
    if (!page) return;
    for (var i = 0; i < pagesEl.children.length; i++) {
      pagesEl.children[i].setAttribute('aria-current', i === index ? 'true' : 'false');
    }
    renderContext(page);
    previewEl.srcdoc = withBridge(page.html, manualSelectors(page));
    renderRules(page.rules);
    renderFlow(page);
    resetDetail();
  }
  pages.forEach(function (page, index) {
    var button = el('button', 'page');
    button.type = 'button';
    button.setAttribute('data-page', String(index));
    button.appendChild(el('span', null, page.title));
    button.appendChild(el('span', 'count', String(page.rules.length)));
    button.addEventListener('click', function () { showPage(index); });
    pagesEl.appendChild(button);
  });
  (data.issues || []).forEach(function (issue) { issuesEl.appendChild(el('li', null, issue)); });
  if (issuesEl.children.length === 0) issuesEl.hidden = true;
  window.addEventListener('message', function (event) {
    var payload = event.data || {};
    if (payload.type !== 'aiprd-anchor' || typeof payload.anchor !== 'string') return;
    var win = previewEl.contentWindow;
    if (event.source && win && event.source !== win) return;
    for (var i = 0; i < cards.length; i++) {
      if (cards[i].rule.anchor === payload.anchor) { showRule(cards[i].rule); return; }
    }
  });
  var target = /^#page=([1-9][0-9]*)$/.exec(window.location.hash);
  var first = target ? Number(target[1]) - 1 : 0;
  showPage(first < pages.length ? first : 0);
})();`;

function escapeHtml(value: string): string {
  const map: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  };
  return value.replace(/[&<>"']/gu, (char) => map[char] as string);
}

export function reviewDocument(input: StudioReviewInput): string {
  const data = JSON.stringify({
    title: input.title,
    issues: input.issues,
    pages: input.pages,
  }).replace(/[<>]/gu, (char) => (char === '<' ? '\\u003c' : '\\u003e'));
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.title)} 评审</title>
<style>
:root{--ink:#14211f;--muted:#5b6b68;--line:#dfe7e4;--bg:#f3f6f5;--card:#fff;--brand:#0f766e;--question:#b45309;--draft:#475569}
*{box-sizing:border-box}
body{margin:0;font:14px/1.6 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:var(--ink);background:var(--bg)}
header{padding:28px 32px 20px;background:var(--card);border-bottom:1px solid var(--line)}
h1{margin:6px 0 8px;font-size:22px;letter-spacing:-0.01em}
p{margin:4px 0}
.eyebrow{margin:0;color:var(--brand);font-size:12px;letter-spacing:.12em}
.sub{color:var(--muted)}
#issues{margin:10px 0 0;padding-left:18px;color:var(--question)}
nav{display:flex;flex-direction:column;gap:6px;padding:20px 16px;border-right:1px solid var(--line);background:var(--card);min-height:60vh}
nav button{display:flex;justify-content:space-between;align-items:center;gap:8px;padding:8px 12px;border:1px solid transparent;border-radius:10px;background:transparent;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
nav button:hover{background:#eef4f2}
nav button[aria-current="true"]{background:#e3f2ef;border-color:#bfe3dc;color:var(--brand);font-weight:600}
nav .count{color:var(--muted);font-size:12px}
main{display:grid;grid-template-columns:220px minmax(0,1fr) minmax(560px,640px);align-items:start}
.preview{min-width:0;padding:20px;border-right:1px solid var(--line)}
.preview iframe{width:100%;height:56vh;border:1px solid var(--line);border-radius:12px;background:var(--card)}
#page-title{margin:0 0 4px;font-size:15px;font-weight:600}
#page-context{color:var(--muted);font-size:13px}
.panel{display:grid;grid-template-columns:minmax(0,1fr) 300px;align-items:start;min-width:0}
.rules-col{min-width:0;padding:20px;border-right:1px solid var(--line)}
h2{font-size:15px;margin:4px 0 10px}
h3{font-size:12px;margin:14px 0 4px;color:var(--muted);letter-spacing:.06em}
#rules{display:flex;flex-direction:column;gap:8px}
#rules .rule{display:flex;gap:12px;align-items:flex-start;padding:12px 14px;border:1px solid var(--line);border-radius:12px;background:var(--card);font:inherit;color:var(--ink);text-align:left;cursor:pointer}
#rules .rule:hover{border-color:#bfe3dc}
#rules .rule[aria-current="true"]{border-color:var(--brand);box-shadow:0 0 0 1px var(--brand) inset}
#rules .num{display:inline-flex;align-items:center;justify-content:center;min-width:26px;height:26px;border-radius:999px;background:var(--brand);color:#fff;font-weight:600;font-size:13px}
#rules .body{display:flex;flex-direction:column;gap:2px}
#rules small{color:var(--muted)}
aside{min-width:0;padding:20px;background:var(--card);min-height:56vh;position:sticky;top:0}
aside h2{font-size:16px}
.status{display:inline-block;padding:1px 8px;border-radius:999px;font-size:12px;border:1px solid var(--line)}
.status.confirmed{color:var(--brand);border-color:#bfe3dc;background:#e3f2ef}
.status.question{color:var(--question);border-color:#f3d6ac;background:#fdf5e7}
.status.draft{color:var(--draft)}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;word-break:break-all}
.hint{color:var(--muted)}
#flow{margin:4px 0 0;padding-left:18px;color:var(--muted)}
@media (max-width:1200px){main{grid-template-columns:220px minmax(0,1fr)}.panel{grid-column:1 / -1;border-top:1px solid var(--line)}.preview{border-right:0}}
@media (max-width:900px){main{grid-template-columns:1fr}nav{border-right:0;border-bottom:1px solid var(--line);min-height:0;flex-direction:row;flex-wrap:wrap}.panel{grid-template-columns:1fr}.rules-col{border-right:0;border-bottom:1px solid var(--line)}aside{position:static;min-height:0}}
</style>
</head>
<body>
<header>
<p class="eyebrow">原型需求评审单</p>
<h1>${escapeHtml(input.title)}</h1>
<p class="sub">多页原型、需求规则与流程的离线评审</p>
<ul id="issues" aria-label="待确认问题"></ul>
</header>
<main>
<nav id="pages" aria-label="页面目录"></nav>
<section class="preview">
<p id="page-title"></p>
<div id="page-context"></div>
<iframe title="原型预览" sandbox="allow-scripts"></iframe>
</section>
<div class="panel">
<section class="rules-col">
<h2>需求规则</h2>
<div id="rules"></div>
<h2 style="margin-top:20px">流程</h2>
<ul id="flow"></ul>
</section>
<aside id="detail" aria-live="polite"><p class="hint">点选左侧规则，或点原型中的标注，查看需求与验收。</p></aside>
</div>
</main>
<script type="application/json" id="aiprd-data">${data}</script>
<script>${REVIEW_SCRIPT}</script>
</body>
</html>`;
}
