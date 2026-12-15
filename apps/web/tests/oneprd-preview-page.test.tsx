// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oneprdPreviewUrl, previewSlug } from '../src/oneprd/preview-url';
import {
  ProjectPreviewPage,
  previewPageSlug,
  resolvePreviewPage,
  type PreviewPayload,
} from '../src/oneprd/ProjectPreviewPage';

const payload: PreviewPayload = {
  project: { id: 'make', name: 'PRD 演示' },
  pages: [
    {
      path: 'first.html',
      title: '第一页',
      version: 2,
      prd: {
        title: '第一页',
        background: '背景内容',
        goal: '目标内容',
        ideal: '理想态内容',
        testCases: '测试集内容',
        risks: '风险内容',
        rules: [
          {
            id: 'r1',
            number: 1,
            title: '提交申请',
            detail: '填写后提交',
            acceptance: '进入待审批',
            status: 'confirmed',
            anchor: 'submit',
          },
        ],
        nodes: [{ id: 'n1', label: '填写申请', ruleIds: ['r1'] }],
        edges: [],
        pending: false,
      },
    },
    { path: 'preview/second.html', title: '第二页', version: 1, prd: null },
  ],
};

beforeEach(() => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=preview%2Fsecond.html');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-documents.json')) return Response.json([{ id: 'a', title: '未命名文档', body: '草稿正文' }]);
    if (url.includes('/preview-url')) return Response.json({});
    return new Response('<button data-aiprd="submit">申请</button>');
  }));
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('oneprd preview url', () => {
  it('builds /?projectId=...&p=...&page=... like the reference preview', () => {
    const url = oneprdPreviewUrl({
      origin: 'http://localhost:53817',
      projectId: 'make',
      projectName: 'Annotation Demo',
      path: 'preview/index.html',
    });
    expect(url).toBe(
      'http://localhost:53817/?projectId=make&p=annotation-demo&page=preview%2Findex.html',
    );
    expect(previewSlug('  Createthisprojecta ')).toBe('createthisprojecta');
    expect(previewPageSlug('preview/index.html')).toBe('preview-index');
  });

  it('resolves the requested page by path, slug or title, falling back to a page with PRD', () => {
    expect(resolvePreviewPage(payload.pages, 'preview-second')).toBe('preview/second.html');
    expect(resolvePreviewPage(payload.pages, '第二页')).toBe('preview/second.html');
    expect(resolvePreviewPage(payload.pages, 'missing')).toBe('first.html');
    expect(resolvePreviewPage([], null)).toBeNull();
  });
});

describe('ProjectPreviewPage', () => {
  it('shows project name and pages on the left, selected page info on the right', async () => {
    render(<ProjectPreviewPage />);
    expect(await screen.findByRole('heading', { name: 'PRD 演示' })).toBeTruthy();
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/projects/make/oneprd/pages');

    // 嵌套目录的 HTML 页面作为文件夹的子项渲染在树里。
    expect(screen.getByRole('button', { name: /第一页/ })).toBeTruthy();
    const folder = document.querySelector('.pv-folder__toggle') as HTMLButtonElement;
    expect(folder).toBeTruthy();
    expect(folder.getAttribute('aria-expanded')).toBe('true');
    const second = screen.getByRole('button', { name: /第二页/ });
    expect(second.closest('.pv-folder__children')).toBeTruthy();
    fireEvent.click(folder);
    expect(folder.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('button', { name: /第二页/ })).toBeNull();
    fireEvent.click(folder);
    expect(screen.getByRole('button', { name: /第二页/ })).toBeTruthy();

    // 初始按 page 参数选中第二页（没有 PRD 信息）。
    expect(screen.getByRole('heading', { name: '第二页' })).toBeTruthy();
    expect(screen.getByText(/还没有保存的 PRD 信息/)).toBeTruthy();
    await waitFor(() => expect(document.querySelector('iframe')?.title).toBe('preview/second.html'));

    // 点击第一页：主区域显示该页面的 PRD 信息，URL 的 page 跟着更新。
    fireEvent.click(screen.getByRole('button', { name: /第一页/ }));
    expect(screen.getByRole('heading', { name: '第一页' })).toBeTruthy();
    expect(screen.getByText('背景内容')).toBeTruthy();
    expect(screen.getByText('提交申请')).toBeTruthy();
    expect(screen.getByText('进入待审批')).toBeTruthy();
    expect(screen.getByText('填写申请')).toBeTruthy();
    expect(new URLSearchParams(window.location.search).get('page')).toBe('first.html');
    await waitFor(() => expect(document.querySelector('iframe')?.title).toBe('first.html'));
    const frame = document.querySelector('iframe')!;
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    Object.defineProperties(frame, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    const rects = [{ anchor: 'submit', x: 10, y: 12, width: 120, height: 20, count: 1, visible: true }];
    fireEvent(window, new MessageEvent('message', { source: frame.contentWindow, data: { type: 'oneprd:rects', rects } }));
    fireEvent.click(await screen.findByRole('button', { name: /^(规则|Rule) 1$/ }));
    expect(screen.getByText('提交申请').closest('li')?.getAttribute('aria-current')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: /第二页/ }));
    await waitFor(() => expect(document.querySelector('iframe')?.title).toBe('preview/second.html'));
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(screen.queryByText('提交申请')).toBeNull();
  });

  it('workspace scope rides on the data request', async () => {
    window.history.replaceState(
      {},
      '',
      '/?projectId=make&p=annotation-demo&page=preview%2Fsecond.html&workspaceId=w1&workspaceMemberId=m1',
    );
    render(<ProjectPreviewPage />);
    await waitFor(() =>
      expect(globalThis.fetch).toHaveBeenCalledWith(
        '/api/projects/make/oneprd/pages?workspaceId=w1&workspaceMemberId=m1',
      ),
    );
  });
});

it('预览可以打开自动保存的项目文档', async () => {
  render(<ProjectPreviewPage />);
  fireEvent.click(await screen.findByRole('button', { name: '未命名文档' }));
  expect(screen.getByText('草稿正文')).toBeTruthy();
  expect(window.location.search).toContain('document=a');
});
