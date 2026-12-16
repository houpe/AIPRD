// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oneprdPreviewUrl, previewSlug } from '../src/oneprd/preview-url';
import { LiveCanvas } from '../src/oneprd/LiveCanvas';
import { LinkedDoc } from '../src/oneprd/LinkedDoc';
import { I18nProvider } from '../src/i18n';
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
    if (url.includes('oneprd-canvas.json')) return Response.json([]);
    if (url.includes('oneprd-doc2.json')) return new Response(null, { status: 404 });
    if (url.endsWith('/files')) return Response.json({ file: {} });
    if (url.includes('oneprd-documents.json')) return Response.json([{ id: 'a', title: '未命名文档', body: '草稿正文' }]);
    if (url.includes('/preview-url')) return Response.json({});
    return new Response('<button data-aiprd="submit">申请</button>');
  }));
});

it('画布2 从控件连到目标画板，随缩放更新并可删除', async () => {
  render(<I18nProvider initial="zh-CN"><LiveCanvas projectId="make" pages={payload.pages} query="" onOpen={vi.fn()} onSend={vi.fn()} /></I18nProvider>);
  await waitFor(() => expect(document.querySelectorAll('.live-board iframe')).toHaveLength(2));
  const connect = screen.getByRole('button', { name: '连线' }) as HTMLButtonElement;
  await waitFor(() => expect(connect.disabled).toBe(false));
  fireEvent.click(connect);
  const anchor = '@#submit';
  const source = document.querySelector<HTMLIFrameElement>('.live-board iframe[title="first.html"]')!.contentWindow;
  fireEvent(window, new MessageEvent('message', { source, data: { type: 'oneprd:edit', anchor, html: '<button>提交</button>' } }));
  expect(document.querySelector('.live-hint')?.textContent).toBe('点击目标画板完成连线');
  fireEvent.click(screen.getByRole('button', { name: /连接到/ }));
  await waitFor(() => expect(document.querySelector('.live-links')).toBeTruthy());
  const rects = [{ anchor, x: 20, y: 30, width: 60, height: 16 }];
  fireEvent(window, new MessageEvent('message', { source, data: { type: 'oneprd:rects', rects } }));
  const curve = document.querySelector('.live-links g path')!;
  const before = curve.getAttribute('d');
  expect(before).toContain(' C ');
  fireEvent.click(screen.getByLabelText('放大'));
  expect(curve.getAttribute('d')).not.toBe(before);
  fireEvent.click(screen.getByRole('button', { name: /删除连线/ }));
  await waitFor(() => expect(document.querySelector('.live-links')).toBeNull());
  expect(fetch).toHaveBeenCalledWith('/api/projects/make/files', expect.objectContaining({
    body: JSON.stringify({ name: 'oneprd-canvas.json', content: '[]' }),
  }));
});

it('文档2 仅写独立文档，读取后可跨页定位控件', async () => {
  const view = <I18nProvider initial="zh-CN"><LinkedDoc projectId="make" pages={payload.pages.map(page => page.path)} /></I18nProvider>;
  const first = render(view);
  await screen.findByText('自动保存');
  const editor = await screen.findByRole('textbox');
  editor.innerHTML = '<p><button data-page="preview/second.html" data-anchor="@#cart">购物车</button></p>';
  fireEvent.input(editor);
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/projects/make/files', expect.objectContaining({ method: 'POST' })), { timeout: 2500 });
  const write = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'POST')!;
  const file = JSON.parse(String(write[1]?.body));
  expect(file.name).toBe('oneprd-doc2.json');
  const { html } = JSON.parse(file.content);
  expect(html).toContain('data-anchor="@#cart"');
  first.unmount();
  const original = fetch;
  vi.stubGlobal('fetch', (url: string) => url.includes('oneprd-doc2.json') ? Promise.resolve(Response.json({ html: html + '<script>bad()</script>' })) : original(url));
  render(view);
  fireEvent.click(await screen.findByText('购物车'));
  expect(await screen.findByTitle('preview/second.html')).toBeTruthy();
  expect(screen.getByRole('textbox').querySelector('script')).toBeNull();
});

it('文档2 用原 PRD 模板新建文章，切换后仍保存原文与控件', async () => {
  const original = '<h1>购物流程</h1><button data-page="first.html" data-anchor="@#cart">购物车</button>';
  let content = JSON.stringify({ html: original });
  const request = fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('oneprd-doc2.json')) return new Response(content);
    if (init?.method === 'POST') content = JSON.parse(String(init.body)).content;
    return request(url, init);
  });
  const view = render(<LinkedDoc projectId="make" pages={[]} />);
  fireEvent.click(await screen.findByText('新建文章'));
  fireEvent.change(screen.getByLabelText('文章标题'), { target: { value: '移动端需求' } });
  fireEvent.change(screen.getByLabelText('文章模板'), { target: { value: 'mobile' } });
  fireEvent.click(screen.getByText('创建'));
  const editor = screen.getByRole('textbox');
  expect(editor.querySelectorAll('h2')).toHaveLength(7);
  expect(editor.textContent).toContain('埋点与指标');
  editor.querySelector('p')!.textContent = '保留新稿';
  fireEvent.input(editor);
  await screen.findByText('保存中…');
  fireEvent.change(screen.getByLabelText('切换文章'), { target: { value: '0' } });
  expect(await screen.findByText('购物车')).toHaveAttribute('data-anchor', '@#cart');
  expect(screen.getByRole('textbox').textContent).toBe('购物流程购物车');
  await waitFor(() => expect(JSON.parse(content).articles?.[1]).toContain('保留新稿'), { timeout: 2500 });
  view.unmount();
  render(<LinkedDoc projectId="make" pages={[]} readOnly />);
  expect(await screen.findByText('购物车')).toBeTruthy();
  expect(screen.queryByText('新建文章')).toBeNull();
  fireEvent.change(screen.getByLabelText('切换文章'), { target: { value: '1' } });
  expect(screen.getByRole('textbox').textContent).toContain('保留新稿');
});

it('文档2 插表、增删行列后重新打开，保留表头、内容并支持只读', async () => {
  let content = JSON.stringify({ html: '<p>需求</p>' });
  const request = fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('oneprd-doc2.json')) return new Response(content);
    if (init?.method === 'POST') content = JSON.parse(String(init.body)).content;
    return request(url, init);
  });
  const view = render(<LinkedDoc projectId="make" pages={[]} />);
  fireEvent.click(await screen.findByLabelText('插入表格'));
  fireEvent.click(screen.getByLabelText('3 行 4 列'));
  fireEvent.click(await screen.findByText('下方插行'));
  fireEvent.click(screen.getByText('右侧插列'));
  expect(screen.getAllByRole('row')).toHaveLength(4);
  expect(screen.getAllByRole('columnheader')).toHaveLength(5);
  fireEvent.click(screen.getByText('删除行'));
  fireEvent.click(screen.getByText('删除列'));
  expect(screen.getAllByRole('row')).toHaveLength(3);
  const cell = screen.getAllByRole('cell')[0]!;
  cell.querySelector('p')!.textContent = '司机';
  fireEvent.input(cell);
  await waitFor(() => expect(content).toContain('司机'), { timeout: 2500 });
  view.unmount();
  render(<LinkedDoc projectId="make" pages={[]} readOnly />);
  expect(await screen.findByText('司机')).toBeTruthy();
  expect(screen.getAllByRole('row')).toHaveLength(3);
  expect(screen.getAllByRole('row')[0]!.children).toHaveLength(4);
  expect(screen.getByRole('textbox')).toHaveAttribute('contenteditable', 'false');
  expect(screen.queryByLabelText('插入表格')).toBeNull();
});

it('画布2 并排显示可独立播放的页面，保留原型画布与阅读入口', async () => {
  render(<ProjectPreviewPage />);
  fireEvent.click(await screen.findByRole('button', { name: '画布2' }));
  expect(location.search).toContain('view=canvas2');
  const canvas = within(screen.getByRole('region', { name: '画布2' }));
  await waitFor(() => expect(document.querySelectorAll('.live-board iframe')).toHaveLength(2));
  fireEvent.click(canvas.getByRole('button', { name: '运行第一页' }));
  expect(canvas.getByRole('button', { name: '停止第一页' })).toBeTruthy();
  fireEvent.click(canvas.getByRole('button', { name: '放大' }));
  fireEvent.click(canvas.getByRole('button', { name: '打开第二页' }));
  expect(location.search).not.toContain('view=');
  expect(await screen.findByTitle('preview/second.html')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '原型画布' }));
  expect(screen.getByRole('region', { name: '原型画布' })).toBeTruthy();
});

it('画布2 缩放后点选元素发送到本会话，整页提问只带文件', async () => {
  const send = vi.fn().mockResolvedValue(true);
  render(<I18nProvider initial="zh-CN"><LiveCanvas projectId="make" pages={payload.pages} query="test=1" onOpen={vi.fn()} onSend={send} /></I18nProvider>);
  await waitFor(() => expect(document.querySelector('.live-board iframe')).toBeTruthy());
  const frame = document.querySelector<HTMLIFrameElement>('.live-board iframe[title="first.html"]')!;
  const post = vi.spyOn(frame.contentWindow!, 'postMessage');
  fireEvent.change(screen.getByLabelText('缩放比例'), { target: { value: '50' } });
  expect(frame.closest<HTMLElement>('.live-frame')?.style.transform).toBe('scale(0.5)');
  fireEvent.click(screen.getByRole('button', { name: 'AI 编辑' }));
  expect(post).toHaveBeenCalledWith(expect.objectContaining({ type: 'oneprd:pick', editing: true, on: true }), '*');
  const data = { type: 'oneprd:edit', anchor: '@#submit', html: '<button>提交</button>' };
  fireEvent(window, new MessageEvent('message', { data, source: frame.contentWindow }));
  const field = await screen.findByLabelText('修改意见');
  fireEvent.change(field, { target: { value: '改成蓝色' } });
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(screen.queryByLabelText('修改意见')).toBeNull());
  expect(send.mock.calls[0]![0]).toContain('first.html');
  expect(send.mock.calls[0]![0]).toContain(data.html);
  fireEvent.change(screen.getByLabelText('定位画板'), { target: { value: 'preview/second.html' } });
  fireEvent.click(screen.getByRole('button', { name: '问 Agent' }));
  const question = screen.getByLabelText('修改意见');
  fireEvent.change(question, { target: { value: '有哪些规则？' } });
  fireEvent.keyDown(question, { key: 'Enter' });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]![0]).toContain('preview/second.html');
  expect(send.mock.calls[1]![0]).not.toContain(data.html);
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
  it('只在有流程的页面下列出流程图，能打开只读图并回到所属原型', async () => {
    render(<ProjectPreviewPage />);
    const pages = await screen.findByTestId('pv-group-pages');
    const flow = within(pages).getByRole('button', { name: '流程图' });
    const parent = within(pages).getByRole('button', { name: /第一页/ });
    expect(within(pages).getByRole('group', { name: '第一页' }).contains(flow)).toBe(true);
    fireEvent.click(flow);
    expect(flow.getAttribute('aria-current')).toBe('page');
    expect(parent.hasAttribute('aria-current')).toBe(false);
    const frame = screen.getByTitle('第一页 · 流程图');
    expect(frame.getAttribute('sandbox')).toBe('allow-scripts');
    expect(frame.getAttribute('srcdoc')).toContain('viewer-static.min.js');
    expect(frame.getAttribute('srcdoc')).toContain('填写申请');
    expect(window.location.search).toContain('page=first.html');
    expect(new URLSearchParams(window.location.search).get('document')).toBe('prd:flow');
    cleanup();
    render(<ProjectPreviewPage />);
    expect(await screen.findByTitle('第一页 · 流程图')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /第一页/ }));
    expect(await screen.findByTitle('first.html')).toBeTruthy();
    expect(window.location.search).not.toContain('document=');
    expect(screen.getByText('提交申请')).toBeTruthy();
  });

  it('切换到嵌套页面时使用该页图稿，图稿损坏时仍可查看已保存的节点', async () => {
    const prd = payload.pages[0]!.prd!;
    vi.stubGlobal('fetch', async (url: string) => url.includes('/oneprd/pages') ? Response.json({
      ...payload,
      pages: [payload.pages[0], { ...payload.pages[1], prd: {
        ...prd, drawio: '<invalid>', nodes: [{ id: 'n1', label: '审批通过', ruleIds: [] }],
      } }],
    }) : new Response(null, { status: 404 }));
    render(<ProjectPreviewPage />);
    const child = await screen.findByRole('group', { name: '第二页' });
    fireEvent.click(within(child).getByRole('button', { name: '流程图' }));
    expect(screen.getByText('审批通过')).toBeTruthy();
    expect(screen.queryByText('填写申请')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '项目 PRD 文档' }));
    expect(screen.queryByLabelText('流程图预览')).toBeNull();
  });

  it('shows project name and pages on the left, selected page info on the right', async () => {
    render(<ProjectPreviewPage />);
    expect(await screen.findByRole('heading', { name: 'PRD 演示' })).toBeTruthy();
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/projects/make/oneprd/pages');

    // 项目文档分组提供项目级 PRD 文档入口（不需要额外的手工文档文件）。
    const docsGroup = screen.getByTestId('pv-group-docs');
    expect(docsGroup.textContent).toContain('项目文档');
    expect(within(docsGroup).getByRole('button', { name: '项目 PRD 文档' })).toBeTruthy();
    await waitFor(() => expect(document.title).toBe('第二页'));

    // 嵌套目录的 HTML 页面作为文件夹的子项渲染在树里。
    const pagesGroup = screen.getByTestId('pv-group-pages');
    expect(within(pagesGroup).getByRole('button', { name: /第一页/ })).toBeTruthy();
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
    fireEvent.click(within(pagesGroup).getByRole('button', { name: /第一页/ }));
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
    const rects = [{ anchor: 'submit', label: '按钮 · 申请', x: 10, y: 12, width: 120, height: 20, count: 1, visible: true }];
    fireEvent(window, new MessageEvent('message', { source: frame.contentWindow, data: { type: 'oneprd:rects', rects } }));
    expect(await screen.findByText('按钮 · 申请')).toBeTruthy();
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    fireEvent.click(screen.getByRole('button', { name: '定位原型' }));
    fireEvent(window, new MessageEvent('message', { source: frame.contentWindow, data: { type: 'oneprd:rects', rects } }));
    expect(post).toHaveBeenCalledWith({ type: 'oneprd:focus', anchor: 'submit' }, '*');
    fireEvent.click(await screen.findByRole('button', { name: /^(规则|Rule) 1$/ }));
    expect(screen.getByText('提交申请').closest('li')?.getAttribute('aria-current')).toBe('true');
    fireEvent.click(within(pagesGroup).getByRole('button', { name: /第二页/ }));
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

it('项目文档分组提供项目级 PRD 文档，点击显示背景、目标与需求规则', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-documents.json')) return new Response('', { status: 404 });
    return new Response('<html></html>');
  }));
  render(<ProjectPreviewPage />);
  const docsGroup = await screen.findByTestId('pv-group-docs');
  expect(within(docsGroup).queryByText('暂无文档')).toBeNull();
  fireEvent.click(within(docsGroup).getByRole('button', { name: '项目 PRD 文档' }));
  expect(await screen.findByRole('heading', { name: '项目 PRD 文档' })).toBeTruthy();
  expect(screen.getByText('背景内容')).toBeTruthy();
  expect(screen.getByText('目标内容')).toBeTruthy();
  expect(screen.getByText('提交申请')).toBeTruthy();
  expect(document.title).toBe('项目 PRD 文档');
});

it('预览可以打开自动保存的项目文档', async () => {
  render(<ProjectPreviewPage />);
  fireEvent.click(await screen.findByRole('button', { name: '未命名文档' }));
  expect(screen.getByText('草稿正文')).toBeTruthy();
  expect(window.location.search).toContain('document=a');
});

it('项目预览按模板显示已保存章节，保留隐藏内容且只读', async () => {
  window.history.replaceState({}, '', '/?projectId=make&document=prd:project');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-project.json')) return Response.json({ template: 'mobile', extras: ['metrics'],
      sections: { scope: '本期范围内容', metrics: '上报成功次数', fields: '隐藏校验说明' } });
    return new Response(null, { status: 404 });
  }));
  render(<ProjectPreviewPage />);
  expect(await screen.findByText('本期范围内容')).toBeTruthy();
  expect(screen.getByText('上报成功次数')).toBeTruthy();
  expect(screen.queryByText('隐藏校验说明')).toBeNull();
  expect(screen.queryByText('交给 AI')).toBeNull();
  expect(screen.queryByRole('textbox')).toBeNull();
});


it('lists .sketch.json sketches in the page tree and renders their preview', async () => {
  const sketchText = JSON.stringify({
    version: 1,
    items: [{ kind: 'pen', points: [{ x: 10, y: 10 }, { x: 60, y: 50 }], color: '#1c1b1a', size: 2 }],
  });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (String(url).includes('/oneprd/pages')) {
      return Response.json({
        ...payload,
        pages: [
          ...payload.pages,
          { path: 'sketches/flow.sketch.json', title: '流程图', kind: 'sketch', prd: null, sketchText },
        ],
      });
    }
    if (String(url).includes('oneprd-documents.json')) return Response.json([]);
    return new Response('<html></html>');
  }));
  render(<ProjectPreviewPage />);
  const pagesGroup = await screen.findByTestId('pv-group-pages');
  const boardsGroup = screen.getByTestId('pv-group-boards');
  expect(pagesGroup.textContent).toContain('页面');
  expect(boardsGroup.textContent).toContain('白板');
  const sketch = within(boardsGroup).getByRole('button', { name: /流程图/ });
  expect(sketch.closest('[data-testid="pv-group-boards"]')).toBeTruthy();
  expect(sketch.querySelector('.pv-icon--board')).toBeTruthy();
  expect(sketch.getAttribute('data-tooltip')).toBe('sketches/flow.sketch.json');
  expect(sketch.textContent).toBe('流程图');
  expect(within(pagesGroup).getByRole('button', { name: /第一页/ })).toBeTruthy();
  fireEvent.click(sketch);
  expect(await screen.findByTestId('sketch-preview-svg')).toBeTruthy();
  expect(document.querySelectorAll('iframe')).toHaveLength(0);
  expect(new URLSearchParams(window.location.search).get('page')).toBe('sketches/flow.sketch.json');
});
