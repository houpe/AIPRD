// onePRD 的 iframe 桥：只做点选和定位，不接管原型自身的交互。
//
// 协议（父窗口 ↔ 当前预览 iframe，全部走 window.postMessage）：
//   oneprd:probe  { anchors }        父 → 子：报告这些锚点当前的位置
//   oneprd:rects  { rects }          子 → 父：视口坐标 + 命中数量 + 是否可见
//   oneprd:pick   { on, anchors }    父 → 子：进入/退出点选
//   oneprd:picked { anchor }         子 → 父：点到的 data-aiprd（没有就给空串）
//   oneprd:focus  { anchor }         父 → 子：滚动到该锚点
// 位移只按视口坐标上报；子文档自己监听滚动/缩放/DOM 变化后重报，父侧不猜。
export const ONEPRD_BRIDGE_SCRIPT = '<script data-oneprd-bridge>' + String.raw`(function () {
  if (window.__oneprdBridge) return;
  window.__oneprdBridge = true;
  var anchors = [];
  var picking = false;
  var style = document.createElement('style');
  style.textContent = '[data-oneprd-hover]{outline:2px solid #2f6feb !important;outline-offset:1px !important}' +
    'html[data-oneprd-pick],html[data-oneprd-pick] *{cursor:crosshair !important}';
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

  function simpleId(node) {
    var id = node && node.getAttribute ? node.getAttribute('id') : '';
    return id && /^[A-Za-z][\\w-]*$/.test(id) ? id : '';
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
      if (id) { scope = '#' + id; break; }
      if (node === document.body) { parts.unshift('body'); break; }
      parts.unshift(segOf(node));
      node = node.parentElement;
    }
    var chain = parts.join('>');
    if (!chain) return scope ? '@' + scope : '';
    return scope ? '@' + scope + ' ' + chain : '@' + chain;
  }

  function report() {
    var rects = anchors.map(function (anchor) {
      var list = matches(anchor);
      var node = list[0];
      var box = node ? node.getBoundingClientRect() : null;
      var visible = false;
      if (node && box && box.width > 0 && box.height > 0) {
        var computed = window.getComputedStyle(node);
        visible = computed.visibility !== 'hidden' && computed.display !== 'none';
      }
      return {
        anchor: anchor,
        x: box ? box.left : 0,
        y: box ? box.top : 0,
        width: box ? box.width : 0,
        height: box ? box.height : 0,
        count: list.length,
        visible: visible,
      };
    });
    parent.postMessage({ type: 'oneprd:rects', rects: rects }, '*');
  }

  var queued = 0;
  function schedule() {
    if (queued) return;
    queued = window.setTimeout(function () { queued = 0; report(); }, 120);
  }

  ['scroll', 'resize'].forEach(function (name) {
    window.addEventListener(name, schedule, true);
  });
  if (window.MutationObserver) {
    new MutationObserver(schedule).observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
    });
  }

  function clearHover() {
    var previous = document.querySelector('[data-oneprd-hover]');
    if (previous) previous.removeAttribute('data-oneprd-hover');
  }

  function owns(node) {
    return node && node.closest ? node.closest('[data-aiprd]') : null;
  }

  document.addEventListener('mouseover', function (event) {
    if (!picking) return;
    clearHover();
    var node = owns(event.target) || (event.target && event.target.nodeType === 1 ? event.target : null);
    if (node) node.setAttribute('data-oneprd-hover', '');
  }, true);

  document.addEventListener('click', function (event) {
    if (!picking) return;
    var owned = owns(event.target);
    var target = owned || (event.target && event.target.nodeType === 1 ? event.target : null);
    event.preventDefault();
    event.stopPropagation();
    clearHover();
    picking = false;
    document.documentElement.removeAttribute('data-oneprd-pick');
    var anchor = owned ? owned.getAttribute('data-aiprd') || '' : '';
    // 手工标注：没有 data-aiprd 就生成 @ 选择器并写回元素，后续定位复用同一个锚点。
    if (!anchor && target) {
      anchor = pathOf(target);
      if (anchor) target.setAttribute('data-aiprd', anchor);
    }
    parent.postMessage({ type: 'oneprd:picked', anchor: anchor }, '*');
  }, true);

  window.addEventListener('message', function (event) {
    var data = event.data;
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.anchors)) {
      anchors = data.anchors.filter(function (anchor) { return typeof anchor === 'string'; });
    }
    if (data.type === 'oneprd:probe') report();
    if (data.type === 'oneprd:pick') {
      picking = data.on === true;
      if (picking) document.documentElement.setAttribute('data-oneprd-pick', '');
      else { clearHover(); document.documentElement.removeAttribute('data-oneprd-pick'); }
    }
    if (data.type === 'oneprd:focus') {
      var node = matches(data.anchor)[0];
      if (node && node.scrollIntoView) node.scrollIntoView({ block: 'center', inline: 'center' });
      report();
    }
  });
})();` + '</script>';

export type OneprdRect = {
  anchor: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** 同一锚点命中的元素数：>1 说明有歧义，不能拿来当角标。 */
  count: number;
  visible: boolean;
};

export type OneprdBridgeMessage =
  | { type: 'rects'; rects: OneprdRect[] }
  | { type: 'picked'; anchor: string };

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
    x: row.x as number,
    y: row.y as number,
    width: row.width as number,
    height: row.height as number,
    count: typeof row.count === 'number' ? row.count : 1,
    visible: row.visible !== false,
  };
}

/** 不认识的消息一律丢弃，不做宽松转换。 */
export function readOneprdMessage(raw: unknown): OneprdBridgeMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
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
): void {
  win?.postMessage({ type: 'oneprd:pick', on, anchors }, '*');
}

export function focusOneprd(win: Window | null | undefined, anchor: string): void {
  if (!anchor) return;
  win?.postMessage({ type: 'oneprd:focus', anchor }, '*');
}
