// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import {
  buildWorkspacePermissions,
  buildWorkspaceSeatSummary,
  type WorkspaceCollabContext,
} from '@open-design/contracts';

import { FileViewer } from '../src/components/FileViewer';
import { CollabProvider, type CollabContextValue } from '../src/collab/collab-context';
import { I18nProvider } from '../src/i18n';
import { ProjectRequirements, projectGraph } from '../src/oneprd/ProjectRequirements';
import { emptyPrd } from '../src/oneprd/editor-model';
import { freezeDesign } from '../src/oneprd/design-store';
import { syncShapes, type Layer } from '../src/oneprd/design-layers';
import { designEdits, designSource } from '../src/oneprd/design-source';
import { DesignPalette } from '../src/oneprd/DesignPalette';
import type { ProjectFile } from '../src/types';

vi.mock('../src/analytics/provider', () => ({
  useAnalytics: () => ({ track: vi.fn(), newRequestId: vi.fn(() => 'req-1') }),
}));

const context = {
  workspaceId: 'ws-1',
  workspaceType: 'personal',
  teamId: null,
  workspaceMemberId: 'wm-1',
  role: 'owner',
  memberStatus: 'active',
  lifecycleState: 'active',
  billingState: 'active',
  planId: null,
  providerMode: 'platform_credits',
  seatSummary: buildWorkspaceSeatSummary({ seatLimit: 5, usedSeats: 1 }),
  permissions: buildWorkspacePermissions({ role: 'member', lifecycleState: 'active' }),
} as unknown as WorkspaceCollabContext;

function htmlFile(): ProjectFile {
  return {
    name: 'index.html',
    path: 'index.html',
    type: 'file',
    size: 1024,
    mtime: 1710000000,
    kind: 'html',
    mime: 'text/html',
    artifactManifest: {
      version: 1,
      kind: 'html',
      title: 'Page',
      entry: 'index.html',
      renderer: 'html',
      exports: ['html'],
    },
  } as ProjectFile;
}

const oneprd = {
  title: '计数器',
  background: '',
  goal: '',
  rules: [
    { id: 'r1', number: 1, title: '加一', detail: '', acceptance: '', status: 'confirmed', anchor: 'a1' },
    { id: 'r2', number: 2, title: '重置', detail: '', acceptance: '', status: 'draft', anchor: 'a2' },
    { id: 'r3', number: 3, title: '文档规则', detail: '', acceptance: '', status: 'draft', anchor: '' },
  ],
  nodes: [],
  edges: [],
  pending: false,
};

function stubFetch(prd = oneprd) {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/workspace/context')) return json({ context });
      if (url.endsWith('/versions')) {
        return json({
          file: { name: 'index.html' },
          versions: [
            {
              id: 'v1',
              fileName: 'index.html',
              version: 1,
              label: 'v1',
              createdAt: 1,
              source: 'manual',
              prompt: null,
              size: 1,
              mime: 'text/html',
              kind: 'html',
              current: true,
            },
          ],
          prdBase: { versionId: 'v1', digest: 'd1' },
        });
      }
      if (url.includes('/versions/v1')) return json({ version: { id: 'v1', version: 1 }, content: '', oneprd: prd });
      return json({ deployments: [] });
    }),
  );
}

const props: ComponentProps<typeof FileViewer> = {
  projectKind: 'prototype',
  projectId: 'p1',
  file: htmlFile(),
  liveHtml: '<html><body>hi</body></html>',
};

function renderViewer(onElementEdit = vi.fn()) {
  const collab: CollabContextValue = {
    workspaceContext: context,
    workspaceContextLoading: false,
    enabled: false,
    member: null,
    present: [],
    publishedVersion: null,
    syncState: null,
    viewerOnly: false,
    writerAuthority: 'allowed',
    isOwner: true,
    isEffectiveOwner: true,
    isSharedNonOwner: false,
    ownerDisplayName: null,
    ownerRole: null,
    downloadPending: false,
    reportChange: () => {},
    requestPublish: () => {},
    refreshPresence: () => {},
    checkStatusNow: () => {},
  };
  return render(
    <I18nProvider initial="zh-CN">
      <CollabProvider value={collab}>
        <FileViewer {...props} onElementEdit={onElementEdit} />
      </CollabProvider>
    </I18nProvider>,
  );
}

beforeEach(() => stubFetch());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sources = ['目录/申请.html', '审批.html'].map((path) => ({
  path, title: path, mtime: 1,
  prd: {
    ...emptyPrd(path), goal: '目标 ' + path,
    nodes: [{ id: 'start', label: '开始', ruleIds: ['r1'] }, { id: 'end', label: '完成', ruleIds: [] }],
    edges: [{ from: 'start', to: 'end', label: '通过' }],
  },
}));

it('合并流程时隔离不同页面的同名节点和规则', () => {
  const graph = projectGraph(sources);
  expect(new Set(graph.nodes.map((node) => node.id)).size).toBe(4);
  expect(graph.nodes[0]!.ruleIds).not.toEqual(graph.nodes[2]!.ruleIds);
  expect(graph.edges[1]).toMatchObject({ from: graph.nodes[2]!.id, to: graph.nodes[3]!.id });
});

it('双击项目流程节点时传递所属文件和原始节点 ID', async () => {
  const open = vi.fn();
  vi.stubGlobal('fetch', async () => Response.json({ pages: sources }));
  render(<I18nProvider initial="zh-CN">
    <ProjectRequirements projectId="p1" view="flow" initialPage="审批.html" files={sources.map(({ path }) => ({ name: path }))}
      dirty={new Set()} onOpen={open} />
  </I18nProvider>);
  const frame = await screen.findByTitle('Draw.io');
  const header = screen.getByLabelText('流程页面').closest('header')!;
  for (const name of ['导入', '重新加载']) {
    expect(within(header).getByRole('button', { name })).toBeTruthy();
  }
  for (const name of ['预览', '同步到对话', '保存', '关闭']) {
    expect(within(header).queryByRole('button', { name })).toBeNull();
  }
  expect(within(header).getByLabelText('导出流程图')).toBeTruthy();
  expect(frame.closest('aside')?.querySelector('.oneprd-actions--inline, .oneprd-drawio__bar')).toBeNull();
  expect((screen.getByLabelText('流程页面') as HTMLSelectElement).value).toBe('审批.html');
  fireEvent.change(screen.getByLabelText('流程页面'), { target: { value: '' } });
  expect(within(header).queryByLabelText('导出流程图')).toBeNull();
  fireEvent.doubleClick(document.querySelector('[data-node="目录/申请.html:end"]')!);
  expect(open).toHaveBeenCalledWith('目录/申请.html', 'flow', 'end');
});

it('项目文档汇总未打开的页面，点击编辑时带回对应源文件', async () => {
  const open = vi.fn();
  const fetchPages = vi.fn(async (url: string) => url.endsWith('/pages') ? Response.json({ pages: sources }) : new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetchPages);
  const files = sources.map(({ path }) => ({ name: path })).concat({ name: '空白.html' });
  render(<I18nProvider initial="zh-CN">
    <ProjectRequirements projectId="p1" view="doc" files={files} dirty={new Set()} onOpen={open} />
  </I18nProvider>);
  await screen.findByText('目标 目录/申请.html');
  expect(screen.getByRole('option', { name: '空白' })).toBeTruthy();
  expect(screen.getByText('目标 目录/申请.html')).toBeTruthy();
  expect(screen.getByText('目标 审批.html')).toBeTruthy();
  fireEvent.click(screen.getAllByRole('button', { name: '编辑章节' })[1]!);
  expect(open).toHaveBeenCalledWith('审批.html', 'doc');
  expect(fetchPages).toHaveBeenCalledTimes(3);
  expect(fetchPages.mock.calls.filter(([url]) => url.endsWith('/pages'))).toHaveLength(1);
});

it('项目正文直接写作，空章节从目录添加，失焦恢复排版并自动保存', async () => {
  let stored = { template: 'general', extras: [], sections: { scope: '**已有范围**' } };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (url.endsWith('/pages')) return Response.json({ pages: sources });
    if (url.endsWith('oneprd-project.json')) return Response.json(stored);
    if (init?.method === 'POST') {
      stored = JSON.parse(JSON.parse(String(init.body)).content);
      return Response.json({ file: { name: 'oneprd-project.json' } });
    }
    return new Response(null, { status: 404 });
  });
  render(<I18nProvider initial="zh-CN">
    <ProjectRequirements projectId="p1" view="doc" files={sources.map(({ path }) => ({ name: path }))} dirty={new Set()} onOpen={vi.fn()} />
  </I18nProvider>);
  fireEvent.click(await screen.findByText('已有范围'));
  const body = screen.getByRole('textbox', { name: '本期范围' });
  expect(body).toHaveProperty('value', '**已有范围**');
  fireEvent.change(body, { target: { value: '**调整后范围**' } });
  fireEvent.blur(body);
  expect(screen.getByText('调整后范围').tagName).toBe('STRONG');
  expect(document.querySelector('[data-chapter="risks"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '风险与待确认' }));
  const added = screen.getByRole('textbox', { name: '风险与待确认' });
  expect(document.activeElement).toBe(added);
  fireEvent.change(added, { target: { value: '需确认审批时限' } });
  fireEvent.blur(added);
  await waitFor(() => expect(stored.sections).toEqual({ scope: '**调整后范围**', risks: '需确认审批时限' }), { timeout: 3000 });
});

it('项目文档分组提供项目级 PRD 文档入口，点击显示全部页面需求', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) =>
    url.endsWith('/pages') ? Response.json({ pages: sources }) : new Response('', { status: 404 }),
  ));
  render(<I18nProvider initial="zh-CN">
    <ProjectRequirements projectId="p1" view="doc" files={sources.map(({ path }) => ({ name: path }))}
      dirty={new Set()} onOpen={vi.fn()} />
  </I18nProvider>);
  await screen.findByText('目标 目录/申请.html');
  const nav = screen.getByRole('navigation', { name: '文档目录' });
  expect(nav.querySelector('.pv-icon--page')).toBeTruthy();
  expect(nav.querySelector('.pv-nav-item__path')).toBeNull();
  const toggle = within(nav).getByRole('button', { name: /项目文档/ });
  fireEvent.click(toggle);
  expect(within(nav).queryByRole('button', { name: '项目 PRD 文档' })).toBeNull();
  fireEvent.click(toggle);
  const doc = within(nav).getByRole('button', { name: '项目 PRD 文档' });
  fireEvent.click(doc);
  expect(await screen.findByText('目标 目录/申请.html')).toBeTruthy();
  expect(screen.getByText('目标 审批.html')).toBeTruthy();
});

it('文档可跨页定位同名规则，外部更新后保留草稿并阻止覆盖', async () => {
  const pages = sources.map(item => ({ ...item, prd: oneprd }));
  const article = { id: 'doc', title: '审批说明', body: pages.map(({ path }) => '[' + path + '](#oneprd/' + encodeURIComponent(path) + '/r1)').join('\n\n') };
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/pages')) return Response.json({ pages });
    if (url.includes('oneprd-documents.json')) return Response.json([article]);
    if (url.includes('oneprd-project.json')) return new Response(null, { status: 404 });
    return new Response('<button data-aiprd="a1">提交</button>');
  });
  vi.stubGlobal('fetch', request);
  render(<I18nProvider initial="zh-CN">
    <ProjectRequirements projectId="p1" view="doc" files={pages.map(({ path }) => ({ name: path }))} dirty={new Set()} onOpen={vi.fn()} />
  </I18nProvider>);
  fireEvent.click(await screen.findByRole('button', { name: article.title }));
  for (const { path } of pages) {
    fireEvent.click(screen.getByRole('link', { name: path }));
    await waitFor(() => expect(document.querySelector('iframe')?.title).toBe(path));
    expect(screen.getByRole('heading', { name: article.title })).toBeTruthy();
  }
  fireEvent.click(screen.getByRole('button', { name: '编辑文档' }));
  fireEvent.change(screen.getByPlaceholderText('Markdown'), { target: { value: '本地修改' } });
  article.body = '其他人保存的内容';
  fireEvent.click(screen.getByRole('button', { name: '保存' }));
  expect((await screen.findByRole('alert')).textContent).toContain('版本已被其他人更新');
  expect(screen.getByDisplayValue('本地修改')).toBeTruthy();
  expect(request.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it('从项目视图进入对应源文件的章节编辑器', async () => {
  render(<I18nProvider initial="zh-CN"><FileViewer {...props} oneprdRequest={{ view: 'doc' }} /></I18nProvider>);
  expect(await screen.findByDisplayValue('加一')).toBeTruthy();
  expect(screen.getByTestId('oneprd-doc-export-word')).toBeTruthy();
}, 20000);

it('设计稿使用当前画面，保留手机框样式并移除脚本和敏感输入', () => {
  const source = '<style>/* <div> */ .phone { width:390px }</style><style>button { color:red }</style><body>旧内容</body>';
  const html = freezeDesign(source, {
    version: 1, hash: '', entries: [], htmlAttrs: {}, bodyAttrs: { class: 'phone' },
    bodyHtml: '<button onclick="open()" data-aiprd="send">查看派送</button><input type="password" value="private"><script>open()</script>',
  }, 'https://example.org/');
  const doc = new DOMParser().parseFromString(html, 'text/html');
  expect(doc.body.className).toBe('phone');
  expect(doc.querySelector('[data-aiprd="send"]')?.textContent).toBe('查看派送');
  expect(doc.querySelector('script,[onclick],input[value]')).toBeNull();
  expect(doc.querySelectorAll('style')).toHaveLength(2);
  expect(doc.querySelector('style')?.textContent).toContain('390px');
});

it('设计稿直接更新原型，保留图标、原有样式和点击行为，撤销回到原文件', () => {
  const base = '<style>button {color:red}</style><button id="send" style="padding:5px" onclick="send()"><svg></svg>查看派送</button>';
  const html = designSource(base, [{ selector: '#send', original: '查看派送', text: '立即派送', styles: { translate: '12px 4px' } }]);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const button = doc.querySelector('button')!;
  expect(button.textContent).toBe('立即派送');
  expect(button.style.translate).toBe('12px 4px');
  expect(button.style.padding).toBe('5px');
  expect(button.getAttribute('onclick')).toBe('send()');
  expect(button.querySelector('svg')).toBeTruthy();
  expect(doc.querySelector('style')).toBeTruthy();
  expect(doc.scripts).toHaveLength(0);
  expect(designSource(base, [])).toBe(base);
});

it('新增文字和跳转可写回原型，撤销重做不重复创建图层', () => {
  const base = '<main>首页</main>';
  const doc = new DOMParser().parseFromString(base, 'text/html');
  const layers: Layer[] = [];
  const shape = { shape: 'text' as const, text: '</div><script>alert(1)</script>', link: './detail.html',
    width: 140, x: 25, y: 48, opacity: 70, note: '本机备注' };
  const changes = { 'new-1': shape };
  syncShapes(doc, layers, changes);
  const output = designSource(base, designEdits(layers, changes));
  const html = new DOMParser().parseFromString(output, 'text/html');
  const node = html.querySelector<HTMLElement>('[data-oneprd-shape]')!;
  expect(node.textContent).toBe(shape.text);
  expect(node.dataset.oneprdLink).toBe('./detail.html');
  expect(node.style.translate).toBe('25px 48px');
  expect(node.style.opacity).toBe('0.7');
  expect(html.scripts).toHaveLength(1);
  expect(output).not.toContain('本机备注');
  syncShapes(doc, layers, {});
  expect(doc.body.innerHTML).toBe(base);
  expect(layers).toHaveLength(0);
  syncShapes(doc, layers, changes);
  syncShapes(doc, layers, changes);
  expect(doc.querySelectorAll('[data-oneprd-shape]')).toHaveLength(1);
});

it('锁定、组合和备注仅保存在设计稿内', () => {
  const layer = { id: 'body', el: document.body, original: '', label: 'body', style: '', inline: false };
  const changes = { body: { note: '仅限本机', locked: true, group: 'group-id' } };
  expect(designEdits([layer], changes)).toEqual([]);
});

it('设计稿色卡可切换背景与字色，并单独修改渐变终点', () => {
  const onChange = vi.fn();
  const css = document.createElement('div').style;
  css.backgroundImage = 'linear-gradient(135deg, rgb(0, 0, 0), rgb(255, 255, 255))';
  css.color = 'rgb(0, 0, 0)';
  render(<DesignPalette zh layers={[]} css={css} onChange={onChange} onPage={() => {}} />);
  const palette = within(screen.getByLabelText('调色板'));
  fireEvent.click(palette.getByText('终点'));
  fireEvent.click(palette.getByLabelText('#1D4ED8'));
  expect(onChange).toHaveBeenLastCalledWith({ background: 'linear-gradient(135deg, rgb(0, 0, 0), #1d4ed8ff)' }, false);
  fireEvent.click(palette.getByText('字色'));
  fireEvent.click(palette.getByLabelText('#FFFFFF'));
  expect(onChange).toHaveBeenLastCalledWith({ color: '#ffffffff' }, false);
});

it('整页背景写回完整文档和 HTML 片段，覆盖旧渐变并保留透明度', () => {
  const edits = designEdits([{ id: 'body', el: document.body, original: '', label: 'body', style: '', inline: false }],
    { body: { background: '#ff000080' } });
  const page = designSource('<html><body style="background-image:linear-gradient(blue,red)">内容</body></html>', edits);
  const body = new DOMParser().parseFromString(page, 'text/html').body;
  expect(body.style.backgroundImage).toBe('none');
  expect(body.style.backgroundColor).toMatch(/^rgba\(255, 0, 0, 0\.5/);
  const fragment = designSource('<main>内容</main>', edits);
  expect(fragment).toContain('<style>body {');
  expect(fragment).toContain('background-color: rgba(');
});

it('动态原型的设计稿文字只能作为文本，定位不到静态图层时阻止写入', () => {
  const edit = { selector: 'button', original: '查看派送', text: '</script><img src=x>', styles: {} };
  const base = '<!doctype html><html><body><script>render()</script></body></html>';
  const doc = new DOMParser().parseFromString(designSource(base, [edit]), 'text/html');
  expect(doc.scripts).toHaveLength(2);
  expect(doc.querySelector('img')).toBeNull();
  expect(() => designSource('<button>新内容</button>', [edit])).toThrow('missing-layer');
});

it('预览承载需求标注，保留设计稿和版本历史入口', async () => {
  renderViewer();
  const group = await screen.findByRole('tablist', { name: 'View mode' });
  const labels = Array.from(group.querySelectorAll('button')).map((node) =>
    (node.textContent ?? '').replace('✓', '').trim(),
  );
  expect(labels).toEqual([expect.stringContaining('预览'), '设计稿', '版本历史']);
  expect(screen.queryByRole('tab', { name: '源码' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '代码' })).toBeNull();
}, 20000);

it('预览内快捷编辑支持中文输入、取消、连续暂存、删除和失败重试', async () => {
  stubFetch({ ...oneprd, rules: [] });
  const send = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
  renderViewer(send);
  await screen.findByRole('button', { name: 'AI 编辑' });
  const frame = document.querySelector<HTMLIFrameElement>('iframe[data-od-active="true"]')!;
  const pick = async (name: string) => {
    const data = { type: 'oneprd:edit', anchor: '@#' + name, html: '<button>' + name + '</button>' };
    fireEvent(window, new MessageEvent('message', { data, source: frame.contentWindow }));
    const field = await screen.findByLabelText('修改意见');
    fireEvent.change(field, { target: { value: '修改' + name } });
    return field;
  };
  const field = await pick('取消');
  fireEvent.keyDown(field, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(field, { key: 'Escape' });
  expect(screen.queryByLabelText('修改意见')).toBeNull();
  for (const name of ['标题', '删除', '按钮']) fireEvent.keyDown(await pick(name), { key: 'Enter', shiftKey: true });
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '查看修改' }));
  fireEvent.click(screen.getByRole('button', { name: '移除第 2 条' }));
  fireEvent.click(screen.getByRole('button', { name: '全部发送' }));
  await screen.findByRole('alert');
  expect(send.mock.calls[0]![0]).toContain('修改标题');
  expect(send.mock.calls[0]![0]).toContain('<button>按钮</button>');
  expect(send.mock.calls[0]![0]).not.toContain('修改删除');
  fireEvent.click(screen.getByRole('button', { name: '全部发送' }));
  await waitFor(() => expect(screen.queryByText('全部发送')).toBeNull());
  expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
  fireEvent.keyDown(await pick('单条'), { key: 'Enter' });
  await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
  expect(send).toHaveBeenLastCalledWith(expect.stringContaining('修改单条'), false);
}, 20000);

it('无标注页面发送给 AI 后退出点选并复用预览文档', async () => {
  stubFetch({ ...oneprd, rules: [] });
  const send = vi.fn().mockResolvedValue(true);
  renderViewer(send);
  const edit = await screen.findByRole('button', { name: 'AI 编辑' });
  fireEvent.click(edit);
  const frame = document.querySelector<HTMLIFrameElement>('iframe[data-od-active="true"]')!;
  const source = frame.srcdoc;
  expect(source).toContain('oneprd:edit');
  const data = { type: 'oneprd:edit', anchor: '@body', html: '<body>hi</body>' };
  fireEvent(window, new MessageEvent('message', { data, source: frame.contentWindow }));
  fireEvent.change(await screen.findByLabelText('修改意见'), { target: { value: '改红色' } });
  fireEvent.click(screen.getByRole('button', { name: '发送给 AI' }));
  await waitFor(() => expect(edit.getAttribute('aria-pressed')).toBe('false'));
  expect(send).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledWith(expect.stringContaining('改红色'), false);
  expect(document.querySelector('iframe[data-od-active="true"]')).toBe(frame);
  expect(frame.srcdoc === source).toBe(true);
}, 20000);

it('只有当前一项选中，计数用小圆形数字跟着清单走', async () => {
  renderViewer();
  const preview = await screen.findByRole('tab', { name: /预览/ });
  expect(preview.getAttribute('aria-selected')).toBe('true');

  // 打开文件就能看到计数（只有带锚点的两条规则算角标）。
  const rulesTab = await screen.findByRole('tab', { name: /预览\s*2/ });
  expect(rulesTab.querySelector('.oneprd-tabbar__count')?.textContent).toBe('2');

  fireEvent.click(rulesTab);
  // 需求操作条挂在顶部工具条的槽位里，画布上不再另占一行。
  const actions = await screen.findByTestId('oneprd-actions');
  expect(screen.getByTestId('oneprd-actions-slot').contains(actions)).toBe(true);
  expect(Array.from(actions.querySelectorAll('button'), button => button.textContent)).toEqual(['点选元素', '手动编辑', 'AI 编辑']);
  expect(actions.querySelectorAll('button[aria-pressed="false"]')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button', { name: '点选元素' }));
  fireEvent.click(screen.getByRole('button', { name: '取消点选', pressed: true }));
  expect(screen.getByRole('button', { name: '点选元素', pressed: false })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '标记' })).toBeNull();
  expect(screen.queryByRole('tab', { name: /需求标注/ })).toBeNull();
  expect(screen.getByRole('tab', { name: /预览/ }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '版本历史' }));
  expect(rulesTab.getAttribute('aria-selected')).toBe('false');
  fireEvent.click(rulesTab);
  expect(rulesTab.getAttribute('aria-selected')).toBe('true');
}, 20000);
