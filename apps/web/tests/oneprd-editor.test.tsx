// @vitest-environment jsdom
import { useCallback, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrdBase, ProjectPrd } from '@open-design/contracts/studio';
import { I18nProvider } from '../src/i18n';
import { ONEPRD_EVENT } from '../src/oneprd/composer';
import { buildDrawing, readDrawing } from '../src/oneprd/drawio-model';
import { prdDirty } from '../src/oneprd/editor-model';
import { buildElementEditPrompt } from '../src/oneprd/flow-model';
import { OneprdEditor } from '../src/oneprd/OneprdEditor';
import { OneprdTabs, type OneprdTab } from '../src/oneprd/OneprdTabs';

type Call = { url: string; init?: RequestInit };

const calls: Call[] = [];
let respond: (url: string, init?: RequestInit) => unknown;

const ok = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
  blob: async () => new Blob([]),
});

const fail = (status: number, message: string) => ({
  ok: false,
  status,
  json: async () => ({ error: { message } }),
  text: async () => message,
  blob: async () => new Blob([]),
});

const version = (id: string, number: number, extra: Record<string, unknown> = {}) => ({
  id,
  fileName: 'index.html',
  version: number,
  label: `v${number}`,
  createdAt: 1_766_000_000_000 + number,
  source: 'manual',
  prompt: null,
  size: 120,
  mime: 'text/html',
  kind: 'html',
  current: number === 1,
  ...extra,
});

const prd = (over: Partial<ProjectPrd> = {}): ProjectPrd => ({
  title: '计数器',
  background: '让用户点一下就加一',
  goal: '验证需求清单',
  ideal: '点一次就立刻看到结果',
  testCases: '点击加一、重复点击',
  risks: '无',
  rules: [
    { id: 'r1', number: 1, title: '加一', detail: '点击按钮加一', acceptance: '数字加一', status: 'confirmed', anchor: 'a1' },
    { id: 'r2', number: 2, title: '隐藏项', detail: '被隐藏的元素', acceptance: '', status: 'draft', anchor: 'a2' },
    { id: 'r3', number: 3, title: '重复项', detail: '两个元素同锚点', acceptance: '', status: 'draft', anchor: 'a3' },
    { id: 'r4', number: 4, title: '文档规则', detail: '没有角标', acceptance: '', status: 'draft', anchor: '' },
    { id: 'r5', number: 5, title: '缺失项', detail: '锚点找不到元素', acceptance: '', status: 'draft', anchor: 'a9' },
  ],
  nodes: [{ id: 'n1', label: '开始', ruleIds: ['r1'] }],
  edges: [],
  pending: false,
  ...over,
});

const prdBase: PrdBase = { versionId: 'v1', digest: 'digest-1' };

const defaultRespond = (url: string, init?: RequestInit) => {
  if (url.includes('/oneprd/deliveries')) return ok({ deliveries: [] });  if (url.endsWith('/versions') && (!init || init.method !== 'POST')) {
    return ok({ file: { name: 'index.html' }, versions: [version('v1', 1)], prdBase });
  }
  if (url.endsWith('/versions') && init?.method === 'POST') {
    return ok({ version: version('v2', 2) });
  }
  if (url.includes('/versions/v1')) {
    return ok({ version: version('v1', 1), content: '<html></html>', oneprd: prd() });
  }
  if (url.includes('/versions/') && url.endsWith('/restore')) {
    return ok({ file: { name: 'index.html' }, version: version('v9', 9) });
  }
  return ok({});
};

function Harness({
  path = 'index.html',
  projectId = 'p1',
  active = true,
  onDirtyChange,
}: {
  path?: string;
  projectId?: string;
  active?: boolean;
  onDirtyChange?: (dirty: boolean) => void;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const setHostRef = useCallback((element: HTMLDivElement | null) => setHost(element), []);
  const [view, setView] = useState<OneprdTab>('rules');
  return (
    <div>
      <div ref={setHostRef} data-testid="oneprd-stack">
        <iframe title="preview" data-od-render-mode="srcdoc" data-od-active="true" />
      </div>
      <OneprdTabs
        mode="preview"
        active={active}
        view={view}
        count={0}
        onView={setView}
      />
      <button aria-pressed={view === 'doc'} onClick={() => setView('doc')}>编辑章节</button>
      <button aria-pressed={view === 'flow'} onClick={() => setView('flow')}>编辑流程</button>
      <OneprdEditor
        projectId={projectId}
        path={path}
        host={host}
        reloadKey={0}
        active={active}
        view={view}
        onView={setView}
        onDirtyChange={onDirtyChange}
        onClose={() => {}}
      />
    </div>
  );
}

function TabsHarness() {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const setHostRef = useCallback((element: HTMLDivElement | null) => setHost(element), []);
  const [view, setView] = useState<OneprdTab>('rules');
  const [count, setCount] = useState(0);
  return (
    <div>
      <div ref={setHostRef} data-testid="oneprd-stack">
        <iframe title="preview" data-od-render-mode="srcdoc" data-od-active="true" />
      </div>
      <OneprdTabs
        mode="preview"
        active
        view={view}
        count={count}
        onView={next => setView(next === view ? 'rules' : next)}
      />
      <button onClick={() => setView('doc')}>编辑章节</button>
      <OneprdEditor
        projectId="p1"
        path="index.html"
        host={host}
        reloadKey={0}
        active
        view={view}
        onView={setView}
        onCount={setCount}
        onClose={() => setView('rules')}
      />
    </div>
  );
}

function mountTabs() {
  return render(
    <I18nProvider initial="zh-CN">
      <TabsHarness />
    </I18nProvider>,
  );
}

function mount(
  path = 'index.html',
  active = true,
  onDirtyChange?: (dirty: boolean) => void,
) {
  return render(
    <I18nProvider initial="zh-CN">
      <Harness path={path} active={active} onDirtyChange={onDirtyChange} />
    </I18nProvider>,
  );
}

// 默认停在画布（无侧栏）视图，规则编辑在「PRD 文档」里打开。
function openDoc() {
  fireEvent.click(screen.getByRole('button', { name: '编辑章节' }));
}

function sendRects(rects: unknown[]) {
  const frame = document.querySelector('iframe') as HTMLIFrameElement;
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { data: { type: 'oneprd:rects', rects }, source: frame.contentWindow }),
    );
  });
}

function sendPicked(anchor: string) {
  const frame = document.querySelector('iframe') as HTMLIFrameElement;
  act(() => {
    window.dispatchEvent(
      new MessageEvent('message', { data: { type: 'oneprd:picked', anchor }, source: frame.contentWindow }),
    );
  });
}

const rect = (anchor: string, over: Record<string, unknown> = {}) => ({
  anchor,
  x: 10,
  y: 20,
  width: 80,
  height: 24,
  count: 1,
  visible: true,
  ...over,
});

beforeEach(() => {
  calls.length = 0;
  respond = defaultRespond;
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return respond(url, init) as never;
  }) as never;
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('oneprd editor', () => {
  it('AI 编辑提示词带上页面需求与匹配规则', () => {
    const prompt = buildElementEditPrompt({
      note: '改红色', path: 'preview/index.html',
      target: { anchor: '@#hero', html: '<div id="hero">标题</div>' },
      prd: prd({ testCases: '点击加一 [r1]\n重复点击', rules: [
        { id: 'r1', number: 1, title: '加一', detail: '点击按钮加一', acceptance: '数字加一', status: 'confirmed', anchor: '@#hero' },
        { id: 'r2', number: 2, title: '无关规则', detail: '其他说明', acceptance: '', status: 'draft', anchor: 'a2' },
      ] }),
    });
    expect(prompt).toContain('改红色');
    expect(prompt).toContain('preview/index.html');
    expect(prompt).toContain('让用户点一下就加一');
    expect(prompt).toContain('验证需求清单');
    expect(prompt).toContain('点击按钮加一');
    expect(prompt).toContain('数字加一');
    expect(prompt).not.toContain('其他说明');
    expect(prompt).toContain('CSS: #hero');
    expect(prompt).toContain('<div id="hero">标题</div>');
    expect(prompt).toContain('→ 开始');
    expect(prompt).toContain('测试集 · 点击加一 [r1]');
    expect(prompt).toContain('只改用户要求涉及的元素');
  });

  it('AI 编辑带上选中元素和文件，发送失败可重试，成功后退出', async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const frame = document.createElement('iframe');
    host.appendChild(frame);
    const send = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    const close = vi.fn();
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    const editor = render(<I18nProvider initial="zh-CN">
      <OneprdEditor projectId="p1" path="preview/index.html" host={host} reloadKey={0} active={false}
        onElementEdit={send} onClose={close} />
    </I18nProvider>);
    await waitFor(() => expect(globalThis.fetch).toHaveBeenCalledTimes(2));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const data = { type: 'oneprd:edit', anchor: '@#hero', html: '<div id="hero">标题</div>' };
    act(() => { window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow })); });
    const field = await screen.findByLabelText('修改意见');
    expect(post).toHaveBeenCalledWith(expect.objectContaining({ selected: '@#hero', on: false }), '*');
    fireEvent.change(field, { target: { value: '改红色' } });
    fireEvent.click(screen.getByRole('button', { name: '发送给 AI' }));
    await screen.findByRole('alert');
    expect(send.mock.calls[0]![0]).toContain('改红色');
    expect(send.mock.calls[0]![0]).toContain('preview/index.html');
    expect(send.mock.calls[0]![0]).toContain(data.html);
    expect(send.mock.calls[0]![0]).toContain('让用户点一下就加一');
    expect(send.mock.calls[0]![0]).toContain('点击按钮加一');
    expect(send.mock.calls[0]![1]).toBe(false);
    expect(close).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '发送到输入框' }));
    await waitFor(() => expect(close).toHaveBeenCalledOnce());
    expect(send).toHaveBeenLastCalledWith(send.mock.calls[0]![0], true);
    editor.unmount();
    host.remove();
  });

  it('把隐藏、缺失、重复和文档规则分开，隐藏元素明确标注当前不可见', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    sendRects([
      rect('a1'),
      rect('a2', { visible: false }),
      rect('a3', { count: 2 }),
      rect('a9', { count: 0, visible: false }),
    ]);
    expect(screen.getByText('当前不可见')).toBeTruthy();
    expect(screen.getByText('多个元素匹配，需要重绑')).toBeTruthy();
    expect(screen.getByText('未找到元素，需要重绑')).toBeTruthy();
    expect(screen.getByText('文档规则，无角标')).toBeTruthy();
  });

  it('未在当前视图渲染的锚点只提示打开对应弹窗，不要求重绑', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    sendRects([
      rect('a1'),
      rect('a2', { visible: false }),
      rect('a3', { count: 2 }),
    ]);
    expect(screen.getByText('当前视图未显示，打开对应弹窗后可定位')).toBeTruthy();
    expect(screen.getByText('1 条规则在当前视图未显示，打开对应弹窗后可定位')).toBeTruthy();
    expect(screen.queryByText('未找到元素，需要重绑')).toBeNull();
  });

  it('重绑把点选到的锚点写回草稿，不派发保存', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('重复项');
    sendRects([rect('a1'), rect('a3', { count: 2 })]);
    const duplicateRow = screen.getByDisplayValue('重复项').closest('li') as HTMLElement;
    fireEvent.click(within(duplicateRow).getByText('重绑'));
    // 重绑会切回画布，好让窄屏也能选元素并看到「取消点选」。
    expect(screen.getByRole('button', { name: '取消点选' })).toBeTruthy();
    expect(screen.queryByDisplayValue('重复项')).toBeNull();
    sendPicked('a5');
    openDoc();
    const updated = screen.getByDisplayValue('重复项').closest('li') as HTMLElement;
    expect(within(updated).getByText('a5')).toBeTruthy();
    expect(calls.some((call) => call.init?.method === 'POST')).toBe(false);
  });

  it('从角标清单打开需求浮层，修改内容与分类后写回草稿', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    sendRects([rect('a1')]);
    fireEvent.click(await screen.findByRole('button', { name: '规则 1' }));
    fireEvent.click(within(document.getElementById('oneprd-overlay-r1') as HTMLElement).getByRole('button', { name: '编辑' }));
    const note = await screen.findByLabelText('标注内容');
    expect((note as HTMLTextAreaElement).value).toBe('点击按钮加一');
    expect(screen.queryByRole('combobox', { name: '标注分类' })).toBeNull();
    const more = screen.getByRole('button', { name: '更多选项' });
    fireEvent.click(more);
    fireEvent.change(screen.getByRole('combobox', { name: '标注分类' }), { target: { value: 'question' } });
    fireEvent.click(more);
    fireEvent.click(more);
    expect(screen.getByDisplayValue('待确认')).toBeTruthy();
    fireEvent.change(note, { target: { value: '更新后的内容' } });
    fireEvent.keyDown(note, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByLabelText('标注内容')).toBeNull());
    openDoc();
    expect((screen.getByLabelText('文档 1') as HTMLTextAreaElement).value).toBe('更新后的内容');
  });

  it('浮层里支持 Markdown 预览', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    sendRects([rect('a1')]);
    fireEvent.click(await screen.findByRole('button', { name: '规则 1' }));
    fireEvent.click(within(document.getElementById('oneprd-overlay-r1') as HTMLElement).getByRole('button', { name: '编辑' }));
    fireEvent.change(await screen.findByLabelText('标注内容'), { target: { value: '**确认**' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByText('预览'));
    expect(screen.getByText('确认').tagName).toBe('STRONG');
    expect(screen.queryByText('该元素缺少 data-aiprd，请手绑选择器')).toBeNull();
  });

  it('支持重绑到已有标注的锚点', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('隐藏项');
    const row = screen.getByDisplayValue('隐藏项').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByText('重绑'));
    sendPicked('a1');
    openDoc();
    const again = screen.getByDisplayValue('隐藏项').closest('li') as HTMLElement;
    expect(within(again).getByText('a1')).toBeTruthy();
  });

  it('重绑到自身已绑定的元素不报错也不改草稿', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('隐藏项');
    const row = screen.getByDisplayValue('隐藏项').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByText('重绑'));
    sendPicked('a2');
    expect(screen.queryByText('这个元素已绑定其他规则，请先解除')).toBeNull();
    openDoc();
    const again = screen.getByDisplayValue('隐藏项').closest('li') as HTMLElement;
    expect(within(again).getByText('a2')).toBeTruthy();
  });

  it('没有变更时不能同步，改了才只同步本次变化', async () => {
    const prompts: string[] = [];
    const listener = (event: Event) => {
      prompts.push(((event as CustomEvent).detail as { prompt?: string }).prompt ?? '');
    };
    window.addEventListener(ONEPRD_EVENT.sync, listener);
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    expect((screen.getByRole('button', { name: '同步到对话' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('文档 1'), { target: { value: '点击后数字加一' } });
    fireEvent.click(screen.getByRole('button', { name: '同步到对话' }));
    expect(prompts.at(-1)).toContain('规则1');
    expect(prompts.at(-1)).not.toContain('规则2');
    window.removeEventListener(ONEPRD_EVENT.sync, listener);
  });

  it('删除规则会解除流程节点引用并提示数量', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    const first = screen.getByDisplayValue('加一').closest('li') as HTMLElement;
    fireEvent.click(within(first).getByText('删除'));
    expect(screen.getByText('已解除 1 个流程节点引用')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '编辑流程' }));
    fireEvent.load(screen.getByTitle('Draw.io'));
    fireEvent.click(screen.getByRole('button', { name: /开始/ }));
    expect(screen.queryByRole('button', { name: /加一/ })).toBeNull();
    expect(screen.getByDisplayValue('开始')).toBeTruthy();
  });

  it('草稿在手时忽略迟到建议，只提示有更新', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    const title = screen.getByLabelText('标题') as HTMLInputElement;
    fireEvent.change(title, { target: { value: '我的草稿' } });
    act(() => {
      window.dispatchEvent(
        new CustomEvent(ONEPRD_EVENT.proposal, {
          detail: { projectId: 'p1', path: 'index.html', oneprd: prd({ title: '模型建议' }) },
        }),
      );
    });
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('我的草稿');
    expect(screen.getByText('收到新的需求建议，先保存或丢弃当前草稿')).toBeTruthy();
  });

  it('409 时保留草稿并提示版本已被更新', async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions') && init?.method === 'POST') {
        return fail(409, 'base digest mismatch');
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '冲突前' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('版本已被其他人更新，请对比最新版本后再保存')).toBeTruthy();
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('冲突前');
  });

  it('409 后可丢弃草稿并载入服务器最新版', async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions') && init?.method === 'POST') return fail(409, 'base digest mismatch');
      if (url.endsWith('/versions/v1')) {
        return ok({ version: version('v1', 1), content: '', oneprd: prd({ title: '最新版' }) });
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '冲突前' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('版本已被其他人更新，请对比最新版本后再保存')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '丢弃我的修改并载入最新版' }));
    await waitFor(() =>
      expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('最新版'),
    );
  });

  it('丢弃载入时详情失败保留原稿与可重试', async () => {
    let detailFail = false;
    respond = (url, init) => {
      if (url.endsWith('/versions') && init?.method === 'POST') return fail(409, 'base digest mismatch');
      if (url.endsWith('/versions/v1')) {
        return detailFail
          ? fail(500, 'boom')
          : ok({ version: version('v1', 1), content: '', oneprd: prd({ title: '最新版' }) });
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '冲突前' } });
    detailFail = true;
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('版本已被其他人更新，请对比最新版本后再保存')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '丢弃我的修改并载入最新版' }));
    expect(await screen.findByText('读取需求失败')).toBeTruthy();
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('冲突前');
    detailFail = false;
    fireEvent.click(screen.getByRole('button', { name: '丢弃我的修改并载入最新版' }));
    await waitFor(() =>
      expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('最新版'),
    );
  });

  it('载入详情期间的新编辑不会被旧响应覆盖', async () => {
    let release: (() => void) | null = null;
    let phase = 0;
    respond = (url, init) => {
      if (url.endsWith('/versions/v1')) {
        phase += 1;
        if (phase === 1) return ok({ version: version('v1', 1), content: '', oneprd: prd() });
        return new Promise((resolve) => {
          release = () =>
            resolve(ok({ version: version('v1', 1), content: '', oneprd: prd({ title: '服务器新版' }) }));
        });
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    act(() => {
      window.dispatchEvent(
        new CustomEvent(ONEPRD_EVENT.refresh, {
          detail: { projectId: 'p1', path: 'index.html' },
        }),
      );
    });
    await waitFor(() => expect(release).not.toBeNull());
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '我的新编辑' } });
    await act(async () => {
      release?.();
    });
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('我的新编辑');
  });

  it('刷新时脏草稿提示并保留，不覆盖', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '脏草稿' } });
    const reads = calls.filter((call) => call.url.endsWith('/versions') && call.init?.method !== 'POST').length;
    act(() => {
      window.dispatchEvent(
        new CustomEvent(ONEPRD_EVENT.refresh, {
          detail: { projectId: 'p1', path: 'index.html' },
        }),
      );
    });
    expect(screen.getByText('已有新版本，但你有未保存的修改；先保存或丢弃后再刷新')).toBeTruthy();
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('脏草稿');
    expect(calls.filter((call) => call.url.endsWith('/versions') && call.init?.method !== 'POST').length).toBe(reads);
  });

  it('历史只读，恢复无需求版本后不串最新规则', async () => {
    let listCount = 0;
    respond = (url, init) => {
      if (url.endsWith('/versions/restore') || (url.includes('/versions/') && url.endsWith('/restore'))) {
        return ok({ file: { name: 'index.html' }, version: version('v1', 1) });
      }
      if (url.endsWith('/versions') && (!init || init.method !== 'POST')) {
        listCount += 1;
        // 恢复后基线指向无需求版本
        return ok({
          file: { name: 'index.html' },
          versions: [version('v1', 1)],
          prdBase: listCount === 1 ? prdBase : { versionId: null, digest: '' },
        });
      }
      if (url.includes('/versions/v1')) {
        return ok({ version: version('v1', 1), content: '<html></html>', oneprd: prd() });
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '版本历史' }));
    fireEvent.click(screen.getByRole('button', { name: 'v1' }));
    expect(await screen.findByText('只读')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '恢复此版本' }));
    expect(await screen.findByText('该文件还没有需求')).toBeTruthy();
    expect(screen.queryByDisplayValue('加一')).toBeNull();
  });

  it('切换文件后，旧文件的迟到响应不覆盖新文件', async () => {
    let release: (() => void) | null = null;
    respond = (url, init) => {
      if (url.includes('/files/a.html/versions') && !url.includes('/versions/v')) {
        return new Promise((resolve) => {
          release = () =>
            resolve(ok({ file: { name: 'a.html' }, versions: [version('v1', 1)], prdBase }));
        });
      }
      if (url.includes('/files/b.html/versions')) {
        return ok({ file: { name: 'b.html' }, versions: [], prdBase: { versionId: null, digest: '' } });
      }
      if (url.includes('/versions/v1')) {
        return ok({ version: version('v1', 1), content: '', oneprd: prd({ title: 'A 页需求' }) });
      }
      return defaultRespond(url, init);
    };
    const view = mount('a.html');
    openDoc();
    view.rerender(
      <I18nProvider initial="zh-CN">
        <Harness path="b.html" />
      </I18nProvider>,
    );
    await waitFor(() => expect(screen.getByText('该文件还没有需求')).toBeTruthy());
    await act(async () => {
      release?.();
    });
    expect(screen.getByText('该文件还没有需求')).toBeTruthy();
    expect(screen.queryByDisplayValue('A 页需求')).toBeNull();
  });

  it('关闭编辑器时清空对话侧的当前文件', async () => {
    const seen: string[] = [];
    const listener = (event: Event) => {
      seen.push(((event as CustomEvent).detail as { path: string }).path);
    };
    window.addEventListener(ONEPRD_EVENT.context, listener);
    const view = mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    view.unmount();
    window.removeEventListener(ONEPRD_EVENT.context, listener);
    expect(seen.at(-1)).toBe('');
  });

  it('老版本只有 HTML 时不是损坏，显示空状态', async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions')) {
        return ok({ file: { name: 'index.html' }, versions: [version('v1', 1)], prdBase });
      }
      if (url.endsWith('/versions/v1')) {
        return ok({ version: version('v1', 1), content: '<html></html>' });
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    expect(await screen.findByText('该文件还没有需求')).toBeTruthy();
    expect(screen.queryByText('需求数据损坏，暂不展示清单')).toBeNull();
  });

  it('需求数据读不出来时才报损坏', async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions')) {
        return ok({ file: { name: 'index.html' }, versions: [version('v1', 1)], prdBase });
      }
      if (url.endsWith('/versions/v1')) return fail(400, 'version oneprd data is corrupt');
      return defaultRespond(url, init);
    };
    mount();
    expect(await screen.findByText('需求数据损坏，暂不展示清单')).toBeTruthy();
  });

  it('历史里看旧版本时导出用的是该版本', async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions')) {
        return ok({
          file: { name: 'index.html' },
          versions: [version('v1', 1), version('v2', 2, { current: true })],
          prdBase: { versionId: 'v2', digest: 'digest-2' },
        });
      }
      if (url.endsWith('/versions/v2')) {
        return ok({ version: version('v2', 2), content: '', oneprd: prd({ title: '第二版' }) });
      }
      if (url.endsWith('/versions/v1')) {
        return ok({ version: version('v1', 1), content: '', oneprd: prd({ title: '第一版' }) });
      }
      if (url.endsWith('/export')) return ok({});
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '版本历史' }));
    fireEvent.click(screen.getByRole('button', { name: 'v1' }));
    await screen.findByText('第一版');
    fireEvent.click(screen.getByRole('button', { name: '导出当前版本 ZIP' }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/export'))).toBe(true));
    const exported = calls.find((call) => call.url.endsWith('/export'));
    expect(String(exported?.init?.body)).toContain('"versionId":"v1"');
  });

  it('Draw.io 往返保留样式、规则、分支条件和其它画布，AI 增改沿用手动位置', () => {
    const original = prd({ nodes: [
      { id: '0', label: '开始 <申请>', ruleIds: ['r1'], offset: { x: 20, y: 10 } },
      { id: '1', label: '结束', ruleIds: [] },
    ], edges: [{ from: '0', to: '1', label: '金额 < 500' }] });
    const xml = '<mxfile><diagram>' + buildDrawing(original) + '</diagram><diagram name="附图"/></mxfile>';
    const saved = readDrawing(original, xml);
    expect(saved.nodes[0]).toEqual({ id: '0', label: '开始 <申请>', ruleIds: ['r1'] });
    expect(saved.edges).toEqual(original.edges);
    const styled = readDrawing(saved, xml.replace('rounded=1', 'fillColor=red'));
    expect(prdDirty(styled, saved)).toBe(true);
    const updated = buildDrawing({ ...styled, nodes: [
      { ...styled.nodes[0]!, label: '提交' }, styled.nodes[1]!, { id: 'new', label: '复核', ruleIds: [] },
    ] });
    for (const value of ['提交', '复核', 'fillColor=red', 'x="44"', '附图']) expect(updated).toContain(value);
    expect(readDrawing(styled, updated).edges).toEqual(original.edges);
  });

  it('Draw.io 移动后自动保存，忽略其他窗口，切回保留图稿和关联', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('button', { name: '编辑流程' }));
    const frame = screen.getByTitle('Draw.io') as HTMLIFrameElement;
    const child = frame.contentWindow!;
    const send = vi.spyOn(child, 'postMessage');
    const emit = (event: string, xml?: string, origin = location.origin) => {
      fireEvent(window, new MessageEvent('message', { source: child, origin, data: JSON.stringify({ event, xml }) }));
    };
    emit('init', '', 'https://other.invalid');
    expect(send).not.toHaveBeenCalled();
    emit('init');
    const load = JSON.parse(send.mock.calls[0]![0] as string);
    expect(load).toMatchObject({ action: 'load', autosave: 1 });
    expect(load.xml).toContain('开始');
    emit('load');
    const xml = load.xml.replace('x="24"', 'x="119"');
    emit('autosave', xml);
    await waitFor(() => expect(calls.some(call => call.init?.method === 'POST')).toBe(true), { timeout: 2000 });
    const saved = JSON.parse(String(calls.find(call => call.init?.method === 'POST')?.init?.body)).oneprd;
    expect(saved.drawio).toContain('x="119"');
    expect(saved.nodes[0].ruleIds).toEqual(['r1']);
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '编辑章节' }));
    fireEvent.click(screen.getByRole('button', { name: '编辑流程' }));
    const reopened = (screen.getByTitle('Draw.io') as HTMLIFrameElement).contentWindow!;
    const reload = vi.spyOn(reopened, 'postMessage');
    fireEvent(window, new MessageEvent('message', { source: reopened, origin: location.origin, data: '{"event":"init"}' }));
    expect(JSON.parse(reload.mock.calls[0]![0] as string).xml).toContain('x="119"');
  });

  it('删除流程节点会连带清掉与它相连的连线', async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions')) {
        return ok({ file: { name: 'index.html' }, versions: [version('v1', 1)], prdBase });
      }
      if (url.endsWith('/versions/v1')) {
        return ok({
          version: version('v1', 1),
          content: '',
          oneprd: prd({
            nodes: [
              { id: 'n1', label: '开始', ruleIds: ['r1'] },
              { id: 'n2', label: '结束', ruleIds: [] },
            ],
            edges: [{ from: 'n1', to: 'n2', label: '下一步' }],
          }),
        });
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('button', { name: '编辑流程' }));
    fireEvent.load(screen.getByTitle('Draw.io'));
    fireEvent.click(screen.getByRole('button', { name: /开始/ }));
    expect(screen.getByDisplayValue('开始')).toBeTruthy();
    expect(screen.getByText('下一步')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '删除节点' }));
    expect(screen.queryByText('下一步')).toBeNull();
    expect(screen.queryByDisplayValue('开始')).toBeNull();
    expect(screen.queryByRole('button', { name: /开始/ })).toBeNull();
  });

  it('点角标打开需求清单并定位到对应规则', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    sendRects([rect('a1')]);
    const badge = await screen.findByRole('button', { name: '规则 1' });
    fireEvent.click(badge);
    expect(await screen.findByRole('complementary', { name: '需求清单' })).toBeTruthy();
    expect(screen.getAllByRole('button', { name: '定位原型' }).length).toBeGreaterThan(0);
    expect(screen.getByText('a1')).toBeTruthy();
  });

  it('iframe ready 后重发探测，未进入 AI 编辑时忽略元素修改消息', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const post = vi.spyOn(frame.contentWindow!, 'postMessage');
    post.mockClear();
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { type: 'oneprd:ready' }, source: frame.contentWindow }),
      );
    });
    expect(post).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'oneprd:probe' }),
      '*',
    );
    act(() => {
      window.dispatchEvent(
        new MessageEvent('message', { data: { type: 'oneprd:edit', anchor: 'a7', html: '<button>提交</button>' }, source: frame.contentWindow }),
      );
    });
    expect(screen.queryByLabelText('修改意见')).toBeNull();
  });

  it('保存后基线以自己的新版本为准，别人再保存不会被我覆盖', async () => {
    let posts = 0;
    respond = (url, init) => {
      if (url.endsWith('/versions') && init?.method === 'POST') {
        posts += 1;
        return ok({ version: version('v2', 2, { contentDigest: 'digest-2' }) });
      }
      if (url.endsWith('/versions')) {
        // 保存后重拉：别人的新版本已经是最新基线
        return ok({
          file: { name: 'index.html' },
          versions: [version('v1', 1), version('v9', 9)],
          prdBase: posts > 0 ? { versionId: 'v9', digest: 'digest-9' } : prdBase,
        });
      }
      if (url.endsWith('/versions/v1')) {
        return ok({ version: version('v1', 1), content: '', oneprd: prd() });
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '第一次改' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(posts).toBe(1));
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '第二次改' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(posts).toBe(2));
    const second = calls.filter((call) => call.init?.method === 'POST').at(-1);
    const body = JSON.parse(String(second?.init?.body)) as { prdBase: PrdBase };
    expect(body.prdBase).toEqual({ versionId: 'v2', digest: 'digest-2' });
  });

  it('切走工具再回来草稿还在，不重新拉取', async () => {
    const view = mount('index.html', true);
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '我的草稿' } });
    const reads = calls.filter((call) => call.url.endsWith('/versions') && call.init?.method !== 'POST').length;
    view.rerender(
      <I18nProvider initial="zh-CN">
        <Harness active={false} />
      </I18nProvider>,
    );
    expect(screen.queryByTestId('oneprd-panel')).toBeNull();
    view.rerender(
      <I18nProvider initial="zh-CN">
        <Harness active />
      </I18nProvider>,
    );
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('我的草稿');
    expect(calls.filter((call) => call.url.endsWith('/versions') && call.init?.method !== 'POST').length).toBe(reads);
  });

  it('关闭时立即保存最后一次修改', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '改了' } });
    fireEvent.click(screen.getByRole('button', { name: '关闭' }));
    expect(await screen.findByText('已保存 v2')).toBeTruthy();
    expect(screen.getByDisplayValue('改了')).toBeTruthy();
  });

  it('保存请求未返回时继续输入，下一次写入接上新版本', async () => {
    let finish!: (value: unknown) => void;
    const first = new Promise(resolve => { finish = resolve; });
    const posts: Array<{ prdBase: PrdBase; oneprd: ProjectPrd }> = [];
    respond = (url, init) => {
      if (init?.method !== 'POST') return defaultRespond(url, init);
      posts.push(JSON.parse(String(init.body)));
      return posts.length === 1 ? first : ok({ version: version('v3', 3) });
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    const title = screen.getByLabelText('标题');
    fireEvent.change(title, { target: { value: '第一稿' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    fireEvent.change(title, { target: { value: '最后一稿' } });
    expect(posts).toHaveLength(1);
    finish(ok({ version: version('v2', 2, { contentDigest: 'digest-2' }) }));
    await screen.findByText('已保存 v3');
    expect(posts).toHaveLength(2);
    expect(posts[1]).toMatchObject({ prdBase: { versionId: 'v2', digest: 'digest-2' }, oneprd: { title: '最后一稿' } });
  });

  it('服务短暂中断只在标注框提示一次，恢复后自动保存最后一稿', async () => {
    let attempts = 0;
    respond = (url, init) => {
      if (init?.method === 'POST' && ++attempts === 1) return fail(503, 'unavailable');
      return defaultRespond(url, init);
    };
    mount('首页.html');
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    sendRects([rect('a1')]);
    fireEvent.click(await screen.findByRole('button', { name: '规则 1' }));
    fireEvent.click(within(document.getElementById('oneprd-overlay-r1') as HTMLElement).getByRole('button', { name: '编辑' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('标注内容'), { target: { value: '222222' } });
    fireEvent.click(dialog.getByRole('button', { name: '关闭' }));
    expect((await dialog.findByRole('alert')).textContent).toContain('自动重试');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    await screen.findByText('已保存 v2', {}, { timeout: 3000 });
    expect(attempts).toBe(2);
    expect(dialog.getByDisplayValue('222222')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('关闭时保存失败会保留标注，重新关闭可重试', async () => {
    respond = (url, init) => init?.method === 'POST' ? fail(500, 'write failed') : defaultRespond(url, init);
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    sendRects([rect('a1')]);
    fireEvent.click(await screen.findByRole('button', { name: '规则 1' }));
    fireEvent.click(within(document.getElementById('oneprd-overlay-r1') as HTMLElement).getByRole('button', { name: '编辑' }));
    const dialog = within(await screen.findByRole('dialog'));
    fireEvent.change(dialog.getByLabelText('标注内容'), { target: { value: '重试后保留' } });
    fireEvent.click(dialog.getByRole('button', { name: '关闭' }));
    expect((await dialog.findByRole('alert')).textContent).toContain('保存失败');
    expect(dialog.getByDisplayValue('重试后保留')).toBeTruthy();
    respond = defaultRespond;
    fireEvent.click(dialog.getByRole('button', { name: '关闭' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.filter(call => call.init?.method === 'POST')).toHaveLength(2);
  });

  it('标注边写边保存，保存后继续编辑且保留草稿状态', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    sendRects([rect('a1')]);
    fireEvent.click(await screen.findByRole('button', { name: '规则 1' }));
    fireEvent.click(within(document.getElementById('oneprd-overlay-r1') as HTMLElement).getByRole('button', { name: '编辑' }));
    const note = await screen.findByLabelText('标注内容');
    fireEvent.change(note, { target: { value: '第一句' } });
    fireEvent.change(note, { target: { value: '最后一句' } });
    await screen.findByText('已保存 v2', {}, { timeout: 2500 });
    const posts = calls.filter(call => call.init?.method === 'POST');
    expect(posts).toHaveLength(1);
    expect(JSON.parse(String(posts[0]?.init?.body)).oneprd.rules[0]).toMatchObject({ detail: '最后一句', status: 'confirmed' });
    expect(screen.getByLabelText('标注内容')).toBe(note);
    expect(screen.queryByText('未保存')).toBeNull();
  });

  it('保存后再改动只同步新改动，不重发上次已存的内容', async () => {
    const prompts: string[] = [];
    const listener = (event: Event) => {
      prompts.push(((event as CustomEvent).detail as { prompt?: string }).prompt ?? '');
    };
    window.addEventListener(ONEPRD_EVENT.sync, listener);
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('文档 1'), { target: { value: '甲' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(calls.some((call) => call.init?.method === 'POST')).toBe(true));
    // 改另一条：同步应只含这条新改动，不含上次已存的「甲」。
    fireEvent.change(screen.getByLabelText('文档 2'), { target: { value: '乙' } });
    fireEvent.click(screen.getByRole('button', { name: '同步到对话' }));
    expect(prompts.at(-1)).toContain('规则2');
    expect(prompts.at(-1)).toContain('乙');
    expect(prompts.at(-1)).not.toContain('甲');
    window.removeEventListener(ONEPRD_EVENT.sync, listener);
  });

  it('切走视图会取消点选并收起需求清单', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    sendRects([rect('a1')]);
    fireEvent.click(await screen.findByRole('button', { name: '规则 1' }));
    expect(screen.getByRole('complementary', { name: '需求清单' })).toBeTruthy();
    // 切到流程图，清单应关闭。
    fireEvent.click(screen.getByRole('button', { name: '编辑流程' }));
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    expect(screen.queryByRole('complementary', { name: '需求清单' })).toBeNull();
    // 重绑态下切走再切回，点选态要清掉。
    fireEvent.click(await screen.findByRole('button', { name: '规则 1' }));
    fireEvent.click(within(document.getElementById('oneprd-overlay-r1') as HTMLElement).getByRole('button', { name: '重绑' }));
    expect(screen.getByRole('button', { name: '取消点选' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '编辑章节' }));
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    expect(screen.queryByRole('button', { name: '取消点选' })).toBeNull();
  });

  it('规则卡能跳到流程图并选中对应节点', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    const row = screen.getByDisplayValue('加一').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByText('流程'));
    fireEvent.load(screen.getByTitle('Draw.io'));
    expect(screen.getByRole('button', { name: '编辑流程' }).getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByDisplayValue('开始')).toBeTruthy();
  });

  it('保存后仍能同步本次变更的规则，只填输入框不发送', async () => {
    const prompts: string[] = [];
    const listener = (event: Event) => {
      prompts.push(((event as CustomEvent).detail as { prompt?: string }).prompt ?? '');
    };
    window.addEventListener(ONEPRD_EVENT.sync, listener);
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('文档 1'), { target: { value: '点击后数字加一' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(calls.some((call) => call.init?.method === 'POST')).toBe(true));
    const postsAfterSave = calls.filter((call) => call.init?.method === 'POST').length;
    fireEvent.click(screen.getByRole('button', { name: '同步到对话' }));
    expect(prompts.at(-1)).toContain('规则1');
    expect(prompts.at(-1)).toContain('点击后数字加一');
    expect(prompts.at(-1)).not.toContain('规则2');
    // 同步只填输入框，不会再触发保存。
    expect(calls.filter((call) => call.init?.method === 'POST').length).toBe(postsAfterSave);
    window.removeEventListener(ONEPRD_EVENT.sync, listener);
  });

  it('草稿没保存时不允许恢复旧版本', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '未保存' } });
    fireEvent.click(screen.getByRole('tab', { name: '版本历史' }));
    fireEvent.click(screen.getByRole('button', { name: 'v1' }));
    fireEvent.click(await screen.findByRole('button', { name: '恢复此版本' }));
    expect(screen.getByText('有未保存的修改，先保存或丢弃再恢复')).toBeTruthy();
    expect(calls.some((call) => call.url.endsWith('/restore'))).toBe(false);
  });

  it('确认规则的改写建议可以整条采用或忽略', async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions')) {
        return ok({ file: { name: 'index.html' }, versions: [version('v1', 1)], prdBase });
      }
      if (url.endsWith('/versions/v1')) {
        return ok({
          version: version('v1', 1),
          content: '',
          oneprd: prd({
            suggestions: [
              { id: 'r1', number: 1, title: '加一(建议)', detail: '改成加二', acceptance: '', status: 'draft', anchor: 'a1' },
            ],
          }),
        });
      }
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    expect(screen.getByText('#1 加一(建议)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '采用' }));
    expect(screen.getByDisplayValue('加一(建议)')).toBeTruthy();
    expect(screen.queryByText('#1 加一(建议)')).toBeNull();
  });

  it('顶栏文字标签直接打开对应视图，计数打开文件就能看到', async () => {
    mountTabs();
    // 抽屉没打开时计数已经可读，不用先找图标点开。
    expect(await screen.findByRole('tab', { name: /预览\s*4/ })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'PRD 文档' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '流程图' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '版本历史' }));
    expect(screen.getByRole('tab', { name: '版本历史' }).getAttribute('aria-selected')).toBe('true');
    // 再点同一个标签收起抽屉，回到原生预览。
    fireEvent.click(screen.getByRole('tab', { name: '版本历史' }));
    await waitFor(() => expect(screen.queryByTestId('oneprd-panel')).toBeNull());
  });

  it('计数跟着草稿变化', async () => {
    mountTabs();
    await screen.findByRole('tab', { name: /预览\s*4/ });
    fireEvent.click(screen.getByRole('tab', { name: /预览/ }));
    fireEvent.click(screen.getByRole('button', { name: '编辑章节' }));
    await screen.findByDisplayValue('隐藏项');
    const row = screen.getByDisplayValue('隐藏项').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByText('删除'));
    await waitFor(() => expect(screen.getByRole('tab', { name: /预览\s*3/ })).toBeTruthy());
  });
});

describe('流程图与标注增强', () => {
  const branchPrd = () =>
    prd({
      nodes: [
        { id: 'n1', label: '开始', ruleIds: ['r1'] },
        { id: 'n2', label: '审核', ruleIds: [] },
        { id: 'n3', label: '结束', ruleIds: [] },
        { id: 'n4', label: '孤立步骤', ruleIds: ['r4'] },
      ],
      edges: [
        { from: 'n1', to: 'n2', label: '超过 5000' },
        { from: 'n2', to: 'n3', label: '通过' },
        { from: 'n3', to: 'n2', label: '驳回' },
      ],
    });

  const mountBranch = async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions') && (!init || init.method !== 'POST')) {
        return ok({ file: { name: 'index.html' }, versions: [version('v1', 1)], prdBase });
      }
      if (url.includes('/versions/v1')) return ok({ version: version('v1', 1), content: '', oneprd: branchPrd() });
      return defaultRespond(url, init);
    };
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('button', { name: '编辑流程' }));
    fireEvent.load(screen.getByTitle('Draw.io'));
  };

  it('选中分支插入一步，保留原条件，撤销、重做整次操作', async () => {
    await mountBranch();
    fireEvent.click(screen.getByText('超过 5000'));
    fireEvent.click(screen.getByRole('button', { name: '插入步骤' }));
    expect(document.querySelector('[data-edge="n1-n5"]')).toBeTruthy();
    expect(document.querySelector('[data-edge="n5-n2"]')).toBeTruthy();
    expect(screen.getByText('超过 5000')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '撤销' }));
    expect(document.querySelector('[data-edge="n1-n2"]')).toBeTruthy();
    expect(document.querySelector('[data-node="n5"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重做' }));
    expect(document.querySelector('[data-edge="n5-n2"]')).toBeTruthy();
  });

  it('节点可直接追加下一步，拖动后切换页签保留位置', async () => {
    await mountBranch();
    fireEvent.click(screen.getByRole('button', { name: '添加下一步' }));
    expect(document.querySelector('[data-edge="n1-n5"]')).toBeTruthy();
    const node = document.querySelector<HTMLElement>('[data-node="n5"]')!;
    const left = parseFloat(node.style.left);
    fireEvent.pointerDown(node, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(window, { clientX: 110, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 110, clientY: 10 });
    fireEvent.click(screen.getByRole('button', { name: '编辑章节' }));
    fireEvent.click(screen.getByRole('button', { name: '编辑流程' }));
    fireEvent.load(screen.getByTitle('Draw.io'));
    expect(parseFloat(document.querySelector<HTMLElement>('[data-node="n5"]')!.style.left)).toBeGreaterThan(left + 50);
  });

  it('画出有向分支、循环和孤立节点，并在线上显示分支条件', async () => {
    await mountBranch();
    // 分支条件在连线上（SVG text），不是输入框里的值。
    expect(screen.getByText('超过 5000')).toBeTruthy();
    expect(screen.getByText('通过')).toBeTruthy();
    expect(screen.getByText('驳回')).toBeTruthy();
    // 环上的节点和孤立节点都要出现，不能漏画。
    expect(screen.getByRole('button', { name: /审核/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /孤立步骤/ })).toBeTruthy();
  });

  it('点流程节点能看到关联规则，点规则回到 PRD 聚焦', async () => {
    await mountBranch();
    fireEvent.click(screen.getByRole('button', { name: /开始/ }));
    fireEvent.click(screen.getByRole('button', { name: /加一/ }));
    expect(screen.getByRole('button', { name: '编辑章节' }).getAttribute('aria-pressed')).toBe('true');
    expect(await screen.findByDisplayValue('加一')).toBeTruthy();
  });

  it('关联规则没有锚点时只展示，不猜定位目标', async () => {
    await mountBranch();
    // r4 是文档规则，没有锚点，只展示文字、不给定位按钮。
    fireEvent.click(screen.getByRole('button', { name: /孤立步骤/ }));
    expect(screen.getByText('#4 文档规则').closest('button')).toBeNull();
    // r1 有锚点，可以点。
    fireEvent.click(screen.getByRole('button', { name: /开始/ }));
    expect(screen.getByText('#1 加一').closest('button')).not.toBeNull();
  });

  it('规则状态在清单里可以直接修改', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    const row = screen.getByDisplayValue('加一').closest('li') as HTMLElement;
    const status = within(row).getByLabelText('状态 1') as HTMLSelectElement;
    expect(status.value).toBe('confirmed');
    fireEvent.change(status, { target: { value: 'question' } });
    expect((within(row).getByLabelText('状态 1') as HTMLSelectElement).value).toBe('question');
  });

  it('把未保存状态上抛：改动为脏、保存后回落、卸载时清掉', async () => {
    const dirty = vi.fn();
    const view = mount('index.html', true, dirty);
    openDoc();
    await screen.findByDisplayValue('加一');
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '改了' } });
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(false));
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '又改' } });
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
    view.unmount();
    expect(dirty).toHaveBeenLastCalledWith(false);
  });

  it('父层换了回调身份也不误发未保存状态', async () => {
    const dirty = vi.fn();
    const view = mount('index.html', true, dirty);
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '改了' } });
    await waitFor(() => expect(dirty).toHaveBeenLastCalledWith(true));
    dirty.mockClear();
    view.rerender(
      <I18nProvider initial="zh-CN">
        <Harness path="index.html" active onDirtyChange={vi.fn()} />
      </I18nProvider>,
    );
    // 回调用 ref 保持稳定：换身份不会触发清理、不会误发 false。
    expect(dirty).not.toHaveBeenCalled();
  });
});


describe('PRD 文档章节与工具条', () => {
  it('章节补生成只回填，未保存时禁用，规则标题修改可查关联节点', async () => {
    const listener = vi.fn();
    window.addEventListener(ONEPRD_EVENT.sync, listener);
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    const button = screen.getByRole('button', { name: '补生成 · 数据埋点' }) as HTMLButtonElement;
    fireEvent.click(button);
    expect(listener.mock.calls[0]?.[0].detail).toMatchObject({ section: 'events', path: 'index.html', base: prdBase });
    expect(listener.mock.calls[0]?.[0].detail.prompt).toContain('点击按钮加一');
    window.removeEventListener(ONEPRD_EVENT.sync, listener);
    fireEvent.change(screen.getByDisplayValue('加一'), { target: { value: '加二' } });
    expect(button.disabled).toBe(true);
    expect(screen.getByText(/变更影响/).parentElement?.textContent).toContain('→ 开始');
  });

  it('文档目录可定位章节，新增三章可编辑并随保存提交', async () => {
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    const nav = screen.getByRole('navigation', { name: '文档目录' });
    expect(within(nav).getByRole('button', { name: 'AI 理想态' })).toBeTruthy();
    expect(within(nav).getByRole('button', { name: '测试集' })).toBeTruthy();
    expect(within(nav).getByRole('button', { name: '风险' })).toBeTruthy();
    expect((screen.getByLabelText('AI 理想态') as HTMLTextAreaElement).value).toBe('点一次就立刻看到结果');
    const scroll = vi.fn();
    Object.defineProperty(Element.prototype, 'scrollIntoView', { value: scroll, configurable: true });
    fireEvent.click(within(nav).getByRole('button', { name: '测试集' }));
    expect(scroll).toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('风险'), { target: { value: '新增风险' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => {
      const post = calls.find((call) => call.url.endsWith('/versions') && call.init?.method === 'POST');
      expect(post).toBeTruthy();
      const body = JSON.parse(String(post!.init!.body)) as { oneprd: ProjectPrd };
      expect(body.oneprd.risks).toBe('新增风险');
    });
  });

  it('单页文档收起空章节，点击目录后可以直接写作', async () => {
    respond = (url, init) => url.includes('/versions/v1')
      ? ok({ version: version('v1', 1), oneprd: prd({ risks: '' }) }) : defaultRespond(url, init);
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    expect(screen.queryByRole('textbox', { name: '风险' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '风险' }));
    const input = screen.getByRole('textbox', { name: '风险' });
    expect(document.activeElement).toBe(input);
    fireEvent.change(input, { target: { value: '重复提交' } });
    fireEvent.blur(input);
    expect(screen.getByDisplayValue('重复提交')).toBeTruthy();
  });

  it('文档工具条的预览按钮在新标签打开项目预览页', async () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByTestId('oneprd-doc-preview'));
    expect(open).toHaveBeenCalledWith(
      expect.stringContaining('?projectId=p1'),
      '_blank',
      'noopener,noreferrer',
    );
    expect(String(open.mock.calls[0]?.[0])).toContain('page=index.html');
    open.mockRestore();
  });

  it('复制 Markdown 带上三章，分享打开 AxureShare 分享弹窗', async () => {
    const writeText = vi.fn(async (_text: string) => {});
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByTestId('oneprd-doc-copy-md'));
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const md = String(writeText.mock.calls[0]?.[0]);
    expect(md).toContain('# 计数器 PRD');
    expect(md).toContain('## AI 理想态');
    expect(md).toContain('点一次就立刻看到结果');
    expect(await screen.findByText('已复制 Markdown')).toBeTruthy();
    // 分享不再跳版本历史：先确认 AxureShare 登录状态，未登录就给出登录入口。
    respond = (url, init) => url.includes('/oneprd/share/config')
      ? ok({ loggedIn: false, baseUrl: 'https://axure.example', username: null })
      : defaultRespond(url, init);
    fireEvent.click(screen.getByTestId('oneprd-doc-share'));
    const dialog = await screen.findByRole('dialog', { name: '分享' });
    expect(await within(dialog).findByRole('button', { name: '登录 AxureShare' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: '版本历史' }).getAttribute('aria-selected')).toBe('false');
  });

  it('导出 Word 生成 .doc 下载', async () => {
    const createObjectURL = vi.fn(() => 'blob:prd');
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: vi.fn(), configurable: true });
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    mount();
    openDoc();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByTestId('oneprd-doc-export-word'));
    expect(createObjectURL).toHaveBeenCalled();
    expect(click).toHaveBeenCalled();
    click.mockRestore();
  });
});
