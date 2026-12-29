// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { oneprdPreviewUrl, previewSlug } from '../src/oneprd/preview-url';
import { LiveCanvas } from '../src/oneprd/LiveCanvas';
import { DocumentBook } from '../src/oneprd/DocumentBook';
import { I18nProvider } from '../src/i18n';
import { controlPinsFromHtml } from '../src/oneprd/LinkedDoc';
import { pinBubblePlacement } from '../src/oneprd/PrototypePane';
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
        testCases: '[r1] 测试集内容',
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
    if (url.includes('oneprd-project.json')) return new Response(null, { status: 404 });
    if (url.endsWith('/files')) return Response.json({ file: {} });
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

function book(readOnly = false) {
  return <I18nProvider initial="zh-CN"><DocumentBook projectId="make" pages={payload.pages} revision={0} viewerOnly={readOnly}>
    {() => <p>总览</p>}
  </DocumentBook></I18nProvider>;
}

async function openPage(name: string) {
  fireEvent.click(await screen.findByRole('button', { name }));
  return screen.findByLabelText('文档正文');
}

it('页面功能说明按页面自动生成文章，插入控件并自动保存', async () => {
  const view = book();
  const first = render(view);
  const editor = await openPage('第一页');
  expect(editor.querySelector('h1')?.textContent).toBe('第一页');
  expect([...editor.querySelectorAll('th')].map(node => node.textContent)).toEqual([
    '页面目标', '交互说明', '业务规则', '异常处理', '验收标准', '其他',
  ]);
  expect(editor.querySelectorAll('tr')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '插入控件' }));
  await waitFor(() => expect(document.querySelector('iframe[title="first.html"]')).toBeTruthy());
  const frame = document.querySelector<HTMLIFrameElement>('iframe[title="first.html"]')!;
  fireEvent(window, new MessageEvent('message', {
    source: frame.contentWindow,
    data: {
      type: 'oneprd:edit',
      anchor: '@#cart',
      html: '<button>购物车</button>',
      rect: { anchor: '@#cart', label: '购物车', x: 0, y: 0, width: 10, height: 10, count: 1, visible: true },
    },
  }));
  await waitFor(() => expect(fetch).toHaveBeenCalledWith('/api/projects/make/files', expect.objectContaining({ method: 'POST' })), { timeout: 3000 });
  expect(editor.querySelectorAll('tr')).toHaveLength(2);
  expect(editor.querySelectorAll('tr')[1]?.querySelector('td button[data-anchor="@#cart"]')).toBeTruthy();
  const write = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === 'POST')!;
  const file = JSON.parse(String(write[1]?.body));
  expect(file.name).toBe('oneprd-doc2.json');
  const saved = JSON.parse(file.content);
  expect(saved.articlePages).toEqual(['first.html']);
  expect(saved.articles[0]).toContain('<table');
  expect(saved.articles[0]).toContain('data-anchor="@#cart"');
  expect(saved.articles[0]).toContain('购物车');
  first.unmount();
  const original = fetch;
  vi.stubGlobal('fetch', (url: string) => url.includes('oneprd-doc2.json')
    ? Promise.resolve(Response.json({ articles: [saved.articles[0] + '<script>bad()</script>'], articlePages: saved.articlePages }))
    : original(url));
  render(view);
  const content = await openPage('第一页');
  const chip = await within(content).findByRole('button', { name: '购物车' });
  expect(content.querySelector('script')).toBeNull();
  fireEvent.click(chip);
  expect(await screen.findByText('已关联 · 购物车')).toBeTruthy();
});

it('页面功能说明右侧原型支持单独关闭', async () => {
  render(book());
  await openPage('第一页');
  expect(await screen.findByText('页面原型 · 第一页')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '关闭页面原型' }));
  expect(screen.queryByText('页面原型 · 第一页')).toBeNull();
  expect(document.querySelector('iframe[title="first.html"]')).toBeNull();
  expect(screen.getByRole('button', { name: '原型预览' }).getAttribute('aria-pressed')).toBe('false');
});

it('页面功能说明使用默认章节模板，切换页面后保留已写内容', async () => {
  let content = JSON.stringify({
    articles: ['<h1>第一页</h1><h2>交互说明</h2><p>已有交互</p>'],
    articlePages: ['first.html'],
  });
  const request = fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('oneprd-doc2.json') && init?.method !== 'POST') return new Response(content);
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      if (body.name === 'oneprd-doc2.json') content = body.content;
      return Response.json({ file: { name: body.name } });
    }
    return request(url, init);
  });
  const view = render(book());
  const editor = await openPage('第一页');
  await waitFor(() => expect(editor.textContent).toContain('已有交互'));
  editor.querySelector('p')!.textContent = '保留新稿';
  fireEvent.input(editor);
  fireEvent.click(screen.getByRole('button', { name: '第二页' }));
  await waitFor(() => expect(screen.getByLabelText('文档正文').querySelector('h1')?.textContent).toBe('第二页'));
  const second = screen.getByLabelText('文档正文');
  expect([...second.querySelectorAll('th')].map(node => node.textContent)).toEqual(
    ['页面目标', '交互说明', '业务规则', '异常处理', '验收标准', '其他'],
  );
  expect(second.querySelectorAll('tr')).toHaveLength(1);
  await waitFor(() => expect(JSON.parse(content).articles?.[0]).toContain('保留新稿'), { timeout: 3000 });
  fireEvent.click(screen.getByRole('button', { name: '第一页' }));
  await waitFor(() => expect(screen.getByLabelText('文档正文').textContent).toContain('保留新稿'));
  expect(screen.queryByText('新建文档')).toBeNull();
  view.unmount();
  render(book(true));
  const readonly = await openPage('第一页');
  await waitFor(() => expect(readonly.textContent).toContain('保留新稿'));
  expect(readonly).toHaveAttribute('contenteditable', 'false');
  expect(screen.queryByRole('button', { name: '插入控件' })).toBeNull();
});

it('页面标题可下拉切换页面', async () => {
  render(book());
  await openPage('第一页');
  const switcher = await screen.findByLabelText('切换页面') as HTMLSelectElement;
  expect(switcher.value).toBe('first.html');
  fireEvent.change(switcher, { target: { value: 'preview/second.html' } });
  await waitFor(() => expect(screen.getByLabelText('文档正文').querySelector('h1')?.textContent).toBe('第二页'));
  expect((screen.getByLabelText('切换页面') as HTMLSelectElement).value).toBe('preview/second.html');
});

it('页面功能说明的表格增删行列后可保存并在只读模式回放', async () => {
  let content = JSON.stringify({
    articles: ['<h1>第一页</h1><p>需求</p>'],
    articlePages: ['first.html'],
  });
  const request = fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.includes('oneprd-doc2.json') && init?.method !== 'POST') return new Response(content);
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body));
      if (body.name === 'oneprd-doc2.json') content = body.content;
      return Response.json({ file: { name: body.name } });
    }
    return request(url, init);
  });
  const view = render(book());
  await openPage('第一页');
  fireEvent.click(await screen.findByLabelText('插入表格'));
  fireEvent.click(screen.getByLabelText('3 行 4 列'));
  const dataTable = () => [...screen.getByLabelText('文档正文').querySelectorAll<HTMLTableElement>('table')]
    .find(table => table.rows[0]?.cells[0]?.textContent?.trim() !== '页面目标')!;
  fireEvent.click(await screen.findByText('下方插行'));
  fireEvent.click(screen.getByText('右侧插列'));
  expect(dataTable().rows).toHaveLength(4);
  expect(dataTable().rows[0]?.cells).toHaveLength(5);
  fireEvent.click(screen.getByText('删除行'));
  fireEvent.click(screen.getByText('删除列'));
  expect(dataTable().rows).toHaveLength(3);
  const cell = dataTable().querySelector('td')!;
  cell.querySelector('p')!.textContent = '司机';
  fireEvent.input(cell);
  await waitFor(() => expect(content).toContain('司机'), { timeout: 3000 });
  view.unmount();
  render(book(true));
  await openPage('第一页');
  expect(await screen.findByText('司机')).toBeTruthy();
  expect(dataTable().rows).toHaveLength(3);
  expect(dataTable().rows[0]!.cells).toHaveLength(4);
  expect(screen.getByLabelText('文档正文')).toHaveAttribute('contenteditable', 'false');
  expect(screen.queryByLabelText('插入表格')).toBeNull();
});

it('页面功能说明从审阅列表采纳和拒绝建议，保留邻近文字和脚注', async () => {
  const html = '<h1>第一页</h1><p>请<span data-suggestion="交付">提交</span>后<span data-suggestion="退出">确认</span><sup data-footnote="请核对订单"></sup></p>';
  const request = fetch;
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => url.includes('oneprd-doc2.json') && init?.method !== 'POST'
    ? Promise.resolve(Response.json({ articles: [html], articlePages: ['first.html'] })) : request(url, init));
  render(book());
  const editor = await openPage('第一页');
  await waitFor(() => expect(editor.textContent).toContain('请提交后确认'));
  fireEvent.click(screen.getByText('更多'));
  fireEvent.click(screen.getByText('审阅列表'));
  fireEvent.click(screen.getByText('建议 · 交付'));
  fireEvent.click(screen.getByText('采纳'));
  fireEvent.click(screen.getByText('更多'));
  fireEvent.click(screen.getByText('审阅列表'));
  fireEvent.click(screen.getByText('建议 · 退出'));
  fireEvent.click(screen.getByText('拒绝'));
  expect(editor.querySelector('td')?.textContent).toBe('请交付后确认');
  expect(editor.querySelector('[data-suggestion]')).toBeNull();
  expect(screen.getByLabelText('文末脚注')).toHaveTextContent('请核对订单');
  expect(screen.queryByLabelText('文档模式')).toBeNull();
  expect(screen.queryByText('已自动保存')).toBeNull();
  const zoom = screen.getByLabelText('文档缩放');
  const more = screen.getByRole('button', { name: '更多' });
  expect(zoom.closest('header')).toBeTruthy();
  expect(more.compareDocumentPosition(zoom) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('画布并排显示可独立播放的页面，保留脑图与阅读入口', async () => {
  render(<ProjectPreviewPage />);
  const viewButtons = await screen.findAllByRole('button');
  expect(viewButtons.filter(button => button.closest('.pv-view-switch')).map(button => button.textContent)).toEqual(['阅读', '画布', '脑图']);
  fireEvent.click(screen.getByRole('button', { name: '画布' }));
  expect(location.search).toContain('view=canvas2');
  const canvas = within(screen.getByRole('region', { name: '画布' }));
  await waitFor(() => expect(document.querySelectorAll('.live-board iframe')).toHaveLength(2));
  fireEvent.click(canvas.getByRole('button', { name: '运行第一页' }));
  expect(canvas.getByRole('button', { name: '停止第一页' })).toBeTruthy();
  fireEvent.click(canvas.getByRole('button', { name: '放大' }));
  fireEvent.click(canvas.getByRole('button', { name: '打开第二页' }));
  expect(location.search).not.toContain('view=');
  expect(await screen.findByTitle('preview/second.html')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '脑图' }));
  expect(screen.getByRole('region', { name: '脑图' })).toBeTruthy();
});

it('分享画布不显示 AI 编辑入口或请求本地评论', () => {
  vi.stubGlobal('__ONEPRD_SHARE_PARAMS__', {});
  render(<I18nProvider initial="zh-CN"><LiveCanvas projectId="make" conversationId="c1" pages={payload.pages} query="" onOpen={vi.fn()} onSend={vi.fn()} /></I18nProvider>);
  expect(screen.queryByRole('button', {name:/AI 编辑/})).toBeNull();
  expect(fetch).not.toHaveBeenCalledWith(expect.stringContaining('/review-threads'), expect.anything());
});

it('画布隐藏 AI 编辑2 入口，保留 AI 编辑', () => {
  render(<I18nProvider initial="zh-CN"><LiveCanvas projectId="make" conversationId="c1" pages={payload.pages} query="" onOpen={vi.fn()} onSend={vi.fn()} /></I18nProvider>);
  expect(screen.queryByRole('button', {name:'AI 编辑2'})).toBeNull();
  expect(screen.getByRole('button', {name:'AI 编辑'})).toBeTruthy();
});

// AI 编辑2 入口已隐藏（与 AI 编辑重叠）；恢复入口时去掉 .skip。
it.skip('AI 编辑2 点选控件发给当前会话，点编号回看对话，解决后隐藏图钉', async () => {
  const send = vi.fn().mockResolvedValue(true);
  const original = globalThis.fetch;
  const thread = { id: 't', conversationId: 'c1', number: 3, path: 'first.html', label: '标题', anchor: '@h1', resolved: false,
    messages: [{role:'user', text:'改标题'}, {role:'assistant', text:'已改好'}] };
  vi.stubGlobal('fetch', vi.fn(async (url, init) => {
    if (!String(url).includes('/review-threads')) return original(url, init);
    if (!init?.method || init.method === 'GET') return Response.json({threads: []});
    return Response.json({thread: {...thread, ...JSON.parse(init.body)}});
  }));
  render(<I18nProvider initial="zh-CN"><LiveCanvas projectId="make" conversationId="c1" pages={payload.pages} query="" onOpen={vi.fn()} onSend={send} /></I18nProvider>);
  fireEvent.click(screen.getByRole('button', {name:'AI 编辑2'}));
  fireEvent.click(screen.getByRole('button', {name:'添加评论'}));
  await waitFor(() => expect(document.querySelector('.live-board iframe[title="first.html"]')).toBeTruthy());
  const frame = document.querySelector<HTMLIFrameElement>('.live-board iframe[title="first.html"]')!;
  fireEvent(window, new MessageEvent('message', {source: frame.contentWindow, data: {
    type:'oneprd:edit', anchor:'@h1', html:'<h1>标题</h1>', rect:{x:10,y:20,width:100,height:40},
  }}));
  fireEvent.change(await screen.findByRole('textbox'), {target:{value:'改标题'}});
  fireEvent.click(screen.getByLabelText('同时让 AI 修改'));
  fireEvent.click(screen.getByRole('button', {name:'发送'}));
  fireEvent.click(await screen.findByRole('button', {name:'评论 3'}));
  expect(send).toHaveBeenCalledWith(expect.stringContaining('<h1>标题</h1>'), false, expect.any(String));
  expect(fetch).toHaveBeenCalledWith('/api/projects/make/review-threads/t', expect.objectContaining({body: expect.stringContaining(send.mock.calls[0]![2])}));
  expect(screen.getByText('已改好')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', {name:'关闭评论'}));
  fireEvent.click(screen.getByTitle('查看评论列表'));
  fireEvent.click(screen.getByRole('button', {name:'解决'}));
  await waitFor(() => expect(screen.queryByRole('button', {name:'评论 3'})).toBeNull());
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
  expect(send.mock.calls[0]![0]).toContain('背景内容');
  expect(send.mock.calls[0]![0]).toContain('规则1「提交申请」');
  expect(send.mock.calls[0]![0]).toContain('验收：进入待审批');
  expect(send.mock.calls[0]![0]).toContain('→ 填写申请');
  expect(send.mock.calls[0]![0]).toContain('测试集 · [r1] 测试集内容');
  fireEvent.change(screen.getByLabelText('定位画板'), { target: { value: 'preview/second.html' } });
  fireEvent.click(screen.getByRole('button', { name: '问 Agent' }));
  const question = screen.getByLabelText('修改意见');
  fireEvent.change(question, { target: { value: '有哪些规则？' } });
  fireEvent.keyDown(question, { key: 'Enter' });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]![0]).toContain('preview/second.html');
  expect(send.mock.calls[1]![0]).not.toContain(data.html);
});

it('画布自动跟随原型选择桌面模式，手动切换后保持选择', async () => {
  const view = render(<I18nProvider initial="zh-CN"><LiveCanvas projectId="make" pages={payload.pages} query="" onOpen={vi.fn()} /></I18nProvider>);
  const desktop = await screen.findByRole('button', { name: '桌面' });
  const mobile = screen.getByRole('button', { name: '手机' });
  await waitFor(() => expect(desktop.getAttribute('aria-pressed')).toBe('true'));

  fireEvent.click(mobile);
  expect(mobile.getAttribute('aria-pressed')).toBe('true');
  view.rerender(<I18nProvider initial="zh-CN"><LiveCanvas projectId="make" pages={payload.pages.map(page => ({ ...page, version: 9 }))} query="" onOpen={vi.fn()} /></I18nProvider>);
  await waitFor(() => expect(mobile.getAttribute('aria-pressed')).toBe('true'));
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
    fireEvent.click(screen.getByRole('button', { name: '基础信息' }));
    expect(screen.queryByLabelText('流程图预览')).toBeNull();
  });

  it('shows project name and pages on the left, selected page info on the right', async () => {
    render(<ProjectPreviewPage />);
    expect(await screen.findByRole('heading', { name: 'PRD 演示' })).toBeTruthy();
    expect(globalThis.fetch).toHaveBeenCalledWith('/api/projects/make/oneprd/pages');

    // 侧栏没有「文档汇总」栏目：基础信息是单独一项，各页的功能说明只跟在各自页面里。
    expect(screen.queryByText('文档汇总')).toBeNull();
    expect(screen.queryByTestId('pv-group-docs')).toBeNull();
    expect(screen.getByRole('button', { name: '基础信息' })).toBeTruthy();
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

  it('页面预览底部可在原型与说明之间切换三种显示方式', async () => {
    window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
    render(<ProjectPreviewPage />);
    await waitFor(() => expect(document.querySelector('iframe')?.title).toBe('first.html'));
    const main = () => document.querySelector('main.pv-main');
    expect(main()?.querySelector('article')).toBeTruthy();
    const group = screen.getByRole('group', { name: '预览显示范围' });
    fireEvent.click(within(group).getByRole('button', { name: '仅原型' }));
    expect(main()).toBeNull();
    expect(document.querySelector('iframe')?.title).toBe('first.html');
    expect(document.querySelector('.pv-shell')?.classList.contains('pv-shell--prototype-only')).toBe(true);
    fireEvent.click(within(group).getByRole('button', { name: '仅说明' }));
    expect(document.querySelector('iframe')).toBeNull();
    expect(main()?.classList.contains('pv-main--solo')).toBe(true);
    expect(screen.getByRole('heading', { name: '第一页' })).toBeTruthy();
    fireEvent.click(within(group).getByRole('button', { name: '原型 + 说明' }));
    await waitFor(() => expect(document.querySelector('iframe')?.title).toBe('first.html'));
    expect(screen.getByRole('heading', { name: '第一页' })).toBeTruthy();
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

  it('lists markdown documents from the project and renders one read-only', async () => {
    window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.includes('/oneprd/pages')) {
        return Response.json({ ...payload, markdownFiles: [{ path: 'document.md', title: 'document' }] });
      }
      if (url.includes('/raw/document.md')) return new Response('# 新文档\n\n正文内容', { status: 200 });
      return new Response(null, { status: 404 });
    }));
    render(<ProjectPreviewPage />);
    const group = await screen.findByTestId('pv-group-markdown-docs');
    const item = within(group).getByRole('button', { name: 'document' });
    fireEvent.click(item);
    expect(await screen.findByText('正文内容')).toBeTruthy();
    expect(screen.getByRole('heading', { name: '新文档' })).toBeTruthy();
    const markdownGroup = screen.getByTestId('pv-group-markdown-docs');
    expect(within(markdownGroup).getByRole('button', { name: 'document' })).toHaveAttribute('aria-current', 'page');
    expect(screen.queryByTitle('first.html')).not.toHaveAttribute('aria-current', 'page');
    expect(new URLSearchParams(window.location.search).get('document')).toBe('md:document.md');
  });
});

it('侧栏单独的基础信息入口显示基础信息文章，保留只读', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-project.json')) return Response.json({
      html: '<h1>基础信息</h1><h2>背景与目标</h2><p>背景内容</p><h2>本期范围</h2><p>本期范围内容</p>',
    });
    return new Response('<html></html>');
  }));
  render(<ProjectPreviewPage />);
  fireEvent.click(await screen.findByRole('button', { name: '基础信息' }));
  expect((await screen.findAllByRole('heading', { name: '基础信息' })).length).toBeGreaterThan(0);
  const editor = await screen.findByRole('textbox', { name: '文档正文' });
  await waitFor(() => expect(editor.textContent).toContain('背景内容'));
  expect(editor.textContent).toContain('本期范围内容');
  expect(editor).toHaveAttribute('contenteditable', 'false');
  expect(screen.queryByRole('button', { name: '插入控件' })).toBeNull();
  expect(document.title).toBe('基础信息');
});

it('预览目录不再展示旧的自定义文档', async () => {
  render(<ProjectPreviewPage />);
  await screen.findByTestId('pv-group-pages');
  expect(screen.queryByRole('button', { name: '未命名文档' })).toBeNull();
  expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes('oneprd-documents.json'))).toBe(false);
});

it('项目预览读取基础信息文章，保留只读', async () => {
  window.history.replaceState({}, '', '/?projectId=make&document=prd:project');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-project.json')) return Response.json({
      html: '<h1>基础信息</h1><h2>本期范围</h2><p>本期范围内容</p><h2>验收与测试</h2><p>上报成功次数</p>',
    });
    return new Response(null, { status: 404 });
  }));
  render(<ProjectPreviewPage />);
  expect(await screen.findByText('本期范围内容')).toBeTruthy();
  expect(screen.getByText('上报成功次数')).toBeTruthy();
  const editor = screen.getByRole('textbox', { name: '文档正文' });
  expect(editor).toHaveAttribute('contenteditable', 'false');
  expect(screen.queryByRole('button', { name: '插入控件' })).toBeNull();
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
    if (String(url).includes('oneprd-project.json')) return new Response(null, { status: 404 });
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

it('预览侧栏不再有文档汇总栏目，各页功能说明只在页面里显示', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-doc2.json')) return Response.json({
      articles: ['<h1>第一页说明</h1><p>只属于第一页的功能说明</p>'],
      articlePages: ['first.html'],
    });
    if (url.includes('oneprd-project.json')) return new Response(null, { status: 404 });
    return new Response('<html></html>');
  }));
  render(<ProjectPreviewPage />);
  const sidebar = await screen.findByRole('complementary', { name: '项目页面' });
  await waitFor(() => expect(screen.getByRole('button', { name: '基础信息' })).toBeTruthy());
  expect(screen.queryByText('文档汇总')).toBeNull();
  expect(screen.queryByTestId('pv-group-docs')).toBeNull();
  // 功能说明不再作为目录项重复列出：每个页面在侧栏只出现一次。
  expect(within(sidebar).getAllByRole('button', { name: /第一页/ })).toHaveLength(1);
  expect(within(sidebar).queryByRole('button', { name: /第一页说明/ })).toBeNull();
  // 功能说明本身仍然跟着页面显示。
  fireEvent.click(within(sidebar).getByRole('button', { name: /第一页/ }));
  expect(await screen.findByText('只属于第一页的功能说明')).toBeTruthy();
});

it('预览页把页面功能说明里的控件序号画到原型上', async () => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-doc2.json')) return Response.json({
      articles: [
        '<h1>第一页</h1><table><tbody>'
          + '<tr><th><p>页面目标</p></th><th><p>交互说明</p></th><th><p>业务规则</p></th><th><p>异常处理</p></th></tr>'
          + '<tr><td><p><button data-page="first.html" data-anchor="@#title" data-number="2" type="button" contenteditable="false">页面标题</button></p></td><td><p>标题静态展示</p></td><td><p></p></td><td><p>标题缺失时显示默认文案</p></td></tr>'
          + '<tr><td><p><button data-page="first.html" data-anchor="@#submit" data-number="1" type="button" contenteditable="false">提交按钮</button></p></td><td><p>点按钮后弹出确认框</p><p>确认后才提交</p></td><td><p>每天最多提交 5 次</p></td><td><p></p></td></tr>'
          + '<tr><td><p><button data-page="preview/second.html" data-anchor="@#other" data-number="3" type="button" contenteditable="false">别的页面</button></p></td></tr>'
          + '</tbody></table>',
      ],
      articlePages: ['first.html'],
    });
    if (url.includes('oneprd-project.json')) return new Response(null, { status: 404 });
    return new Response('<button data-aiprd="submit">申请</button>');
  }));
  const scrolled: Element[] = [];
  // jsdom has no layout: give the prototype frame a viewport, or every pin reads as scrolled out of view.
  const viewport = { configurable: true, get: () => 800 };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', viewport);
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', viewport);
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: function (this: Element) { scrolled.push(this); } });
  try {
    render(<ProjectPreviewPage />);
    await screen.findByRole('button', { name: '提交按钮' });
    await waitFor(() => expect(document.querySelector('iframe[title="first.html"]')).toBeTruthy());
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="first.html"]')!;
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow,
      data: { type: 'oneprd:rects', rects: [
        { anchor: '@#submit', label: '提交', x: 40, y: 60, width: 80, height: 24, count: 1, visible: true },
        { anchor: '@#title', label: '标题', x: 40, y: 10, width: 200, height: 30, count: 1, visible: true },
      ] },
    }));
    const pins = await screen.findByTestId('oneprd-doc-pins');
    // 只画本页的控件，角标用的是文档里的序号（不是出现顺序）。
    expect(within(pins).getAllByRole('button').map(node => node.textContent)).toEqual(['1', '2']);
    expect(within(pins).queryByRole('button', { name: '序号 3' })).toBeNull();
    // 点记号：在记号旁弹出这一行的说明——先是交互说明，再是其它有内容的列，空列不显示。
    fireEvent.click(within(pins).getByRole('button', { name: '序号 1' }));
    const bubble = screen.getByRole('dialog', { name: '序号 1 提交按钮' });
    const shown = bubble.textContent ?? '';
    expect(bubble.querySelector('h4')?.textContent).toBe('交互说明');
    expect(shown.indexOf('确认后才提交')).toBeGreaterThan(shown.indexOf('点按钮后弹出确认框'));
    expect(shown).toContain('每天最多提交 5 次');
    expect(shown).not.toContain('标题静态展示');
    expect(shown).not.toContain('标题缺失时显示默认文案');
    // Esc 关闭。
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    // 气泡里的按钮才去文档里定位控件；说明栏开着时直接滚过去并高亮。
    fireEvent.click(within(pins).getByRole('button', { name: '序号 1' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '查看完整说明' }));
    expect(scrolled.at(-1)).toBe(screen.getByRole('button', { name: '提交按钮' }));
    expect(screen.getByRole('button', { name: '提交按钮' }).classList.contains('oneprd-pin-flash')).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
    delete (HTMLElement.prototype as { clientHeight?: unknown }).clientHeight;
  }
});

it('分享页的流程图用内置图形画，不依赖分享页加载不了的 draw.io', async () => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
  vi.stubGlobal('__ONEPRD_SHARE_PARAMS__', { projectId: 'make', page: 'first.html' });
  render(<ProjectPreviewPage />);
  fireEvent.click(await screen.findByRole('button', { name: '流程图' }));
  const pane = await screen.findByLabelText('流程图预览');
  expect(pane.querySelector('svg')).toBeTruthy();
  expect(pane.querySelector('iframe')).toBeNull();
  expect([...document.querySelectorAll('iframe')].some(frame => (frame.getAttribute('srcdoc') ?? '').includes('viewer-static.min.js'))).toBe(false);
});

it('分享页的原型不注入 base 地址（分享页的安全策略禁止），应用内预览照常注入', async () => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
  const prototype = () => {
    const frame = document.querySelector<HTMLIFrameElement>('iframe[title="first.html"]');
    if (!frame?.getAttribute('srcdoc')) throw new Error('prototype frame not ready');
    return frame.getAttribute('srcdoc') ?? '';
  };
  render(<ProjectPreviewPage />);
  await waitFor(prototype);
  expect(prototype()).toContain('<base');
  cleanup();
  vi.stubGlobal('__ONEPRD_SHARE_PARAMS__', { projectId: 'make', page: 'first.html' });
  render(<ProjectPreviewPage />);
  await waitFor(prototype);
  expect(prototype()).not.toContain('<base');
});

const framedPrototype = (page: string) => {
  const frame = document.querySelector<HTMLIFrameElement>(`iframe[title="${page}"]`);
  if (!frame?.getAttribute('srcdoc')) throw new Error('prototype frame not ready');
  return frame;
};

it('桌面原型放进设备框里整体缩小显示，可以切换手机 / 桌面', async () => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
  render(<ProjectPreviewPage />);
  // 这份原型没有手机标记，自动判为桌面：整页缩小进 1280×800 的框，而不是在窄栏里被截掉。
  await waitFor(() => {
    if (!framedPrototype('first.html').closest('.oneprd-device-frame')) throw new Error('not framed yet');
  });
  expect(framedPrototype('first.html').closest('.oneprd-device-frame')?.className).toContain('is-desktop');
  // 桌面原型需要宽度：说明栏收窄，而不是按文档内容把原型挤成一条。
  expect(document.querySelector('.pv-shell')?.classList.contains('pv-shell--desktop')).toBe(true);
  const size = screen.getByRole('group', { name: '原型尺寸' });
  expect(within(size).getByRole('button', { name: '自动' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(within(size).getByRole('button', { name: '手机' }));
  await waitFor(() => expect(framedPrototype('first.html').closest('.oneprd-device-frame')?.className).toContain('is-mobile'));
  expect(within(size).getByRole('button', { name: '手机' }).getAttribute('aria-pressed')).toBe('true');
});

it('手机原型在「自动」下保持原来的显示方式，不加设备框', async () => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-project.json')) return new Response(null, { status: 404 });
    return new Response('<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head>'
      + '<body><div class="phone"><h1 id="title">今天的新鲜</h1></div></body></html>');
  }));
  render(<ProjectPreviewPage />);
  await waitFor(() => framedPrototype('first.html'));
  await waitFor(() => expect(screen.getByRole('group', { name: '原型尺寸' })).toBeTruthy());
  // 等设备检测跑完再断言：手机原型不会被套上设备框。
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(framedPrototype('first.html').closest('.oneprd-device-frame')).toBeNull();
  expect(document.querySelector('.pv-shell')?.classList.contains('pv-shell--desktop')).toBe(false);
});

it('左侧页面列表可以收起，收起后能再展开', async () => {
  render(<ProjectPreviewPage />);
  const sidebar = await screen.findByRole('complementary', { name: '项目页面' });
  fireEvent.click(within(sidebar).getByRole('button', { name: '收起侧栏' }));
  expect(screen.queryByRole('complementary', { name: '项目页面' })).toBeNull();
  expect(document.querySelector('.pv-shell')?.classList.contains('pv-shell--no-sidebar')).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '展开侧栏' }));
  expect(await screen.findByRole('complementary', { name: '项目页面' })).toBeTruthy();
  expect(document.querySelector('.pv-shell')?.classList.contains('pv-shell--no-sidebar')).toBe(false);
});

it('右侧说明可以收起让原型占满，再从底部开关恢复', async () => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
  render(<ProjectPreviewPage />);
  await waitFor(() => framedPrototype('first.html'));
  fireEvent.click(screen.getByRole('button', { name: '收起说明' }));
  expect(document.querySelector('main.pv-main')).toBeNull();
  expect(framedPrototype('first.html')).toBeTruthy();
  fireEvent.click(within(screen.getByRole('group', { name: '预览显示范围' })).getByRole('button', { name: '原型 + 说明' }));
  expect(document.querySelector('main.pv-main')).toBeTruthy();
});

it('说明栏收起时，点记号只弹气泡；点「查看完整说明」才展开说明栏并定位到那一行', async () => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-doc2.json')) return Response.json({
      articles: ['<h1>第一页</h1><table><tbody><tr><th>页面目标</th><th>交互说明</th></tr>'
        + '<tr><td><p><button data-page="first.html" data-anchor="@#submit" data-number="1" type="button" contenteditable="false">提交按钮</button></p></td><td><p>点按钮后弹出确认框</p></td></tr></tbody></table>'],
      articlePages: ['first.html'],
    });
    if (url.includes('oneprd-project.json')) return new Response(null, { status: 404 });
    return new Response('<button data-aiprd="submit">申请</button>');
  }));
  const scrolled: Element[] = [];
  const viewport = { configurable: true, get: () => 800 };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', viewport);
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', viewport);
  Object.defineProperty(Element.prototype, 'scrollIntoView', { configurable: true, writable: true, value: function (this: Element) { scrolled.push(this); } });
  try {
    render(<ProjectPreviewPage />);
    await screen.findByRole('button', { name: '提交按钮' });
    await waitFor(() => framedPrototype('first.html'));
    const frame = framedPrototype('first.html');
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow,
      data: { type: 'oneprd:rects', rects: [{ anchor: '@#submit', label: '提交', x: 40, y: 60, width: 80, height: 24, count: 1, visible: true }] },
    }));
    const pins = await screen.findByTestId('oneprd-doc-pins');
    await waitFor(() => expect(within(pins).getByRole('button', { name: '序号 1' })).toBeTruthy());
    fireEvent.click(within(screen.getByRole('group', { name: '预览显示范围' })).getByRole('button', { name: '仅原型' }));
    await waitFor(() => expect(document.querySelector('main.pv-main')).toBeNull());
    // 说明栏收着的时候，说明栏里的控件不在页面上，气泡照样能读。
    fireEvent.click(within(pins).getByRole('button', { name: '序号 1' }));
    expect(screen.getByRole('dialog', { name: '序号 1 提交按钮' }).textContent).toContain('点按钮后弹出确认框');
    expect(document.querySelector('main.pv-main')).toBeNull();
    expect(scrolled).toHaveLength(0);
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: '查看完整说明' }));
    expect(await screen.findByRole('button', { name: '提交按钮' })).toBeTruthy();
    expect(scrolled.at(-1)).toBe(screen.getByRole('button', { name: '提交按钮' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
    delete (HTMLElement.prototype as { clientHeight?: unknown }).clientHeight;
  }
});

it('气泡打开时点原型内部（iframe 空白处）也关闭；只认当前原型窗口的消息', async () => {
  window.history.replaceState({}, '', '/?projectId=make&p=annotation-demo&page=first.html');
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/oneprd/pages')) return Response.json(payload);
    if (url.includes('oneprd-doc2.json')) return Response.json({
      articles: ['<h1>第一页</h1><table><tbody><tr><th>页面目标</th><th>交互说明</th></tr>'
        + '<tr><td><p><button data-page="first.html" data-anchor="@#submit" data-number="1" type="button" contenteditable="false">提交按钮</button></p></td><td><p>点按钮后弹出确认框</p></td></tr>'
        + '<tr><td><p><button data-page="first.html" data-anchor="@#title" data-number="2" type="button" contenteditable="false">页面标题</button></p></td><td><p>标题静态展示</p></td></tr></tbody></table>'],
      articlePages: ['first.html'],
    });
    if (url.includes('oneprd-project.json')) return new Response(null, { status: 404 });
    return new Response('<button data-aiprd="submit">申请</button>');
  }));
  const viewport = { configurable: true, get: () => 800 };
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', viewport);
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', viewport);
  try {
    render(<ProjectPreviewPage />);
    await screen.findByRole('button', { name: '提交按钮' });
    await waitFor(() => framedPrototype('first.html'));
    const frame = framedPrototype('first.html');
    fireEvent(window, new MessageEvent('message', {
      source: frame.contentWindow,
      data: { type: 'oneprd:rects', rects: [
        { anchor: '@#submit', label: '提交', x: 40, y: 60, width: 80, height: 24, count: 1, visible: true },
        { anchor: '@#title', label: '标题', x: 40, y: 10, width: 200, height: 30, count: 1, visible: true },
      ] },
    }));
    const pins = await screen.findByTestId('oneprd-doc-pins');
    await waitFor(() => expect(within(pins).getByRole('button', { name: '序号 1' })).toBeTruthy());
    fireEvent.click(within(pins).getByRole('button', { name: '序号 1' }));
    const bubble = screen.getByRole('dialog', { name: '序号 1 提交按钮' });
    // 点气泡自己内部不关。
    fireEvent.pointerDown(bubble);
    expect(screen.getByRole('dialog', { name: '序号 1 提交按钮' })).toBeTruthy();
    // 不是当前原型 iframe 发来的消息不关。
    fireEvent(window, new MessageEvent('message', { source: window, data: { type: 'oneprd:pointerdown' } }));
    expect(screen.getByRole('dialog', { name: '序号 1 提交按钮' })).toBeTruthy();
    // 点原型内部（桥发来的消息）→ 关闭。
    fireEvent(window, new MessageEvent('message', { source: frame.contentWindow, data: { type: 'oneprd:pointerdown' } }));
    expect(screen.queryByRole('dialog')).toBeNull();
    // 再打开一个，点另一个记号切换，点外层空白仍关闭。
    fireEvent.click(within(pins).getByRole('button', { name: '序号 1' }));
    fireEvent.click(within(pins).getByRole('button', { name: '序号 2' }));
    expect(screen.getByRole('dialog', { name: '序号 2 页面标题' })).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('dialog')).toBeNull();
    // 点进原型后焦点在 iframe 里：原型里的非点选态 Esc 上报过来也关闭。
    fireEvent.click(within(pins).getByRole('button', { name: '序号 2' }));
    expect(screen.getByRole('dialog', { name: '序号 2 页面标题' })).toBeTruthy();
    fireEvent(window, new MessageEvent('message', { source: frame.contentWindow, data: { type: 'oneprd:escape' } }));
    expect(screen.queryByRole('dialog')).toBeNull();
  } finally {
    delete (HTMLElement.prototype as { clientWidth?: unknown }).clientWidth;
    delete (HTMLElement.prototype as { clientHeight?: unknown }).clientHeight;
  }
});

it('controlPinsFromHtml 读出控件所在行的其它列，空列不读，多段文字分行', () => {
  const pins = controlPinsFromHtml(
    '<table><tr><th>页面目标</th><th>交互说明</th><th>业务规则</th></tr>'
      + '<tr><td><button data-page="a.html" data-anchor="@#x" data-number="1">甲</button></td><td><p>点一下</p><p>再点一下</p></td><td></td></tr></table>',
    'a.html',
  );
  expect(pins).toEqual([{ number: 1, anchor: '@#x', label: '甲', cells: [{ title: '交互说明', text: '点一下\n再点一下' }] }]);
});

it('气泡放在记号旁边有地方的那一侧，不会被原型栏的上沿截掉', () => {
  expect(pinBubblePlacement({ right: 100, middle: 300, width: 800, height: 900 })).toMatchObject({ side: 'right', left: 112, width: 320, top: 284, tail: 14 });
  // 右边放不下：改放左边。
  expect(pinBubblePlacement({ right: 780, middle: 300, width: 800, height: 900 })).toMatchObject({ side: 'left', left: 426, width: 320 });
  // 右边地方不多：气泡收窄，但仍然在记号右侧。
  expect(pinBubblePlacement({ right: 100, middle: 300, width: 300, height: 900 })).toMatchObject({ side: 'right', left: 112, width: 182 });
  // 记号贴着上沿：气泡不超出原型栏。
  expect(pinBubblePlacement({ right: 100, middle: 20, width: 800, height: 900 })).toMatchObject({ top: 8, tail: 14 });
});
