// @vitest-environment jsdom
import { useCallback, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PrdBase, ProjectPrd } from '@open-design/contracts/studio';
import { I18nProvider } from '../src/i18n';
import { ONEPRD_EVENT } from '../src/oneprd/composer';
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
}: {
  path?: string;
  projectId?: string;
  active?: boolean;
}) {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const setHostRef = useCallback((element: HTMLDivElement | null) => setHost(element), []);
  return (
    <div>
      <div ref={setHostRef} data-testid="oneprd-stack">
        <iframe title="preview" data-od-render-mode="srcdoc" data-od-active="true" />
      </div>
      <OneprdEditor
        projectId={projectId}
        path={path}
        host={host}
        reloadKey={0}
        active={active}
        onClose={() => {}}
      />
    </div>
  );
}

function TabsHarness() {
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const setHostRef = useCallback((element: HTMLDivElement | null) => setHost(element), []);
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<OneprdTab>('rules');
  const [count, setCount] = useState(0);
  return (
    <div>
      <div ref={setHostRef} data-testid="oneprd-stack">
        <iframe title="preview" data-od-render-mode="srcdoc" data-od-active="true" />
      </div>
      <OneprdTabs
        mode="preview"
        active={open}
        view={view}
        count={count}
        sourceLabel="源码"
        onMode={() => {}}
        onView={(next) => {
          if (open && view === next) {
            setOpen(false);
            return;
          }
          setView(next);
          setOpen(true);
        }}
      />
      <OneprdEditor
        projectId="p1"
        path="index.html"
        host={host}
        reloadKey={0}
        active={open}
        view={view}
        onView={setView}
        onCount={setCount}
        onClose={() => setOpen(false)}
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

function mount(path = 'index.html', active = true) {
  return render(
    <I18nProvider initial="zh-CN">
      <Harness path={path} active={active} />
    </I18nProvider>,
  );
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
  it('把隐藏、缺失、重复和文档规则分开，隐藏元素明确标注当前不可见', async () => {
    mount();
    await screen.findByDisplayValue('加一');
    sendRects([
      rect('a1'),
      rect('a2', { visible: false }),
      rect('a3', { count: 2 }),
    ]);
    expect(screen.getByText('当前不可见')).toBeTruthy();
    expect(screen.getByText('多个元素匹配，需要重绑')).toBeTruthy();
    expect(screen.getByText('未找到元素，需要重绑')).toBeTruthy();
    expect(screen.getByText('文档规则，无角标')).toBeTruthy();
  });

  it('重绑把点选到的锚点写回草稿，不派发保存', async () => {
    mount();
    await screen.findByDisplayValue('重复项');
    sendRects([rect('a1'), rect('a3', { count: 2 })]);
    const duplicateRow = screen.getByDisplayValue('重复项').closest('li') as HTMLElement;
    fireEvent.click(within(duplicateRow).getByText('重绑'));
    sendPicked('a5');
    expect(within(duplicateRow).getByText('a5')).toBeTruthy();
    expect(calls.some((call) => call.init?.method === 'POST')).toBe(false);
  });

  it('删除规则会解除流程节点引用并提示数量', async () => {
    mount();
    await screen.findByDisplayValue('加一');
    const first = screen.getByDisplayValue('加一').closest('li') as HTMLElement;
    fireEvent.click(within(first).getByText('删除'));
    expect(screen.getByText('已解除 1 个流程节点引用')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '流程' }));
    fireEvent.click(screen.getByRole('button', { name: /开始/ }));
    expect(screen.queryByRole('button', { name: /加一/ })).toBeNull();
    expect(screen.getByDisplayValue('开始')).toBeTruthy();
  });

  it('草稿在手时忽略迟到建议，只提示有更新', async () => {
    mount();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '文档' }));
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
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '文档' }));
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '冲突前' } });
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    expect(await screen.findByText('版本已被其他人更新，请对比最新版本后再保存')).toBeTruthy();
    expect((screen.getByLabelText('标题') as HTMLInputElement).value).toBe('冲突前');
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
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '历史' }));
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
    await screen.findByDisplayValue('加一');
    view.unmount();
    window.removeEventListener(ONEPRD_EVENT.context, listener);
    expect(seen.at(-1)).toBe('');
  });

  it('老版本只有 HTML 时不是损坏，能首次点选标注并带原基线保存', async () => {
    respond = (url, init) => {
      if (url.endsWith('/versions') && init?.method === 'POST') {
        return ok({ version: version('v2', 2, { contentDigest: 'digest-2' }) });
      }
      if (url.endsWith('/versions')) {
        return ok({ file: { name: 'index.html' }, versions: [version('v1', 1)], prdBase });
      }
      if (url.endsWith('/versions/v1')) {
        return ok({ version: version('v1', 1), content: '<html></html>' });
      }
      return defaultRespond(url, init);
    };
    mount();
    expect(await screen.findByText('该文件还没有需求')).toBeTruthy();
    expect(screen.queryByText('需求数据损坏，暂不展示清单')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '点选元素' }));
    sendPicked('a7');
    expect(await screen.findByText('a7')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(calls.some((call) => call.init?.method === 'POST')).toBe(true));
    const post = calls.find((call) => call.init?.method === 'POST');
    const body = JSON.parse(String(post?.init?.body)) as {
      prdBase: PrdBase;
      oneprd: ProjectPrd;
    };
    expect(body.prdBase).toEqual(prdBase);
    expect(body.oneprd.rules.map((rule) => rule.anchor)).toEqual(['a7']);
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
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '历史' }));
    fireEvent.click(screen.getByRole('button', { name: 'v1' }));
    await screen.findByText('第一版');
    fireEvent.click(screen.getByRole('button', { name: '导出当前版本 ZIP' }));
    await waitFor(() => expect(calls.some((call) => call.url.endsWith('/export'))).toBe(true));
    const exported = calls.find((call) => call.url.endsWith('/export'));
    expect(String(exported?.init?.body)).toContain('"versionId":"v1"');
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
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '流程' }));
    fireEvent.click(screen.getByRole('button', { name: /开始/ }));
    expect(screen.getByDisplayValue('开始')).toBeTruthy();
    expect(screen.getByText('下一步')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '删除节点' }));
    expect(screen.queryByText('下一步')).toBeNull();
    expect(screen.queryByDisplayValue('开始')).toBeNull();
    expect(screen.queryByRole('button', { name: /开始/ })).toBeNull();
  });

  it('点角标直接定位到对应规则行', async () => {
    mount();
    await screen.findByDisplayValue('加一');
    sendRects([rect('a1')]);
    const badge = await screen.findByRole('button', { name: '1' });
    fireEvent.click(badge);
    await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText('标题 1')));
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
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '文档' }));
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
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '文档' }));
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '我的草稿' } });
    const reads = calls.filter((call) => call.url.endsWith('/versions')).length;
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
    expect(calls.filter((call) => call.url.endsWith('/versions')).length).toBe(reads);
  });

  it('草稿没保存时不允许恢复旧版本', async () => {
    mount();
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '文档' }));
    fireEvent.change(screen.getByLabelText('标题'), { target: { value: '未保存' } });
    fireEvent.click(screen.getByRole('tab', { name: '历史' }));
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
    await screen.findByDisplayValue('加一');
    expect(screen.getByText('#1 加一(建议)')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '采用' }));
    expect(screen.getByDisplayValue('加一(建议)')).toBeTruthy();
    expect(screen.queryByText('#1 加一(建议)')).toBeNull();
  });

  it('顶栏文字标签直接打开对应视图，计数打开文件就能看到', async () => {
    mountTabs();
    // 抽屉没打开时计数已经可读，不用先找图标点开。
    expect(await screen.findByRole('tab', { name: /需求标注\s*4/ })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'PRD 文档' })).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /流程图/ }));
    expect(await screen.findByTestId('oneprd-panel')).toBeTruthy();
    expect(screen.getByRole('tab', { name: '流程' }).getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getByRole('tab', { name: '版本历史' }));
    expect(screen.getByRole('tab', { name: '历史' }).getAttribute('aria-selected')).toBe('true');
    // 再点同一个标签收起抽屉，回到原生预览。
    fireEvent.click(screen.getByRole('tab', { name: '版本历史' }));
    await waitFor(() => expect(screen.queryByTestId('oneprd-panel')).toBeNull());
  });

  it('计数跟着草稿变化', async () => {
    mountTabs();
    await screen.findByRole('tab', { name: /需求标注\s*4/ });
    fireEvent.click(screen.getByRole('tab', { name: /需求标注/ }));
    await screen.findByDisplayValue('隐藏项');
    const row = screen.getByDisplayValue('隐藏项').closest('li') as HTMLElement;
    fireEvent.click(within(row).getByText('删除'));
    await waitFor(() => expect(screen.getByRole('tab', { name: /需求标注\s*3/ })).toBeTruthy());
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
    await screen.findByDisplayValue('加一');
    fireEvent.click(screen.getByRole('tab', { name: '流程' }));
  };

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

  it('点流程节点能看到关联规则，点规则定位到原型元素', async () => {
    await mountBranch();
    const frame = document.querySelector('iframe') as HTMLIFrameElement;
    const spy = vi.spyOn(frame.contentWindow as Window, 'postMessage');
    fireEvent.click(screen.getByRole('button', { name: /开始/ }));
    fireEvent.click(screen.getByRole('button', { name: /加一/ }));
    expect(
      spy.mock.calls.some(
        ([message]) =>
          (message as { type?: string; anchor?: string })?.type === 'oneprd:focus' &&
          (message as { anchor?: string }).anchor === 'a1',
      ),
    ).toBe(true);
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
    await screen.findByDisplayValue('加一');
    const row = screen.getByDisplayValue('加一').closest('li') as HTMLElement;
    const status = within(row).getByLabelText('状态 1') as HTMLSelectElement;
    expect(status.value).toBe('confirmed');
    fireEvent.change(status, { target: { value: 'question' } });
    expect((within(row).getByLabelText('状态 1') as HTMLSelectElement).value).toBe('question');
  });
});
