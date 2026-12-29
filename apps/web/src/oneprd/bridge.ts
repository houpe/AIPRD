import { STUDIO_LIMITS } from '@open-design/contracts/studio';
import { EDIT_ICON_SELECTOR, MANUAL_EDIT_DISCOVERY_SELECTOR } from '../edit-mode/bridge';

// onePRD 的 iframe 桥：只做点选和定位，不接管原型自身的交互。
//
// 协议（父窗口 ↔ 当前预览 iframe，全部走 window.postMessage）：
//   oneprd:probe  { anchors }        父 → 子：报告这些锚点当前的位置
//   oneprd:rects  { rects }          子 → 父：视口坐标 + 命中数量 + 是否可见
//   oneprd:pick   { on, anchors }    父 → 子：进入/退出点选
//   oneprd:picked { anchor }         子 → 父：点到的 data-aiprd（没有就给空串）
//   oneprd:focus  { anchor }         父 → 子：滚动到该锚点
//   oneprd:pointerdown {}            子 → 父：原型内按下鼠标（只上报不拦截，供父侧浮层判断点在外面）
//   oneprd:escape {}                 子 → 父：非点选态按 Esc（只上报不拦截，供父侧关闭浮层）
// 位移只按视口坐标上报；子文档自己监听滚动/缩放/DOM 变化后重报，父侧不猜。
export const ONEPRD_BRIDGE_SCRIPT = '<script data-oneprd-bridge>' + String.raw`(function () {
  if (window.__oneprdBridge) return;
  window.__oneprdBridge = true;
  var anchors = [];
  var picking = false;
  var editing = false;
  var shortcut = false;
  var hovering = false;
  var selected = '';
  var guide = document.createElement('oneprd-guide');
  guide.setAttribute('aria-hidden', 'true');
  // 锚点上限沿用 STUDIO_LIMITS.id（=120），注入进脚本，避免再写一份魔数。
  var ANCHOR_MAX = ${STUDIO_LIMITS.id};
  var style = document.createElement('style');
  style.textContent = '[data-oneprd-flash]{outline:2px solid #2f6feb !important;outline-offset:1px !important}' +
    'html[data-oneprd-pick],html[data-oneprd-pick] *{cursor:pointer !important}' +
    'html[data-oneprd-pick] body :is(${EDIT_ICON_SELECTOR}){pointer-events:auto !important}' +
    'oneprd-guide{position:fixed;z-index:2147483646;pointer-events:none;box-sizing:border-box;outline:1px dashed #f04142;outline-offset:-1px}' +
    'oneprd-guide::before,oneprd-guide::after{content:"";position:fixed;box-sizing:border-box;border:solid rgb(240 65 66 / 36%);pointer-events:none}' +
    'oneprd-guide::before{left:0;right:0;top:inherit;height:inherit;border-width:1px 0}' +
    'oneprd-guide::after{top:0;bottom:0;left:inherit;width:inherit;border-width:0 1px}';
  (document.head || document.documentElement).appendChild(style);

  function matches(anchor) {
    if (!anchor) return [];
    try {
      var selector = anchor.charAt(0) === '@'
        ? anchor.slice(1)
        : '[data-aiprd="' + anchor.replace(/"/g, '\\"') + '"]';
      return Array.prototype.slice.call(document.querySelectorAll(selector));
    } catch (error) {
      return [];
    }
  }

  function drawGuide() {
    var node = picking || hovering ? document.querySelector('[data-oneprd-hover]') : matches(selected)[0];
    var box = node && node.getBoundingClientRect();
    if (!box || !box.width || !box.height || window.getComputedStyle(node).visibility === 'hidden') {
      guide.remove();
      return;
    }
    if (node.hasAttribute('data-oneprd-flash')) node.removeAttribute('data-oneprd-flash');
    ['left', 'top', 'width', 'height'].forEach(function (key) {
      var value = box[key] + 'px';
      if (guide.style[key] !== value) guide.style[key] = value;
    });
    if (!guide.isConnected) document.documentElement.appendChild(guide);
  }

  function simpleId(node) {
    var id = node && node.getAttribute ? node.getAttribute('id') : '';
    return id && /^[A-Za-z][\w-]*$/.test(id) ? id : '';
  }

  // <seg> = 标签名，同名兄弟多于一个时带 nth-of-type(n)。
  function segOf(node) {
    var tag = node.tagName.toLowerCase(), count = 0, index = 0;
    var parent = node.parentElement;
    if (parent) {
      for (var i = 0; i < parent.children.length; i++) {
        var child = parent.children[i];
        if (child.tagName !== node.tagName) continue;
        count++;
        if (child === node) index = count;
      }
    }
    return count > 1 ? tag + ':nth-of-type(' + index + ')' : tag;
  }

  // 没有 data-aiprd 的元素回退到 @ 选择器，优先最近的稳定 id。
  function pathOf(el) {
    var parts = [], node = el, scope = '';
    while (node && node.nodeType === 1) {
      var id = simpleId(node);
      if (id && document.querySelectorAll('#' + id).length === 1) { scope = '#' + id; break; }
      if (node === document.body) { parts.unshift('body'); break; }
      parts.unshift(segOf(node));
      node = node.parentElement;
    }
    var chain = parts.join('>');
    var full = !chain ? (scope ? '@' + scope : '') : (scope ? '@' + scope + '>' + chain : '@' + chain);
    // 过长的选择器会拖慢父侧解析、也超出锚点上限：回空串让父侧报错，不回传巨大路径。
    return full.length > (editing || shortcut ? 4096 : ANCHOR_MAX) ? '' : full;
  }

  // 弹窗/条件分支里的元素初始不在 DOM；源码里还能找到锚点就说明只是当前视图没渲染。
  function hasAnchorInSource(anchor, source) {
    if (anchor.charAt(0) === '@' || !source) return false;
    return source.indexOf('data-aiprd="' + anchor + '"') >= 0 ||
      source.indexOf("data-aiprd='" + anchor + "'") >= 0 ||
      source.indexOf('data-aiprd=\\"' + anchor + '\\"') >= 0;
  }

  function elementName(node) {
    var name = node.getAttribute('aria-label') || '';
    if (!name) {
      var ids = (node.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean);
      for (var i = 0; i < ids.length; i++) {
        var ref = document.getElementById(ids[i]);
        if (ref) name += ' ' + (ref.textContent || '');
      }
    }
    if (!name && node.labels && node.labels.length) {
      for (var j = 0; j < node.labels.length; j++) name += ' ' + (node.labels[j].textContent || '');
    }
    if (!name && node.id) {
      var explicit = document.querySelector('label[for="' + node.id.replace(/"/g, '\\"') + '"]');
      if (explicit) name = explicit.textContent || '';
    }
    if (!name) name = node.getAttribute('alt') || node.getAttribute('title') || node.getAttribute('placeholder') || '';
    if (!name && !node.childElementCount && !/^(select|textarea|input|table)$/.test(node.localName)) {
      name = node.textContent || '';
    }
    if (!name && node.closest) {
      var control = node.closest('button, a, [role="button"]');
      if (control) name = control.getAttribute('aria-label') || control.textContent || '';
    }
    return name.replace(/\s+/g, ' ').trim().slice(0, 40);
  }

  function elementLabel(node) {
    var tag = node.localName;
    var kinds = {
      button: '按钮', a: '链接', svg: '图标', img: '图片', div: '容器', span: '文本',
      input: '输入框', select: '下拉框', textarea: '多行输入框', option: '选项', label: '标签',
      table: '表格', tr: '表格行', td: '单元格', th: '表头单元格', li: '列表项', ul: '列表',
      ol: '列表', p: '文本', form: '表单', nav: '导航', header: '页头', footer: '页脚',
      main: '主体', h1: '标题', h2: '标题', h3: '标题', h4: '标题', h5: '标题', h6: '标题'
    };
    var kind = kinds[tag] || tag;
    if (tag === 'input') {
      var type = (node.getAttribute('type') || '').toLowerCase();
      var inputKinds = {
        checkbox: '复选框', radio: '单选框', search: '搜索框', file: '文件上传',
        date: '日期选择', 'datetime-local': '日期时间选择', month: '月份选择', week: '周选择',
        time: '时间选择', range: '滑块', color: '颜色选择', submit: '提交按钮',
        reset: '重置按钮', button: '按钮', hidden: '隐藏域'
      };
      kind = inputKinds[type] || kind;
    }
    var name = elementName(node);
    return name ? kind + ' · ' + name : kind;
  }

  function rectOf(anchor, list, source) {
    var node = list[0];
    var box = node ? node.getBoundingClientRect() : null;
    var visible = false;
    if (node && box && box.width > 0 && box.height > 0) {
      var computed = window.getComputedStyle(node);
      visible = computed.visibility !== 'hidden' && computed.display !== 'none';
      // 标题块常占满整行，按文字定位，避免角标被挤到下一行的控件上。
      if (visible && /^H[1-6]$/.test(node.tagName) && node.textContent.trim()) {
        var range = document.createRange();
        range.selectNodeContents(node);
        var textBox = range.getBoundingClientRect?.();
        if (textBox && textBox.width > 0 && textBox.height > 0) box = textBox;
      }
    }
    return {
      anchor: anchor,
      label: list.length === 1 && visible ? elementLabel(node) : '',
      x: box ? box.left : 0,
      y: box ? box.top : 0,
      width: box ? box.width : 0,
      height: box ? box.height : 0,
      count: list.length,
      visible: visible,
      states: node ? (node.getAttribute('data-aiprd-states') || '').split('|').map(function (state) { return state.trim(); }).filter(Boolean) : [],
      deferred: list.length === 0 && hasAnchorInSource(anchor, source),
    };
  }

  // 先报父侧给的锚点，再补扫文档自带的 data-aiprd：
  // 重载那一瞬间父侧 probe 可能还没到，原型里写死的锚点也要能立刻出框。
  function report() {
    if (picking || hovering || selected) drawGuide();
    var seen = Object.create(null), rects = [];
    var source = '';
    function push(anchor, list) {
      if (!anchor || seen[anchor]) return;
      seen[anchor] = true;
      if (!list.length && anchor[0] !== '@' && !source) source = document.documentElement.innerHTML;
      rects.push(rectOf(anchor, list, source));
    }
    anchors.forEach(function (anchor) { push(anchor, matches(anchor)); });
    var marked = document.querySelectorAll('[data-aiprd]');
    for (var i = 0; i < marked.length; i++) {
      var value = marked[i].getAttribute('data-aiprd');
      if (value) push(value, matches(value));
    }
    parent.postMessage({ type: 'oneprd:rects', rects: rects }, '*');
  }

  var queued = 0;
  function schedule() {
    if (queued) return;
    queued = window.setTimeout(function () { queued = 0; report(); }, 120);
  }

  ['scroll', 'resize'].forEach(function (name) {
    window.addEventListener(name, schedule, true);
    window.addEventListener(name, function () { if (picking || hovering || selected) drawGuide(); }, true);
  });
  if (window.MutationObserver) {
    new MutationObserver(schedule).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    });
  }

  // 文档每次重建都是新脚本进程；ready 让父侧在 load 后重发 probe/pick，
  // 消掉「父侧 postMessage 早于本监听器装载」那条竞态。
  function announce() {
    report();
    parent.postMessage({ type: 'oneprd:ready' }, '*');
  }
  if (document.readyState === 'complete') announce();
  else window.addEventListener('load', announce);

  function clearHover() {
    hovering = false;
    var previous = document.querySelector('[data-oneprd-hover]');
    if (previous) previous.removeAttribute('data-oneprd-hover');
    if (!selected) guide.remove();
  }

  function pickTarget(event) {
    if (typeof window.__odEditTarget === 'function') return window.__odEditTarget(event);
    var node = event.target;
    if (!node || !node.closest || node === document.body || node === document.documentElement) return null;
    return node.closest('svg') || node.closest('${MANUAL_EDIT_DISCOVERY_SELECTOR}, input, select, textarea, video, canvas') || node;
  }

  function endShortcut() {
    if (!hovering) return;
    clearHover();
    document.documentElement.removeAttribute('data-oneprd-pick');
  }

  function highlight(event) {
    if (!picking && !(shortcut && (event.metaKey || event.ctrlKey))) return endShortcut();
    var node = pickTarget(event);
    if (node && node.hasAttribute('data-oneprd-hover')) return;
    clearHover();
    hovering = !picking;
    if (hovering) document.documentElement.setAttribute('data-oneprd-pick', '');
    if (node) node.setAttribute('data-oneprd-hover', '');
    drawGuide();
  }
  document.addEventListener('mouseover', highlight, true);
  document.addEventListener('mousemove', function (event) {
    if (shortcut) highlight(event);
  }, true);
  window.addEventListener('blur', endShortcut);
  window.addEventListener('keyup', function (event) {
    if (event.key === 'Meta' || event.key === 'Control') endShortcut();
  }, true);

  document.addEventListener('mouseout', function (event) {
    if (picking && !event.relatedTarget) clearHover();
    if (!event.relatedTarget) endShortcut();
  }, true);

  document.addEventListener('click', function (event) {
    var fast = shortcut && (event.metaKey || event.ctrlKey);
    if (!picking && !fast) return;
    var target = pickTarget(event);
    event.preventDefault();
    event.stopPropagation();
    if (!target) return;
    clearHover();
    picking = false;
    document.documentElement.removeAttribute('data-oneprd-pick');
    if (editing || fast) {
      var selector = pathOf(target);
      if (!selector) {
        if (fast) return;
        picking = true;
        document.documentElement.setAttribute('data-oneprd-pick', '');
        return;
      }
      var copy = target.cloneNode(true);
      copy.querySelectorAll('script,style,oneprd-guide').forEach(function (child) { child.remove(); });
      copy.querySelectorAll('input[type=password],input[type=hidden]').forEach(function (input) { input.removeAttribute('value'); });
      if (copy.matches('input[type=password],input[type=hidden]')) copy.removeAttribute('value');
      var html = copy.outerHTML
        .replace(/\sdata-od-(?:runtime-id|source-path|edit-selected)="[^"]*"/g, '')
        .replace(/\sdata-od-id="path-[^"]*"/g, '')
        .replace(/(?:\?|&amp;)workspaceId=[\w%.-]+&amp;workspaceMemberId=[\w%.-]+/g, '');
      parent.postMessage({ type: 'oneprd:edit', anchor: selector, rect: rectOf(selector, [target]), html: html.slice(0, 12000), truncated: html.length > 12000 }, '*');
      return;
    }
    var anchor = target.getAttribute('data-aiprd') || '';
    if (anchor && matches(anchor).length !== 1) anchor = pathOf(target);
    // 手工标注：没有 data-aiprd 就生成 @ 选择器并写回元素，后续定位复用同一个锚点。
    if (!anchor) {
      anchor = pathOf(target);
      if (anchor) target.setAttribute('data-aiprd', anchor);
    }
    // 内置锚点本身超长也当失败：不回传非法 data-aiprd，回空串让父级报错。
    if (anchor.length > ANCHOR_MAX) anchor = '';
    parent.postMessage({ type: 'oneprd:picked', anchor: anchor }, '*');
  }, true);

  // 父窗口的记号气泡挂在 iframe 外面，点原型空白处的 pointerdown 不会冒泡到父文档。
  // capture 阶段只上报，不 preventDefault 也不 stopPropagation，原型自己的交互照旧。
  document.addEventListener('pointerdown', function () {
    parent.postMessage({ type: 'oneprd:pointerdown' }, '*');
  }, true);

  // 非点选态 Esc 只上报父侧关浮层，不拦原型自己的 Esc；点选态 Esc 才吃掉回传取消。
  document.addEventListener('keydown', function (event) {
    if (event.key !== 'Escape') return;
    if (!picking) {
      parent.postMessage({ type: 'oneprd:escape' }, '*');
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    picking = false;
    clearHover();
    document.documentElement.removeAttribute('data-oneprd-pick');
    parent.postMessage({ type: 'oneprd:cancel' }, '*');
  }, true);

  window.addEventListener('message', function (event) {
    if (event.source && event.source !== parent) return;
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.anchors)) {
      anchors = data.anchors.filter(function (anchor) { return typeof anchor === 'string'; });
    }
    if (data.type === 'oneprd:probe') report();
    if (data.type === 'oneprd:state') {
      var targets = matches(data.anchor);
      if (targets.length !== 1 || typeof data.state !== 'string') return;
      var states = (targets[0].getAttribute('data-aiprd-states') || '').split('|');
      if (!states.some(function (state) { return state.trim() === data.state; })) return;
      targets[0].dispatchEvent(new CustomEvent('oneprd:state', { bubbles: true, detail: { state: data.state } }));
      schedule();
    }
    if (data.type === 'oneprd:pick') {
      picking = data.on === true;
      editing = data.editing === true;
      shortcut = !picking && data.shortcut === true;
      endShortcut();
      selected = !picking && typeof data.selected === 'string' ? data.selected : '';
      if (picking) document.documentElement.setAttribute('data-oneprd-pick', '');
      else { clearHover(); document.documentElement.removeAttribute('data-oneprd-pick'); }
      drawGuide();
    }
    if (data.type === 'oneprd:focus') {
      var node = matches(data.anchor)[0];
      if (node) {
        var block = node.getBoundingClientRect().height > window.innerHeight ? 'start' : 'center';
        if (node.scrollIntoView) node.scrollIntoView({ block: block, inline: 'center' });
        // 短暂高亮：定位后 1s 自清，让父侧看得见又不残留污染原型。
        node.setAttribute('data-oneprd-flash', '');
        window.setTimeout(function () {
          if (node.getAttribute) node.removeAttribute('data-oneprd-flash');
        }, 1000);
      }
      report();
    }
  });
})();` + '</script>';

export type OneprdRect = {
  label?: string;
  states?: string[];
  anchor: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 同一锚点命中的元素数：>1 说明有歧义，不能拿来当角标。 */
  count: number;
  visible: boolean;
  /** 当前 DOM 没命中，但源码里仍存在该锚点（通常在未打开的弹窗/弹层里）。 */
  deferred?: boolean;
};

export type OneprdBridgeMessage =
  | { type: 'edit'; anchor: string; html: string; truncated: boolean; rect?: OneprdRect }
  | { type: 'rects'; rects: OneprdRect[] }
  | { type: 'picked'; anchor: string }
  /** 点选态下按 Esc：父侧退出点选。 */
  | { type: 'cancel' }
  /** 文档（重新）加载完成：父侧重发 probe/pick，消除首帧竞态。 */
  | { type: 'ready' }
  /** 原型内按下鼠标：父侧用来关闭挂在原型外的浮层（如记号气泡）。 */
  | { type: 'pointerdown' }
  /** 非点选态在原型内按 Esc：父侧用来关闭浮层，不拦原型自己的 Esc。 */
  | { type: 'escape' };

function toRect(raw: unknown): OneprdRect | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (typeof row.anchor !== 'string') return null;
  const numbers = [row.x, row.y, row.width, row.height].every(
    (value) => typeof value === 'number' && Number.isFinite(value),
  );
  if (!numbers) return null;
  return {
    anchor: row.anchor,
    ...(typeof row.label === 'string' && row.label ? { label: row.label.slice(0, 60) } : {}),
    x: row.x as number,
    y: row.y as number,
    width: row.width as number,
    height: row.height as number,
    count: typeof row.count === 'number' ? row.count : 1,
    visible: row.visible !== false,
    ...(Array.isArray(row.states) ? { states: row.states.filter((state): state is string => typeof state === 'string' && !!state && state.length <= 40).slice(0, 12) } : {}),
    ...(row.deferred === true ? { deferred: true } : {}),
  };
}

/** 不认识的消息一律丢弃，不做宽松转换。 */
export function readOneprdMessage(raw: unknown): OneprdBridgeMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (row.type === 'oneprd:cancel') return { type: 'cancel' };
  if (row.type === 'oneprd:ready') return { type: 'ready' };
  if (row.type === 'oneprd:pointerdown') return { type: 'pointerdown' };
  if (row.type === 'oneprd:escape') return { type: 'escape' };
  if (row.type === 'oneprd:edit') {
    if (typeof row.anchor !== 'string' || !row.anchor.startsWith('@') || row.anchor.length > 4096 ||
        typeof row.html !== 'string' || !row.html || row.html.length > 12000) return null;
    const rect = toRect(row.rect);
    return { type: 'edit', anchor: row.anchor, html: row.html, truncated: row.truncated === true, ...(rect ? { rect } : {}) };
  }
  if (row.type === 'oneprd:picked') {
    if (typeof row.anchor !== 'string' || row.anchor.length > 500) return null;
    return { type: 'picked', anchor: row.anchor };
  }
  if (row.type === 'oneprd:rects') {
    if (!Array.isArray(row.rects)) return null;
    return {
      type: 'rects',
      rects: row.rects.slice(0, 1000).map(toRect).filter((rect): rect is OneprdRect => rect !== null),
    };
  }
  return null;
}

export function probeOneprd(win: Window | null | undefined, anchors: string[]): void {
  win?.postMessage({ type: 'oneprd:probe', anchors }, '*');
}

export function setOneprdPicking(
  win: Window | null | undefined,
  on: boolean,
  anchors: string[],
  selected = '',
  editing = false,
  shortcut = false,
): void {
  win?.postMessage({ type: 'oneprd:pick', on, anchors, selected, editing, shortcut }, '*');
}

export function focusOneprd(win: Window | null | undefined, anchor: string): void {
  if (!anchor) return;
  win?.postMessage({ type: 'oneprd:focus', anchor }, '*');
}
