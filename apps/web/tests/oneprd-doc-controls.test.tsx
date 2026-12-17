// @vitest-environment jsdom
import { Editor } from '@tiptap/core';
import { afterEach, describe, expect, it } from 'vitest';
import { docExtensions } from '../src/oneprd/docContent';
import { controlPins, insertControl, nextControlNumber, normalizeControlNumbers, rebindControl, updateControlLabel } from '../src/oneprd/LinkedDoc';

const editors: Editor[] = [];

function makeEditor(html: string) {
  const el = document.createElement('div');
  document.body.append(el);
  const editor = new Editor({ element: el, content: html, extensions: docExtensions(() => '') });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.innerHTML = '';
});

const legacy = '<h1>购物流程</h1>'
  + '<p><button data-page="主页.html" data-anchor="@#loginBtn">按钮 · 登录</button></p>'
  + '<p><button data-page="主页.html" data-anchor="@#cartBtn">按钮 · 购物车</button></p>';

describe('文档要素编号', () => {
  it('老文档的控件按正文顺序补编号，并给出原型角标对应的 pins', () => {
    const editor = makeEditor(legacy);
    normalizeControlNumbers(editor);
    expect(controlPins(editor, '主页.html').map(pin => [pin.number, pin.anchor]))
      .toEqual([[1, '@#loginBtn'], [2, '@#cartBtn']]);
    expect(editor.getHTML()).toContain('data-number="1"');
    expect(editor.getHTML()).toContain('data-number="2"');
    expect(nextControlNumber(editor)).toBe(3);
  });

  it('插入控件时接着编号，并带上页面与锚点', () => {
    const editor = makeEditor(legacy);
    normalizeControlNumbers(editor);
    insertControl(editor, '主页.html', { anchor: '@#payBtn', label: '按钮 · 支付' });
    const pins = controlPins(editor, '主页.html');
    expect(pins.map(pin => pin.number)).toEqual([1, 2, 3]);
    expect(pins[2]).toMatchObject({ anchor: '@#payBtn', label: '按钮 · 支付' });
    expect(editor.getHTML()).toContain('data-number="3"');
    const rows = Array.from(
      new DOMParser().parseFromString(editor.getHTML(), 'text/html').querySelectorAll('tr'),
    ).filter(row => row.querySelector('button[data-anchor]'));
    expect(rows).toHaveLength(3);
    expect(rows[2]?.cells[0]?.querySelector('button')?.textContent).toContain('支付');
    // 只认当前页面的控件
    expect(controlPins(editor, '其他.html')).toEqual([]);
  });

  it('删除中间控件后重排编号，不留空号', () => {
    const editor = makeEditor(legacy);
    normalizeControlNumbers(editor);
    insertControl(editor, '主页.html', { anchor: '@#payBtn', label: '按钮 · 支付' });
    expect(controlPins(editor, '主页.html').map(pin => pin.number)).toEqual([1, 2, 3]);

    let firstPos = -1;
    let firstSize = 0;
    editor.state.doc.descendants((node, pos) => {
      if (firstPos < 0 && node.type.name === 'control') {
        firstPos = pos;
        firstSize = node.nodeSize;
      }
    });
    editor.view.dispatch(editor.state.tr.delete(firstPos, firstPos + firstSize));
    normalizeControlNumbers(editor);

    expect(controlPins(editor, '主页.html').map(pin => [pin.number, pin.anchor]))
      .toEqual([[1, '@#cartBtn'], [2, '@#payBtn']]);
    expect(editor.getHTML()).not.toContain('data-number="3"');
  });

  it('修改显示文案时保留原有绑定锚点和编号', () => {
    const editor = makeEditor(legacy);
    normalizeControlNumbers(editor);
    expect(updateControlLabel(editor, { page: '主页.html', anchor: '@#loginBtn' }, '文本 · 微信登录')).toBe(true);
    expect(controlPins(editor, '主页.html')[0]).toEqual({ number: 1, anchor: '@#loginBtn', label: '文本 · 微信登录' });
    expect(controlPins(editor, '主页.html')[1]).toMatchObject({ number: 2, anchor: '@#cartBtn', label: '按钮 · 购物车' });
    expect(editor.getHTML()).toContain('data-anchor="@#loginBtn"');
    expect(editor.getHTML()).toContain('data-number="1"');
    expect(editor.getHTML()).toContain('文本 · 微信登录');
  });

  it('重新绑定只替换锚点和文案，不新增行也不改变编号', () => {
    const editor = makeEditor(legacy);
    normalizeControlNumbers(editor);
    insertControl(editor, '主页.html', { anchor: '@#payBtn', label: '按钮 · 支付' });
    const before = controlPins(editor, '主页.html');
    expect(rebindControl(editor, { page: '主页.html', anchor: '@#loginBtn', number: 1 }, {
      anchor: '@#wechatBtn', label: '按钮 · 微信登录',
    })).toBe(true);
    const after = controlPins(editor, '主页.html');
    expect(after).toEqual([
      { number: 1, anchor: '@#wechatBtn', label: '按钮 · 微信登录' },
      before[1],
      before[2],
    ]);
    const rows = Array.from(
      new DOMParser().parseFromString(editor.getHTML(), 'text/html').querySelectorAll('tr'),
    ).filter(row => row.querySelector('button[data-anchor]'));
    expect(rows).toHaveLength(3);
    expect(rows[0]?.querySelector('button')?.getAttribute('data-number')).toBe('1');
    expect(rows[0]?.querySelector('button')?.getAttribute('data-anchor')).toBe('@#wechatBtn');
  });
});
