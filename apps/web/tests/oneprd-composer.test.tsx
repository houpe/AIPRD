// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';

import type { PrdBase, PrdRun, ProjectPrd } from '@open-design/contracts/studio';
import { I18nProvider } from '../src/i18n';
import { DesignSystemPicker } from '../src/components/DesignSystemPicker';
import { streamViaDaemon } from '../src/providers/daemon';
import {
  ONEPRD_EVENT,
  OneprdToggle,
  buildPrdRun,
  chapterReply,
  dispatchOneprd,
  resetOneprdStore,
  useOneprdComposer,
  type OneprdDetail,
} from '../src/oneprd/composer';

afterEach(() => {
  cleanup();
  resetOneprdStore();
  vi.unstubAllGlobals();
});

const BASE_A: PrdBase = { versionId: 'v1', digest: 'digest-a' };
const BASE_B: PrdBase = { versionId: 'v2', digest: 'digest-b' };

it('项目单章建议只接收匹配请求的成功回复，不触发整页生成', () => {
  const prompt = '仅完善本期范围 [1234]';
  const user = { id: 'user', role: 'user' as const, content: prompt, createdAt: 1 };
  const assistant = { id: 'ai', role: 'assistant' as const, content: '补充内容', createdAt: 2 };
  const { result, rerender } = renderHook(({ content, success }) => useOneprdComposer({
    projectId: 'demo', messages: [{ ...user, content }, { ...assistant, runStatus: success ? 'succeeded' : 'failed' }],
  }), { initialProps: { content: '其他请求', success: true } });
  act(() => {
    result.current.setMode('generate');
    dispatchOneprd('sync', { projectId: 'demo', path: '', prompt, chapter: { key: 'scope', original: '原文', token: '1234' } });
  });
  expect(result.current.buildRun(prompt)).toBeUndefined();
  expect(result.current.buildRun('其他请求')?.mode).toBe('generate');
  expect(chapterReply('demo')?.answer).toBeUndefined();
  rerender({ content: prompt, success: false });
  expect(chapterReply('demo')?.answer).toBeUndefined();
  rerender({ content: prompt + '\n补充要求', success: true });
  expect(chapterReply('demo')).toMatchObject({ key: 'scope', original: '原文', answer: '补充内容' });
});

function projectPrd(title = '首页'): ProjectPrd {
  return {
    title,
    background: '',
    goal: '',
    ideal: '',
    testCases: '',
    risks: '',
    rules: [],
    nodes: [],
    edges: [],
    pending: false,
  };
}

function contextDetail(overrides: Partial<OneprdDetail> = {}): OneprdDetail {
  return {
    projectId: 'p1',
    path: 'index.html',
    base: BASE_A,
    oneprd: projectPrd(),
    ...overrides,
  };
}

function jsonResponse(value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status: 202,
    headers: { 'content-type': 'application/json' },
  });
}

function sseResponse(text: string): Response {
  const encoder = new TextEncoder();
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode(text));
        controller.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

describe('useOneprdComposer', () => {
  it('需求生成方式随本次请求发送，默认先澄清，发送后恢复先澄清', () => {
    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    expect(result.current.buildRun()).toMatchObject({ mode: 'generate', approach: 'clarify' });
    act(() => {
      result.current.setMode('generate');
      result.current.setSettings({ approach: 'direct' });
    });
    expect(result.current.buildRun()).toMatchObject({ approach: 'direct' });
    act(() => result.current.startRun(result.current.buildRun()!));
    expect(result.current.buildRun()).toMatchObject({ approach: 'clarify' });
  });

  it('首页澄清后直接生成，保留预设和交付物，单章指令只生效一次', () => {
    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    act(() => result.current.startRun({ mode: 'generate', approach: 'clarify', outputs: ['review'], preset: 'ztocc-jt' }));
    expect(result.current.buildRun()).toEqual({
      mode: 'generate',
      approach: 'clarify',
      outputs: ['review'],
      preset: 'ztocc-jt',
    });
    act(() => {
      dispatchOneprd('context', contextDetail());
      dispatchOneprd('sync', contextDetail({ prompt: '单章\n依据', section: 'plan' }));
    });
    const run = result.current.buildRun('单章\n依据');
    expect(run).toMatchObject({ section: 'plan', base: BASE_A });
    expect(run?.outputs).toBeUndefined();
    act(() => result.current.startRun(run!));
    expect(result.current.buildRun('单章\n依据')?.section).toBeUndefined();
  });

  it('默认携带 oneprd 生成，并默认先澄清', () => {
    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    expect(result.current.mode).toBe('generate');
    expect(result.current.buildRun()).toEqual({ mode: 'generate', approach: 'clarify' });
    expect(buildPrdRun('off', contextDetail(), 'ztocc-jt')).toBeUndefined();
  });

  it('打开后按当前项目文件与基线版本发起生成，并带上预设', () => {
    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    act(() => {
      dispatchOneprd('context', contextDetail());
      result.current.setMode('generate');
      result.current.setPreset('ztocc-jt');
    });
    expect(result.current.buildRun()).toEqual({
      mode: 'generate',
      approach: 'clarify',
      path: 'index.html',
      base: BASE_A,
      preset: 'ztocc-jt',
    } satisfies PrdRun);
  });

  it('没有选中项目文件时不能发起提取', () => {
    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    act(() => {
      result.current.setMode('extract');
    });
    expect(result.current.buildRun()).toBeUndefined();

    act(() => {
      dispatchOneprd('context', contextDetail());
    });
    expect(result.current.buildRun()).toEqual({
      mode: 'extract',
      path: 'index.html',
      base: BASE_A,
    });
  });

  it('已有需求的页面默认沿用生成，别的项目的事件不影响本会话', () => {
    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    act(() => {
      dispatchOneprd('context', contextDetail({ projectId: 'other' }));
    });
    expect(result.current.mode).toBe('generate');
    expect(result.current.context).toBeNull();

    act(() => {
      dispatchOneprd('context', contextDetail());
    });
    expect(result.current.mode).toBe('generate');
    expect(result.current.context?.path).toBe('index.html');
  });

  it('手动关闭生成后，保存和重新打开文件只更新基线，不再开启生成', () => {
    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    act(() => { dispatchOneprd('context', contextDetail()); });
    act(() => { result.current.setMode('off'); });
    act(() => { dispatchOneprd('context', contextDetail({ base: BASE_B })); });
    expect(result.current.buildRun()).toBeUndefined();
    act(() => { result.current.setMode('generate'); });
    expect(result.current.buildRun()?.base).toEqual(BASE_B);
  });

  it('sync 只填输入框，不发送', () => {
    const fill = vi.fn();
    renderHook(() => useOneprdComposer({ projectId: 'p1', onFillInput: fill }));
    act(() => {
      dispatchOneprd('context', contextDetail());
      dispatchOneprd('sync', { ...contextDetail(), prompt: '把首页改成两列' });
    });
    expect(fill).toHaveBeenCalledWith('把首页改成两列');
    // 另一个项目的 sync 不进来
    act(() => {
      dispatchOneprd('sync', { projectId: 'other', path: 'index.html', prompt: '不该填' });
    });
    expect(fill).toHaveBeenCalledTimes(1);
  });

  it('旧回复的回填不覆盖当前草稿：基线摘要不一致的提案被丢弃', () => {
    const events: CustomEvent[] = [];
    const listener = (e: Event) => events.push(e as CustomEvent);
    window.addEventListener(ONEPRD_EVENT.proposal, listener);
    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    act(() => {
      dispatchOneprd('context', contextDetail());
    });
    let outcome: string | null = null;
    act(() => {
      outcome = result.current.finishRun({
        mode: 'extract',
        path: 'index.html',
        base: BASE_B,
        oneprd: projectPrd('旧稿'),
      });
    });
    expect(outcome).toBe('stale');
    expect(events).toHaveLength(0);
    window.removeEventListener(ONEPRD_EVENT.proposal, listener);
  });

  it('提取成功发 proposal，生成完成发 refresh，按项目文件过滤', () => {
    const proposals: OneprdDetail[] = [];
    const refreshes: OneprdDetail[] = [];
    const onProposal = (e: Event) => proposals.push((e as CustomEvent<OneprdDetail>).detail);
    const onRefresh = (e: Event) => refreshes.push((e as CustomEvent<OneprdDetail>).detail);
    window.addEventListener(ONEPRD_EVENT.proposal, onProposal);
    window.addEventListener(ONEPRD_EVENT.refresh, onRefresh);

    const { result } = renderHook(() => useOneprdComposer({ projectId: 'p1' }));
    act(() => {
      dispatchOneprd('context', contextDetail());
    });
    act(() => {
      result.current.finishRun({
        mode: 'extract',
        path: 'index.html',
        base: BASE_A,
        oneprd: projectPrd('提取稿'),
      });
      result.current.finishRun({ mode: 'generate', path: 'index.html', base: BASE_A });
    });
    expect(proposals).toHaveLength(1);
    expect(proposals[0]).toMatchObject({
      projectId: 'p1',
      path: 'index.html',
      oneprd: { title: '提取稿' },
    });
    expect(refreshes).toHaveLength(1);
    expect(refreshes[0]).toMatchObject({ projectId: 'p1', path: 'index.html' });

    window.removeEventListener(ONEPRD_EVENT.proposal, onProposal);
    window.removeEventListener(ONEPRD_EVENT.refresh, onRefresh);
  });
});

describe('OneprdToggle', () => {
  it('不再显示「同时生成 PRD」开关，需求生成方式默认选中先澄清', () => {
    const onSettings = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <OneprdToggle
          mode="generate"
          onModeChange={vi.fn()}
          hasFile={false}
          settings={{}}
          onSettings={onSettings}
        />
      </I18nProvider>,
    );
    expect(screen.queryByTestId('oneprd-toggle-generate')).toBeNull();
    expect(screen.queryByText('同时生成 PRD')).toBeNull();
    expect(screen.getByRole('button', { name: /先澄清/ })).toBeTruthy();
    const radios = Array.from(
      document.querySelectorAll<HTMLInputElement>('input[name="prd-approach"]'),
    );
    expect(radios.map((radio) => radio.checked)).toEqual([false, true, false]);
  });
});

describe('DesignSystemPicker 中通冷链预设', () => {
  it('列出四套预设，选中后只回传预设、不当作设计系统包', () => {
    const onChange = vi.fn();
    const onPresetChange = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <DesignSystemPicker
          designSystems={[]}
          selectedId={null}
          onChange={onChange}
          selectedPresetId={null}
          onPresetChange={onPresetChange}
        />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId('project-ds-picker-trigger'));
    for (const id of ['ztocc-jt', 'ztocc-portal', 'ztocc-web', 'ztocc-mini']) {
      expect(screen.getByTestId(`project-ds-picker-preset-${id}`)).toBeTruthy();
    }
    expect(screen.getByTestId('project-ds-picker-preset-ztocc-jt').textContent).toContain('鲸天后台');
    fireEvent.mouseDown(screen.getByTestId('project-ds-picker-preset-ztocc-mini'));
    expect(onPresetChange).toHaveBeenCalledWith('ztocc-mini');
    expect(onChange).toHaveBeenCalledWith(null);
  });

  // 回到「不指定」的三条路径都必须同时放开预设与设计系统，否则预设会卡住。
  function renderPresetPicker(props: Partial<ComponentProps<typeof DesignSystemPicker>> = {}) {
    const onChange = vi.fn();
    const onPresetChange = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <DesignSystemPicker
          designSystems={[]}
          selectedId={null}
          onChange={onChange}
          selectedPresetId="ztocc-jt"
          onPresetChange={onPresetChange}
          {...props}
        />
      </I18nProvider>,
    );
    return { onChange, onPresetChange };
  }

  it('选中预设后点「不指定设计系统」同时清空预设与设计系统', () => {
    const { onChange, onPresetChange } = renderPresetPicker();
    fireEvent.click(screen.getByTestId('project-ds-picker-trigger'));
    const noneOption = screen.getByRole('option', { name: '不指定设计系统' });
    expect(noneOption.getAttribute('aria-selected')).toBe('false');
    fireEvent.mouseDown(noneOption);
    expect(onPresetChange).toHaveBeenCalledWith(null);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('选中预设后点「清除」同时清空预设与设计系统', () => {
    const { onChange, onPresetChange } = renderPresetPicker();
    fireEvent.click(screen.getByTestId('project-ds-picker-trigger'));
    fireEvent.click(screen.getByTestId('project-ds-picker-clear'));
    expect(onPresetChange).toHaveBeenCalledWith(null);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('首页选中预设时显示清理叉号，点击同时清空预设与设计系统', () => {
    const { onChange, onPresetChange } = renderPresetPicker({ variant: 'home' });
    const trigger = screen.getByTestId('home-hero-design-system-trigger');
    expect(trigger.className).toContain('is-selected');
    fireEvent.click(screen.getByRole('button', { name: '清除: 中通冷链 · 鲸天后台' }));
    expect(onPresetChange).toHaveBeenCalledWith(null);
    expect(onChange).toHaveBeenCalledWith(null);
  });
});

describe('chat 请求体', () => {
  it('启用时携带 oneprd.mode=generate 与实际项目会话，普通对话不带 oneprd', async () => {
    const handlers = {
      onDelta: vi.fn(),
      onDone: vi.fn(),
      onError: vi.fn(),
      onAgentEvent: vi.fn(),
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/api/runs') return jsonResponse({ runId: 'run-oneprd' });
      if (url === '/api/runs/run-oneprd/events') {
        return sseResponse('event: end\ndata: {"code":0,"status":"succeeded"}\n\n');
      }
      throw new Error(`unexpected fetch ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);

    await streamViaDaemon({
      agentId: 'mock',
      history: [{ id: '1', role: 'user', content: '做一个冷链后台' }],
      signal: new AbortController().signal,
      handlers,
      projectId: 'p1',
      conversationId: 'c1',
      oneprd: { mode: 'generate', preset: 'ztocc-jt', approach: 'clarify' },
    });
    const [, init] = fetchMock.mock.calls[0] as unknown as [RequestInfo | URL, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.oneprd.mode).toBe('generate');
    expect(body.oneprd.preset).toBe('ztocc-jt');
    expect(body.oneprd.approach).toBe('clarify');
    expect(body.projectId).toBe('p1');
    expect(body.conversationId).toBe('c1');

    fetchMock.mockClear();
    await streamViaDaemon({
      agentId: 'mock',
      history: [{ id: '2', role: 'user', content: '普通问题' }],
      signal: new AbortController().signal,
      handlers,
      projectId: 'p1',
      conversationId: 'c1',
    });
    const [, init2] = fetchMock.mock.calls[0] as unknown as [RequestInfo | URL, RequestInit];
    expect(JSON.parse(String(init2.body))).not.toHaveProperty('oneprd');
  });
});
