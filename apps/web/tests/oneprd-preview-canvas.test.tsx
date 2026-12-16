// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PreviewCanvas, buildCanvasLayout } from '../src/oneprd/PreviewCanvas';
import type { PreviewPage as PageData } from '../src/oneprd/ProjectPreviewPage';

afterEach(() => cleanup());

const pages: PageData[] = [
  {
    path: '首页.html',
    title: '首页',
    version: 2,
    prd: {
      title: '首页', background: '', goal: '', ideal: '', testCases: '', risks: '',
      rules: [{ id: 'r1', number: 1, title: '登录', detail: '', acceptance: '', status: 'confirmed', anchor: 'a1' }],
      nodes: [{ id: 'start', label: '进入', ruleIds: ['r1'] }, { id: 'end', label: '完成', ruleIds: [] }],
      edges: [{ from: 'start', to: 'end', label: '提交' }],
      pending: false,
    },
  },
  { path: '草图.sketch.json', title: '草图', kind: 'sketch', prd: null, sketchText: '{}' },
];

describe('preview prototype canvas', () => {
  it('lays out pages, boards and PRD flow steps as a mind map', () => {
    const layout = buildCanvasLayout(pages, '演示项目', 'mindmap');
    expect(layout.nodes.map((node) => node.id)).toEqual(expect.arrayContaining([
      'project', 'group:page', 'group:board', 'page:首页.html', 'page:草图.sketch.json',
      'flow:首页.html:start', 'flow:首页.html:end',
    ]));
    expect(layout.edges.some((edge) => edge.kind === 'flow' && edge.from.endsWith(':start'))).toBe(true);
    expect(layout.nodes.every((node) => node.x >= 0)).toBe(true);
    const snapshot = buildCanvasLayout(pages, '演示项目', 'snapshot');
    expect(snapshot.nodes.some((node) => node.kind === 'flow')).toBe(false);
    expect(snapshot.nodes.find((node) => node.id === 'page:首页.html')!.height)
      .toBeGreaterThan(layout.nodes.find((node) => node.id === 'page:首页.html')!.height);
  });

  it('supports selection, inspector, mode switch and opening a page', () => {
    const open = vi.fn();
    const close = vi.fn();
    render(<PreviewCanvas projectId="p1" projectName="演示项目" pages={pages} onOpenPage={open} onClose={close} />);
    const pageNode = document.querySelector('[data-node-id="page:首页.html"]') as HTMLElement;
    fireEvent.click(pageNode);
    expect(screen.getByRole('complementary', { name: '画布节点详情' }).textContent).toContain('登录');
    fireEvent.doubleClick(pageNode);
    expect(open).toHaveBeenCalledWith('首页.html');
    fireEvent.click(screen.getByRole('button', { name: /页面快照/ }));
    expect(screen.getByRole('button', { name: /页面快照/ }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: '返回预览' }));
    expect(close).toHaveBeenCalled();
  });
});
