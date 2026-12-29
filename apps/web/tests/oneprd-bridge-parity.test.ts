// 独立测试：对照旧 Canvas 复原 iframe 内标注桥的 hover/点选/定位/取消/重载可靠性。
// 每个用例在全新 jsdom 里执行注入脚本，postMessage 换成同步收集，行为可断言。
import { describe, expect, it } from 'vitest';
import { JSDOM } from 'jsdom';

import { buildManualEditBridge } from '../src/edit-mode/bridge';
import { ONEPRD_BRIDGE_SCRIPT, readOneprdMessage } from '../src/oneprd/bridge';

// 注入脚本是 `<script ...>…</script>` 包裹的一段 IIFE，取内部 JS 执行。
const BRIDGE_JS = ONEPRD_BRIDGE_SCRIPT.replace(/^<script[^>]*>/, '').replace(/<\/script>\s*$/, '');

const HTML =
  '<!doctype html><html><head></head><body>' +
  '<div id="card" data-aiprd="hero"><button id="btn">go</button></div>' +
  '<p id="loose">loose</p>' +
  '</body></html>';

function boot(html: string = HTML) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://example.test/' });
  const win = dom.window as unknown as Window & typeof globalThis;
  const posted: Array<Record<string, unknown>> = [];
  // parent === window（顶层），覆写成同步收集器，避免 postMessage 异步落空。
  (win as unknown as { postMessage: (m: unknown) => void }).postMessage = (m) => {
    posted.push(m as Record<string, unknown>);
  };
  win.eval(BRIDGE_JS);
  return { win, doc: win.document, posted };
}

function send(win: any, data: Record<string, unknown>) {
  win.dispatchEvent(new win.MessageEvent('message', { data }));
}

function click(win: any, selector: string) {
  const el = win.document.querySelector(selector);
  el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
}

function keydown(win: any, key: string) {
  win.document.body.dispatchEvent(
    new win.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
  );
}

const has = (posted: Array<Record<string, unknown>>, type: string) =>
  posted.some((m) => m.type === type);

describe('readOneprdMessage 解析', () => {
  it('解析 picked / rects（回归）', () => {
    expect(readOneprdMessage({ type: 'oneprd:picked', anchor: 'hero' })).toEqual({
      type: 'picked',
      anchor: 'hero',
    });
    const rects = readOneprdMessage({
      type: 'oneprd:rects',
      rects: [{ anchor: 'hero', x: 1, y: 2, width: 3, height: 4, count: 1, visible: true }],
    });
    expect(rects?.type).toBe('rects');
  });

  it('解析 cancel、ready 与原型内按下鼠标', () => {
    expect(readOneprdMessage({ type: 'oneprd:cancel' })).toEqual({ type: 'cancel' });
    expect(readOneprdMessage({ type: 'oneprd:ready' })).toEqual({ type: 'ready' });
    expect(readOneprdMessage({ type: 'oneprd:pointerdown' })).toEqual({ type: 'pointerdown' });
    expect(readOneprdMessage({ type: 'oneprd:escape' })).toEqual({ type: 'escape' });
  });

  it('丢弃不认识的消息', () => {
    expect(readOneprdMessage(null)).toBeNull();
    expect(readOneprdMessage({ type: 'other' })).toBeNull();
  });
});

describe('iframe 内桥行为', () => {
  it('原型里按下鼠标上报给父窗口，但不拦截也不取消原型自己的点击', () => {
    const { win, doc, posted } = boot('<div id="blank">空白</div><button id="btn">按钮</button>');
    const seenByPrototype: string[] = [];
    doc.getElementById('blank')!.addEventListener('pointerdown', () => seenByPrototype.push('blank'));
    doc.getElementById('btn')!.addEventListener('pointerdown', () => seenByPrototype.push('btn'));
    for (const selector of ['#blank', '#btn']) {
      const event = new win.MouseEvent('pointerdown', { bubbles: true, cancelable: true });
      doc.querySelector(selector)!.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    const reported = posted.filter((m) => m.type === 'oneprd:pointerdown');
    expect(reported).toHaveLength(2);
    expect(readOneprdMessage(reported[0])).toEqual({ type: 'pointerdown' });
    expect(seenByPrototype).toEqual(['blank', 'btn']);
  });

  it('非点选态按 Esc 只上报父窗口、原型自己的 Esc 不受影响；点选态 Esc 仍拦截并回 cancel', () => {
    const { win, doc, posted } = boot('<div>原型</div>');
    const prototypeKeys: string[] = [];
    doc.body.addEventListener('keydown', (event) => prototypeKeys.push(event.key));
    const plainEsc = new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    doc.body.dispatchEvent(plainEsc);
    expect(plainEsc.defaultPrevented).toBe(false);
    expect(prototypeKeys).toEqual(['Escape']);
    expect(posted.filter((m) => m.type === 'oneprd:escape')).toHaveLength(1);
    expect(readOneprdMessage(posted.find((m) => m.type === 'oneprd:escape'))).toEqual({ type: 'escape' });

    send(win, { type: 'oneprd:pick', on: true, anchors: [], editing: true });
    const pickEsc = new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    doc.body.dispatchEvent(pickEsc);
    expect(pickEsc.defaultPrevented).toBe(true);
    expect(prototypeKeys).toEqual(['Escape']);
    expect(posted.filter((m) => m.type === 'oneprd:cancel')).toHaveLength(1);
  });

  it('只触发当前元素声明过的状态', () => {
    const { win, doc, posted } = boot('<button data-aiprd="submit" data-aiprd-states="成功 | 失败">提交</button>');
    const events: string[] = [];
    doc.addEventListener('oneprd:state', event => events.push((event as CustomEvent).detail.state));
    send(win, { type: 'oneprd:probe', anchors: ['submit'] });
    expect(readOneprdMessage(posted.find(item => item.type === 'oneprd:rects'))).toMatchObject({
      rects: [{ anchor: 'submit', states: ['成功', '失败'] }],
    });
    for (const state of ['删除', '失败']) send(win, { type: 'oneprd:state', anchor: 'submit', state });
    expect(events).toEqual(['失败']);
  });

  it('整行标题按实际文字上报位置，空标题和按钮仍按元素框上报', () => {
    const { win, doc, posted } = boot('<h1>退款审批</h1><h2></h2><button>通过</button>');
    for (const node of doc.querySelectorAll('h1,h2,button')) {
      node.getBoundingClientRect = () => new win.DOMRect(8, 21, 703, 45);
    }
    win.Range.prototype.getBoundingClientRect = function () {
      return new win.DOMRect(24, 25, this.toString() ? 128 : 0, 36);
    };
    send(win, { type: 'oneprd:probe', anchors: ['@h1', '@h2', '@button'] });
    const message = readOneprdMessage(posted.find((m) => m.type === 'oneprd:rects'));
    expect(message?.type === 'rects' && message.rects).toMatchObject([
      { anchor: '@h1', x: 24, y: 25, width: 128, height: 36 },
      { anchor: '@h2', width: 703 },
      { anchor: '@button', width: 703 },
    ]);
    for (const editing of [false, true]) {
      send(win, { type: 'oneprd:pick', on: true, editing });
      doc.querySelector('h1')!.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true }));
      expect(doc.querySelector<HTMLElement>('oneprd-guide')?.style.width).toBe('703px');
      click(win, 'h1');
      send(win, { type: 'oneprd:pick', on: false, selected: '@h1', editing });
      expect(doc.querySelector<HTMLElement>('oneprd-guide')?.style.width).toBe('703px');
    }
  });

  it('表单控件用中文类型和可读名称，不回传技术 id', () => {
    const { win, doc, posted } = boot(
      '<label for="industryFilter">行业筛选</label><select id="industryFilter"></select>' +
      '<select id="plainSelect"><option>全部</option></select>',
    );
    for (const node of doc.querySelectorAll('select')) {
      node.getBoundingClientRect = () => new win.DOMRect(10, 12, 120, 32);
    }
    send(win, { type: 'oneprd:probe', anchors: ['@#industryFilter', '@#plainSelect'] });
    const message = readOneprdMessage(posted.find((m) => m.type === 'oneprd:rects'));
    expect(message?.type === 'rects' && message.rects).toMatchObject([
      { anchor: '@#industryFilter', label: '下拉框 · 行业筛选' },
      { anchor: '@#plainSelect', label: '下拉框' },
    ]);
  });

  it.each([false, true])('标注和编辑都命中带锚点卡片里的按钮 editing=%s', (editing) => {
    const { win, doc, posted } = boot();
    send(win, { type: 'oneprd:pick', on: true, editing });
    doc.querySelector('#btn')!.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true }));
    expect(doc.querySelector('[data-oneprd-hover]')).toBe(doc.querySelector('#btn'));
    click(win, '#btn');
    expect(posted).toContainEqual(expect.objectContaining({
      type: editing ? 'oneprd:edit' : 'oneprd:picked', anchor: '@#btn',
    }));
    expect(doc.querySelector('#card')!.getAttribute('data-aiprd')).toBe('hero');
  });

  it.each([false, true])('点到图标路径时选中完整图标 editing=%s', (editing) => {
    const { win, posted } = boot('<section data-aiprd="card"><button id="buy"><svg><path /></svg></button></section>');
    send(win, { type: 'oneprd:pick', on: true, editing });
    click(win, 'path');
    expect(posted).toContainEqual(expect.objectContaining({ anchor: '@#buy>svg' }));
  });

  it.each(['manual', 'ai', 'note'])('运行时图标不会退回整页 %s', mode => {
    const { win, doc, posted } = boot('<main data-od-id="page"></main>');
    win.eval(buildManualEditBridge(mode === 'manual').replace(/^<script[^>]*>/, '').replace(/<\/script>\s*$/, ''));
    doc.querySelector('main')!.innerHTML = '<button><svg></svg><svg><path /></svg></button>';
    const icon = doc.querySelector('svg:last-child')!;
    icon.getBoundingClientRect = () => new win.DOMRect(24, 32, 12, 12);
    if (mode !== 'manual') send(win, { type: 'oneprd:pick', on: true, editing: mode === 'ai' });
    doc.querySelector('path')!.dispatchEvent(new win.MouseEvent(mode === 'manual' ? 'pointerover' : 'mouseover', { bubbles: true }));
    click(win, 'path');
    if (mode === 'manual') {
      for (const type of ['od-edit-hover', 'od-edit-select']) {
        expect(posted.find(message => message.type === type)?.target).toMatchObject({ tagName: 'svg', rect: { width: 12 } });
      }
      expect(icon.hasAttribute('data-od-edit-selected')).toBe(true);
    } else {
      const result = posted.find(message => message.type === (mode === 'ai' ? 'oneprd:edit' : 'oneprd:picked'))!;
      expect(doc.querySelector(String(result.anchor).slice(1))).toBe(icon);
      if (mode === 'ai') expect(result.html).toMatch(/^<svg/);
    }
    win.close();
  });

  it.each(['manual', 'ai', 'note'])('动态视图里的文字不应选中整页 %s', mode => {
    const { win, doc, posted } = boot('<div id="view" data-od-id="path-0" data-od-runtime-id="path-0" data-od-source-path="path-0"></div>');
    win.eval(buildManualEditBridge(mode === 'manual').replace(/^<script[^>]*>/, '').replace(/<\/script>\s*$/, ''));
    doc.querySelector('#view')!.innerHTML = '<button><span>电话</span></button>';
    if (mode !== 'manual') send(win, { type: 'oneprd:pick', on: true, editing: mode === 'ai' });
    click(win, 'span');
    if (mode === 'manual') {
      expect(posted.find(item => item.type === 'od-edit-select')?.target).toMatchObject({ tagName: 'span', id: expect.stringMatching(/^live:/) });
    } else {
      expect(posted).toContainEqual(expect.objectContaining({ anchor: '@#view>button>span' }));
    }
    win.close();
  });

  it.each([false, true])('动态商品名与手动编辑共用最近的可编辑卡片 editing=%s', (editing) => {
    const { win, doc, posted } = boot('<article id="product" data-od-id="kiwi"></article>');
    win.eval(buildManualEditBridge(false).replace(/^<script[^>]*>/, '').replace(/<\/script>\s*$/, ''));
    const card = doc.querySelector('article')!;
    card.innerHTML = '<button><span>翠香猕猴桃</span></button>';
    send(win, { type: 'oneprd:pick', on: true, editing });
    doc.querySelector('span')!.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true }));
    expect(doc.querySelector('[data-oneprd-hover]')).toBe(card);
    click(win, 'span');
    expect(posted).toContainEqual(expect.objectContaining({
      type: editing ? 'oneprd:edit' : 'oneprd:picked', anchor: '@#product',
    }));
  });

  it('相同锚点的卡片只定位到点选的那一个', () => {
    const { win, doc, posted } = boot('<main id="list"><div data-aiprd="item"></div><div data-aiprd="item"></div></main>');
    send(win, { type: 'oneprd:pick', on: true });
    click(win, 'div:last-child');
    const anchor = posted.find(message => message.type === 'oneprd:picked')!.anchor as string;
    expect([...doc.querySelectorAll(anchor.slice(1))]).toEqual([doc.querySelector('div:last-child')]);
  });

  it('悬停和编辑共用选框，滚动、重绘后跟随目标，退出清除', () => {
    const { win, doc } = boot();
    const card = doc.querySelector('#card')!;
    let top = 25;
    card.getBoundingClientRect = () => new win.DOMRect(10, top, 200, 80);
    send(win, { type: 'oneprd:pick', on: true });
    card.dispatchEvent(new win.MouseEvent('mouseover', { bubbles: true }));
    const guide = () => doc.querySelector<HTMLElement>('oneprd-guide');
    expect(guide()?.style.width).toBe('200px');
    click(win, '#card');
    send(win, { type: 'oneprd:pick', on: false, selected: 'hero' });
    expect(guide()?.style.top).toBe('25px');
    top = 6;
    win.dispatchEvent(new win.Event('scroll'));
    expect(guide()?.style.top).toBe('6px');
    card.replaceWith(card.cloneNode(true));
    doc.querySelector('#card')!.getBoundingClientRect = () => new win.DOMRect(42, 10, 120, 30);
    win.dispatchEvent(new win.Event('resize'));
    expect(guide()?.style.left).toBe('42px');
    send(win, { type: 'oneprd:pick', on: false });
    expect(guide()).toBeNull();
  });

  it.each(['metaKey', 'ctrlKey'])('预览快捷选取 %s 不触发原型点击，松开恢复交互', modifier => {
    const { win, doc, posted } = boot();
    const button = doc.querySelector('#btn')!;
    const options = { bubbles: true, cancelable: true, [modifier]: true };
    expect(button.dispatchEvent(new win.MouseEvent('click', options))).toBe(true);
    send(win, { type: 'oneprd:pick', on: false, shortcut: true });
    button.dispatchEvent(new win.MouseEvent('mousemove', options));
    expect(button.hasAttribute('data-oneprd-hover')).toBe(true);
    win.dispatchEvent(new win.KeyboardEvent('keyup', { key: modifier === 'metaKey' ? 'Meta' : 'Control' }));
    expect(button.hasAttribute('data-oneprd-hover')).toBe(false);
    expect(button.dispatchEvent(new win.MouseEvent('click', options))).toBe(false);
    expect(posted).toContainEqual(expect.objectContaining({ type: 'oneprd:edit', anchor: '@#btn' }));
    expect(button.hasAttribute('data-aiprd')).toBe(false);
    expect(button.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }))).toBe(true);
  });

  it('AI 编辑精确选择子元素，移除预览参数和敏感字段，不写入需求锚点', () => {
    const { win, doc, posted } = boot();
    const button = doc.querySelector('#btn')!;
    button.innerHTML = '<img src="icon.svg?workspaceId=example&workspaceMemberId=user"><input type="password" value="secret">Go';
    send(win, { type: 'oneprd:pick', on: true, editing: true });
    click(win, '#btn');
    const result = readOneprdMessage(posted.find(message => message.type === 'oneprd:edit'));
    expect(result).toEqual({ type: 'edit', anchor: '@#btn', truncated: false, rect: expect.objectContaining({ anchor: '@#btn' }),
      html: '<button id="btn"><img src="icon.svg"><input type="password">Go</button>' });
    expect(button.hasAttribute('data-aiprd')).toBe(false);
    expect(button.innerHTML).toContain('workspaceMemberId');
    expect(has(posted, 'oneprd:picked')).toBe(false);
  });

  it('点选命中已有锚点，不进入原型交互', () => {
    const { win, posted } = boot();
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    click(win, '#card');
    expect(posted).toContainEqual({ type: 'oneprd:picked', anchor: 'hero' });
  });

  it('没有 data-aiprd 的元素回退 @ 选择器并写回锚点', () => {
    const { win, doc, posted } = boot();
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    click(win, '#loose');
    const picked = posted.find((m) => m.type === 'oneprd:picked') as { anchor: string };
    expect(picked.anchor.startsWith('@')).toBe(true);
    expect(doc.querySelector('#loose')!.getAttribute('data-aiprd')).toBe(picked.anchor);
  });

  it('进入点选显示十字光标，取消后移除', () => {
    const { win, doc } = boot();
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    expect(doc.documentElement.hasAttribute('data-oneprd-pick')).toBe(true);
    keydown(win, 'Escape');
    expect(doc.documentElement.hasAttribute('data-oneprd-pick')).toBe(false);
  });

  it('点选态下 Escape 回传 cancel', () => {
    const { win, doc, posted } = boot();
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    keydown(win, 'Escape');
    expect(has(posted, 'oneprd:cancel')).toBe(true);
    expect(doc.querySelector('[data-oneprd-hover]')).toBeNull();
  });

  it('非点选态下 Escape 不打扰原型', () => {
    const { win, posted } = boot();
    keydown(win, 'Escape');
    expect(has(posted, 'oneprd:cancel')).toBe(false);
  });

  it('probe 按父侧锚点上报视口矩形（含 @ 选择器重载后定位）', () => {
    const { win, posted } = boot();
    send(win, { type: 'oneprd:probe', anchors: ['hero', '@#loose'] });
    const rects = posted.find((m) => m.type === 'oneprd:rects') as { rects: Array<{ anchor: string; count: number }> };
    const anchors = rects.rects.map((r) => r.anchor);
    expect(anchors).toContain('hero');
    expect(anchors).toContain('@#loose');
  });

  it('加载完成即上报 ready，并补扫文档自带锚点', () => {
    const { win, posted } = boot();
    win.dispatchEvent(new win.Event('load'));
    expect(has(posted, 'oneprd:ready')).toBe(true);
    const rects = posted.find((m) => m.type === 'oneprd:rects') as { rects: Array<{ anchor: string }> };
    expect(rects.rects.map((r) => r.anchor)).toContain('hero');
  });

  it('未渲染但在源码或模板里的锚点标记 deferred，@ 选择器不标记', () => {
    const { win, posted } = boot(
      '<!doctype html><html><head></head><body>' +
        '<div id="card" data-aiprd="hero">hero</div>' +
        '<template><div data-aiprd="refundDialog">refund</div></template>' +
        '<p id="loose">loose</p>' +
        '</body></html>',
    );
    send(win, { type: 'oneprd:probe', anchors: ['hero', 'refundDialog', '@#loose'] });
    const rects = (posted.find((m) => m.type === 'oneprd:rects') as {
      rects: Array<{ anchor: string; count: number; deferred?: boolean }>;
    }).rects;
    const byAnchor = new Map(rects.map((r) => [r.anchor, r]));
    expect(byAnchor.get('hero')?.deferred).toBeFalsy();
    expect(byAnchor.get('refundDialog')).toMatchObject({ count: 0, deferred: true });
    expect(byAnchor.get('@#loose')?.deferred).toBeFalsy();
  });

  it.each(['start', 'center'])('定位超高要素时保留顶部，普通要素居中 %s', block => {
    const { win, doc } = boot();
    const card = doc.querySelector('#card')!;
    card.getBoundingClientRect = () => new win.DOMRect(0, 0, 200, block === 'start' ? win.innerHeight + 100 : 40);
    let position: ScrollLogicalPosition | undefined;
    card.scrollIntoView = options => { if (typeof options === 'object') position = options.block; };
    send(win, { type: 'oneprd:focus', anchor: 'hero' });
    expect(position).toBe(block);
    win.close();
  });
});

// 重载保命：点击生成的锚点、写死锚点，换一个新文档后仍能 probe/focus。
const RELOAD_HTML =
  '<!doctype html><html><head></head><body>' +
  '<div id="refundItem2"><span class="amount">¥</span></div>' +
  '<div data-aiprd="hero">H</div>' +
  '</body></html>';

// 纵深 90 层，拼出的选择器会超出上限。
function deepHtml(depth: number) {
  let inner = '<span>x</span>';
  for (let i = 0; i < depth; i++) inner = '<div>' + inner + '</div>';
  return '<!doctype html><html><head></head><body>' + inner + '</body></html>';
}

function pickAnchor(posted: Array<Record<string, unknown>>): string {
  return (posted.find((m) => m.type === 'oneprd:picked') as { anchor: string }).anchor;
}

describe('锚点生成与重载', () => {
  it('String.raw 下普通 id 也命中：scope 落到 #refundItem2', () => {
    const { win, posted } = boot(RELOAD_HTML);
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    click(win, '#refundItem2 .amount');
    expect(pickAnchor(posted)).toContain('#refundItem2');
  });

  it('点击生成的 @ 选择器，换新文档后仍能 probe 与 focus', () => {
    const first = boot(RELOAD_HTML);
    send(first.win, { type: 'oneprd:pick', on: true, anchors: [] });
    click(first.win, '#refundItem2 .amount');
    const anchor = pickAnchor(first.posted);
    expect(anchor.startsWith('@')).toBe(true);

    const second = boot(RELOAD_HTML); // 重载：新文档，元素上没有 data-aiprd
    let scrolled = false;
    (second.doc.querySelector('#refundItem2 .amount') as any).scrollIntoView = () => {
      scrolled = true;
    };
    send(second.win, { type: 'oneprd:probe', anchors: [anchor] });
    const rects = second.posted.find((m) => m.type === 'oneprd:rects') as {
      rects: Array<{ anchor: string; count: number }>;
    };
    const hit = rects.rects.find((r) => r.anchor === anchor);
    expect(hit?.count).toBeGreaterThan(0);
    send(second.win, { type: 'oneprd:focus', anchor });
    expect(scrolled).toBe(true);
  });

  it('写死的 data-aiprd 重载后由父侧锚点定位', () => {
    const second = boot(RELOAD_HTML);
    send(second.win, { type: 'oneprd:probe', anchors: ['hero'] });
    const rects = second.posted.find((m) => m.type === 'oneprd:rects') as {
      rects: Array<{ anchor: string; count: number }>;
    };
    expect(rects.rects.find((r) => r.anchor === 'hero')?.count).toBeGreaterThan(0);
  });

  it('定位时短暂高亮命中元素', () => {
    const { win, doc } = boot(RELOAD_HTML);
    send(win, { type: 'oneprd:focus', anchor: 'hero' });
    expect(doc.querySelector('[data-aiprd="hero"]')!.hasAttribute('data-oneprd-flash')).toBe(true);
  });

  it('过长选择器回空串，不写锚点、不拖死父侧', () => {
    const { win, doc, posted } = boot(deepHtml(90));
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    const span = doc.querySelector('span')!;
    span.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(pickAnchor(posted)).toBe('');
    expect(span.hasAttribute('data-aiprd')).toBe(false);
  });

  it('路径 121..300 也视为过长（按权威上限 120，而非 300）', () => {
    // depth=35 → 'body>div>…>span' 约 149 字符，落在 121..300；旧 300 上限会放过它。
    const html = deepHtml(35);
    const { win, doc, posted } = boot(html);
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    const span = doc.querySelector('span')!;
    span.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(pickAnchor(posted)).toBe('');
    expect(span.hasAttribute('data-aiprd')).toBe(false);
  });

  it('超长内置 data-aiprd 点选回空串、且不改写它', () => {
    const long = 'a'.repeat(140);
    const { win, doc, posted } = boot(
      `<!doctype html><html><head></head><body><div id="x" data-aiprd="${long}">x</div></body></html>`,
    );
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    click(win, '#x');
    // 父级拿到空串即知点选失败；元素上那份超长锚点原样保留，不被写成新的非法值。
    expect(pickAnchor(posted)).toBe('');
    expect(doc.querySelector('#x')!.getAttribute('data-aiprd')).toBe(long);
  });

  it('改上限后 Esc 取消仍不丢', () => {
    const { win, posted } = boot();
    send(win, { type: 'oneprd:pick', on: true, anchors: [] });
    keydown(win, 'Escape');
    expect(has(posted, 'oneprd:cancel')).toBe(true);
  });

  it('seen 不被原型属性影响：constructor/toString 锚点照常上报', () => {
    const { win, posted } = boot(
      '<!doctype html><html><head></head><body>' +
        '<div data-aiprd="constructor">c</div>' +
        '<div data-aiprd="toString">t</div>' +
        '</body></html>',
    );
    send(win, { type: 'oneprd:probe', anchors: [] });
    const rects = posted.find((m) => m.type === 'oneprd:rects') as { rects: Array<{ anchor: string }> };
    const anchors = rects.rects.map((r) => r.anchor);
    expect(anchors).toContain('constructor');
    expect(anchors).toContain('toString');
  });
});
