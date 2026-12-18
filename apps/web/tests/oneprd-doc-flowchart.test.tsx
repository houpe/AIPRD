// @vitest-environment jsdom
// 文档内的流程图块：标签清理、TipTap 解析/序列化、插入命令、编辑弹窗与只读态同步。
import { Editor } from '@tiptap/core';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '../src/i18n';
import { DocFlowchart, defaultFlow, parseFlow } from '../src/oneprd/DocFlowchart';
import { cleanDoc, docExtensions } from '../src/oneprd/docContent';

const editors: Editor[] = [];

function makeEditor(html: string, editable = true) {
  const el = document.createElement('div');
  document.body.append(el);
  const editor = new Editor({ element: el, content: html, editable, extensions: docExtensions(() => '') });
  editors.push(editor);
  return editor;
}

function flowHtml() {
  return `<div data-flow='${JSON.stringify(defaultFlow())}'></div>`;
}

function flowNodes(editor: Editor) {
  const nodes: string[] = [];
  editor.state.doc.descendants(node => {
    if (node.type.name === 'flowchart') nodes.push(String(node.attrs['data-flow']));
  });
  return nodes;
}

afterEach(() => {
  cleanup();
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.innerHTML = '';
});

describe('文档内插入流程图', () => {
  it('清理 HTML 时保留流程图节点数据，其他脚本仍被移除', () => {
    const kept = cleanDoc(`<div data-flow='${JSON.stringify(defaultFlow())}'><script>alert(1)</script></div>`);
    const root = new DOMParser().parseFromString(kept, 'text/html');
    const node = root.querySelector('div[data-flow]');
    expect(node).not.toBeNull();
    expect(parseFlow(node!.getAttribute('data-flow') ?? '')).toEqual(defaultFlow());
    expect(kept).not.toContain('script');
  });

  it('TipTap 解析已有流程图并在 getHTML 时保留数据', () => {
    const editor = makeEditor(flowHtml());
    expect(flowNodes(editor)).toHaveLength(1);
    const output = new DOMParser().parseFromString(editor.getHTML(), 'text/html');
    const node = output.querySelector('div[data-flow]');
    expect(node).not.toBeNull();
    expect(parseFlow(node!.getAttribute('data-flow') ?? '')).toEqual(defaultFlow());
  });

  it('在光标处插入流程图不丢正文', () => {
    const editor = makeEditor('<p>正文内容</p>');
    editor.commands.insertContent({ type: 'flowchart', attrs: { 'data-flow': JSON.stringify(defaultFlow()) } });
    expect(flowNodes(editor)).toHaveLength(1);
    expect(editor.getText()).toContain('正文内容');
  });

  it('数据损坏时退回默认流程', () => {
    expect(parseFlow('{')).toEqual(defaultFlow());
    expect(parseFlow('{"nodes":"x"}')).toEqual(defaultFlow());
    expect(parseFlow('{"nodes":[{"id":"a","label":"A"}],"edges":[{"from":"a","to":"b"}]}'))
      .toEqual({ nodes: [{ id: 'a', label: 'A', ruleIds: [] }], edges: [] });
  });

  it('编辑弹窗可新增节点并回传流程', () => {
    const onChange = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <DocFlowchart flow={defaultFlow()} editable locale="zh-CN" onChange={onChange} onRemove={vi.fn()} />
      </I18nProvider>,
    );
    expect(screen.getByText('流程图')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '编辑流程图' }));
    expect(screen.getByRole('dialog', { name: '编辑流程图' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '新增节点' }));
    expect(onChange).toHaveBeenCalledTimes(1);
    const next = onChange.mock.calls[0]?.[0] as ReturnType<typeof defaultFlow>;
    expect(next.nodes).toHaveLength(3);
    expect(next.nodes[2]).toMatchObject({ label: '新步骤' });
  });

  it('只读编辑器不显示编辑入口，切换可编辑后出现', async () => {
    const editor = makeEditor(flowHtml(), false);
    await act(async () => {});
    expect(screen.queryByRole('button', { name: '编辑流程图' })).toBeNull();
    act(() => { editor.setEditable(true, false); });
    await act(async () => {});
    expect(screen.getByRole('button', { name: '编辑流程图' })).toBeTruthy();
  });
});
