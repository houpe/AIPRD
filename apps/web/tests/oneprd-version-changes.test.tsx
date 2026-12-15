// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectFileVersion } from '@open-design/contracts';
import type { ProjectPrd, StudioRule } from '@open-design/contracts/studio';
import { I18nProvider } from '../src/i18n';
import { VersionChanges } from '../src/oneprd/VersionChanges';

type Call = { init?: RequestInit };
type Locale = 'zh-CN' | 'en';

const version = (id: string, over: Partial<ProjectFileVersion> = {}): ProjectFileVersion => ({
  id,
  fileName: 'pages/index.html',
  version: 2,
  label: 'v2',
  createdAt: 1_766_000_000_000,
  source: 'ai',
  prompt: null,
  size: 120,
  mime: 'text/html',
  kind: 'html',
  current: false,
  contentDigest: 'digest-old',
  ...over,
});

const rule = (id: string, over: Partial<StudioRule> = {}): StudioRule => ({
  id,
  number: Number(id.replace(/\D/g, '')) || 1,
  title: `规则 ${id}`,
  detail: `描述 ${id}`,
  acceptance: `验收 ${id}`,
  status: 'draft',
  anchor: `a-${id}`,
  ...over,
});

const prd = (over: Partial<ProjectPrd> = {}): ProjectPrd => ({
  title: '计数器',
  background: '让用户点一下就加一',
  goal: '验证需求清单',
  ideal: '',
  testCases: '',
  risks: '',
  rules: [rule('r1'), rule('r2')],
  nodes: [
    { id: 'n1', label: '开始', ruleIds: ['r1'] },
    { id: 'n2', label: '审核', ruleIds: ['r2'] },
  ],
  edges: [{ from: 'n1', to: 'n2', label: '通过' }],
  pending: false,
  ...over,
});

let calls: Call[] = [];
let respond: (init?: RequestInit) => Response | Promise<Response>;

const ok = (body: unknown, status = 200) =>
  ({ ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) }) as Response;

function mount(options: {
  selected?: ProjectFileVersion;
  previous?: ProjectPrd | null;
  current?: ProjectFileVersion | null;
  saved?: ProjectPrd | null;
  locale?: Locale;
  onCopied?: (name: string) => void;
  path?: string;
} = {}) {
  const {
    selected = version('v2'),
    previous = prd(),
    current = version('v1', { version: 1, contentDigest: 'digest-old' }),
    saved = prd(),
    locale = 'zh-CN',
    onCopied = () => {},
    path = 'pages/index.html',
  } = options;
  const view = render(
    <I18nProvider initial={locale}>
      <VersionChanges
        selected={selected}
        previous={previous}
        current={current}
        saved={saved}
        path={path}
        send={async (init) => {
          calls.push({ init });
          return respond(init);
        }}
        onCopied={onCopied}
      />
    </I18nProvider>,
  );
  const rerender = (next: { selected: ProjectFileVersion; previous?: ProjectPrd | null }) =>
    view.rerender(
      <I18nProvider initial={locale}>
        <VersionChanges
          selected={next.selected}
          previous={next.previous ?? previous}
          current={current}
          saved={saved}
          path={path}
          send={async (init) => {
            calls.push({ init });
            return respond(init);
          }}
          onCopied={onCopied}
        />
      </I18nProvider>,
    );
  return rerender;
}

const section = (testId: string) => screen.getByTestId(testId);

beforeEach(() => {
  calls = [];
  respond = () => ok({});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('oneprd version changes', () => {
  it('HTML 摘要相同或变动，跟随宿主语言', () => {
    mount({ locale: 'zh-CN' });
    expect(section('version-html').textContent).toContain('未变化');
    cleanup();
    mount({ locale: 'zh-CN', selected: version('v2', { contentDigest: 'digest-new' }) });
    expect(section('version-html').textContent).toContain('已变化');
    cleanup();
    mount({ locale: 'en' });
    expect(section('version-html').textContent).toContain('unchanged');
  });

  it('按规则 id 展示增删，改动带前后值（验收、确认状态、锚点）', () => {
    mount({
      previous: prd({ rules: [rule('r1'), rule('r2')] }),
      saved: prd({
        rules: [
          rule('r1', { acceptance: '验收 r1 新', status: 'confirmed', anchor: 'a-new' }),
          rule('r3', { title: '新增规则' }),
        ],
      }),
    });
    const rules = section('version-rules');
    expect(rules.textContent).toContain('新增');
    expect(rules.textContent).toContain('新增规则');
    expect(rules.textContent).toContain('删除');
    expect(rules.textContent).toContain('规则 r2');
    expect(rules.textContent).toContain('验收 r1 → 验收 r1 新');
    expect(rules.textContent).toContain('草稿 → 已确认');
    expect(rules.textContent).toContain('a-r1 → a-new');
  });

  it('文档字段变化显示前后值', () => {
    mount({ previous: prd({ title: '计数器' }), saved: prd({ title: '计数器 v2' }) });
    expect(section('version-doc').textContent).toContain('计数器 → 计数器 v2');
    expect(section('version-doc').textContent).not.toContain('背景');
  });

  it('流程差异展示节点和连线的增删', () => {
    mount({
      previous: prd({
        nodes: [
          { id: 'n1', label: '开始', ruleIds: [] },
          { id: 'n2', label: '审核', ruleIds: [] },
        ],
        edges: [{ from: 'n1', to: 'n2', label: '通过' }],
      }),
      saved: prd({ nodes: [{ id: 'n1', label: '开始', ruleIds: [] }, { id: 'n3', label: '结束', ruleIds: [] }], edges: [] }),
    });
    const flow = section('version-flow').textContent ?? '';
    expect(flow).toContain('结束');
    expect(flow).toContain('审核');
    expect(flow).toContain('开始 → 审核');
  });

  it('所选版本没有需求时给出提示，不硬算差异', () => {
    mount({ previous: null });
    expect(screen.getByText('该版本没有可比对的需求')).toBeTruthy();
  });

  it('复制到同目录新文件：带目录的相对路径、POST 与成功回调', async () => {
    const copied: string[] = [];
    respond = () => ok({ file: { name: 'pages/index-copy.html' } });
    mount({ onCopied: (name) => copied.push(name) });
    const copy = section('version-copy');
    const input = within(copy).getByLabelText('新文件名') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'index-copy.html' } });
    fireEvent.click(within(copy).getByRole('button', { name: '复制此版本' }));
    await waitFor(() => expect(copied).toEqual(['pages/index-copy.html']));
    expect(calls[0]?.init?.method).toBe('POST');
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({ name: 'pages/index-copy.html' });
    expect(section('version-copy-message').textContent).toContain('已复制到 pages/index-copy.html');
    const submit = within(copy).getByRole('button', { name: '复制此版本' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'another.html' } });
    expect(submit.disabled).toBe(false);
  });

  it('同名冲突 409 可见，不回调成功', async () => {
    const copied: string[] = [];
    respond = () => ok({ error: { message: 'exists' } }, 409);
    mount({ onCopied: (name) => copied.push(name) });
    fireEvent.click(within(section('version-copy')).getByRole('button', { name: '复制此版本' }));
    await waitFor(() => expect(section('version-copy-message').textContent).toContain('同名文件已存在'));
    expect(copied).toEqual([]);
  });

  it('复制失败时错误可见', async () => {
    respond = () => ok({ error: { message: 'disk full' } }, 500);
    mount();
    fireEvent.click(within(section('version-copy')).getByRole('button', { name: '复制此版本' }));
    await waitFor(() => expect(section('version-copy-message').textContent).toContain('复制失败'));
    expect(section('version-copy-message').textContent).toContain('disk full');
  });

  it('切换所选版本时清掉旧文件名和旧结果', async () => {
    respond = () => ok({ file: { name: 'pages/index-copy.html' } });
    const rerender = mount();
    const input = within(section('version-copy')).getByLabelText('新文件名') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'index-copy.html' } });
    fireEvent.click(within(section('version-copy')).getByRole('button', { name: '复制此版本' }));
    await waitFor(() => expect(section('version-copy-message')).toBeTruthy());
    rerender({ selected: version('v5', { version: 5 }) });
    expect((within(section('version-copy')).getByLabelText('新文件名') as HTMLInputElement).value).toBe('index-v5.html');
    expect(screen.queryByTestId('version-copy-message')).toBeNull();
  });
});
