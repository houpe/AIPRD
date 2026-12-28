// @vitest-environment jsdom
/**
 * 等首个事件的那一段:壳下面有一行「正在启动 CLI、连接插件与 MCP…」。
 *
 * ── 补的是哪个画面 ─────────────────────────────────────────────────────
 *
 * 首个事件之前 CLI 要先把自己拉起来 —— OpenCode 一类要先把插件和 MCP 全部连完才请求
 * 模型。装得多或机器负载高时一等十几秒到几十秒,这一段屏幕上原先只有壳头的
 * 「进行中 33 秒」(2026-12-28 真机:一句「hi」等了 54 秒,其中模型只占 6 秒)。
 * 用户原话:「很容易以为卡死」,并拍板「在第一个事件到达前显示正在启动」。
 *
 * ── 这一块屏幕上「在等什么」被撤回过两次,这一行怎么避开 ───────────────
 *
 * S12「上游响应慢,已等 N 秒」(壳头,2026-08-27)和「等待首批输出中」(壳里,2026-09-07)
 * 都被产品撤了,判据留在 `s12-copy-revert.test.tsx` / `waiting-first-output.test.tsx`。
 * 两次的理由这一行都不重犯:
 *
 *  · **壳头一个字不动。** 「进行中」和秒数照旧,这一行挂在壳**下面**,不顶替任何东西。
 *  · **不带秒数,不像故障。** 它说的是一件正常的事(CLI 正在启动),等多久由壳头说。
 *  · **快的轮次不打扰。** 过了宽限(`STARTUP_HINT_AFTER_MS`)壳里还空着才出现 ——
 *    首个事件一两秒就到的 agent 永远看不到它。
 *  · **60 秒之后交给既有的「思考中」。** 两行说的是同一段等待,不叠。
 *
 * 接法照抄 `waiting-first-output.test.tsx`:走真传输层(`reattachDaemonRun`),喂 daemon
 * 逐字那一帧,不自己捏状态。
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import type { ChatMessage } from '@open-design/contracts';

import { AssistantMessage } from '../../../src/components/AssistantMessage';
import {
  STARTUP_HINT_AFTER_MS,
  WAITING_FIRST_OUTPUT_AFTER_MS,
} from '../../../src/components/chat/ExecutionShell';
import { I18nProvider } from '../../../src/i18n';
import { reattachDaemonRun } from '../../../src/providers/daemon';
import { __resetUpstreamActivity } from '../../../src/runtime/chat/upstream-activity';
import type { AgentEvent } from '../../../src/types';

const RUN_ID = '5c2e9a71-3d04-4b8f-9a16-2f7c4e0d5b33';
const T0 = 1_800_000_000_000;
const HINT = '正在启动 CLI、连接插件与 MCP…';

/** ACP:`session/prompt` 发出去那一刻。真机上这一帧之后屏幕就空着,直到首个 token。 */
const WAITING_FOR_FIRST_OUTPUT = {
  type: 'status',
  label: 'waiting_for_first_output',
  elapsedMs: 27_217,
} as const;

type ReadResult = { value: Uint8Array; done: false } | { value: undefined; done: true };

/** 一条「还开着」的 SSE 连接:队列空 = 上游此刻没东西给我们,连接没断。 */
function makeLiveStream() {
  const queued: Uint8Array[] = [];
  let parked: ((r: ReadResult) => void) | null = null;
  return {
    push(text: string): void {
      const bytes = new TextEncoder().encode(text);
      if (parked) {
        const resolve = parked;
        parked = null;
        resolve({ value: bytes, done: false });
        return;
      }
      queued.push(bytes);
    },
    reader: {
      read: (): Promise<ReadResult> =>
        new Promise<ReadResult>((resolve) => {
          const next = queued.shift();
          if (next) {
            resolve({ value: next, done: false });
            return;
          }
          parked = resolve;
        }),
      cancel: () => Promise.resolve(),
    },
  };
}

function streamResponse(reader: { read: () => Promise<ReadResult>; cancel: () => Promise<void> }): Response {
  return {
    ok: true,
    status: 200,
    body: { getReader: () => reader } as unknown as ReadableStream<Uint8Array>,
    text: () => Promise.resolve(''),
  } as unknown as Response;
}

const sseEvent = (id: number, event: string, data: Record<string, unknown>): string =>
  `id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

const turnOf = (events: AgentEvent[], content = ''): ChatMessage => ({
  id: 'm-starting',
  role: 'assistant',
  content,
  runId: RUN_ID,
  runStatus: 'running',
  createdAt: T0,
  events,
} as ChatMessage);

describe('等首个事件:壳下面一行「正在启动 CLI」', () => {
  let live: ReturnType<typeof makeLiveStream>;
  let abort: AbortController;
  let frameId = 3000;
  let captured: AgentEvent[];

  beforeAll(() => {
    const store = new Map<string, string>();
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      value: {
        clear: () => store.clear(),
        getItem: (k: string) => store.get(k) ?? null,
        removeItem: (k: string) => store.delete(k),
        setItem: (k: string, v: string) => store.set(k, v),
      },
    });
  });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(T0);
    __resetUpstreamActivity();
    live = makeLiveStream();
    abort = new AbortController();
    frameId = 3000;
    captured = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.startsWith(`/api/runs/${RUN_ID}/events`)) return streamResponse(live.reader);
        throw new Error(`unexpected fetch ${url}`);
      }),
    );
    void reattachDaemonRun({
      runId: RUN_ID,
      signal: abort.signal,
      handlers: {
        onDelta: () => {},
        onAgentEvent: (ev) => captured.push(ev),
        onDone: () => {},
        onError: () => {},
      },
    }).catch(() => {});
  });

  afterEach(() => {
    abort.abort();
    cleanup();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const idle = async (ms: number): Promise<void> => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  };

  const show = (events: AgentEvent[], content = '') =>
    render(<I18nProvider initial="zh-CN"><AssistantMessage message={turnOf(events, content)} streaming projectId="p1" /></I18nProvider>);

  const hint = () => screen.queryByTestId('chat-record-starting-up');

  it('宽限之内不出这一行 —— 首个事件来得快的轮次不被打扰', async () => {
    live.push(sseEvent((frameId += 1), 'agent', { ...WAITING_FOR_FIRST_OUTPUT }));
    await idle(0);
    show(captured);
    await idle(STARTUP_HINT_AFTER_MS - 1);

    expect(hint(), '不到宽限就说 = 每一轮都在念叨').toBeNull();
  });

  it('过了宽限壳里还空着:壳下面出现这一行,壳头照旧是「进行中」加秒数', async () => {
    live.push(sseEvent((frameId += 1), 'agent', { ...WAITING_FOR_FIRST_OUTPUT }));
    await idle(0);
    show(captured);
    await idle(STARTUP_HINT_AFTER_MS + 1_000);

    expect(hint()?.textContent, '壳里空着、CLI 还在启动,屏幕上却只有秒数').toBe(HINT);
    // 壳头一个字没动:状态词和它量的时长都还在原处(不足十秒时秒表带一位小数)
    const head = document.querySelector('[data-testid="assistant-flow"] details > summary')?.textContent ?? '';
    expect(head, '这一行不许顶替壳头').toMatch(/进行中/);
    expect(head, '等多久由壳头说').toMatch(/[34]\.\d 秒/);
  });

  it('这一行不带秒数 —— 壳头那个数说的就是同一段时间', async () => {
    live.push(sseEvent((frameId += 1), 'agent', { ...WAITING_FOR_FIRST_OUTPUT }));
    await idle(0);
    show(captured);
    await idle(STARTUP_HINT_AFTER_MS + 1_000);

    // 把秒表补到这一行 = 壳头那个数的复读(产品 2026-09-04)
    expect(hint()?.textContent ?? '').not.toMatch(/\d/);
  });

  it('首个事件一落地就收走,不留一行陈的', async () => {
    live.push(sseEvent((frameId += 1), 'agent', { ...WAITING_FOR_FIRST_OUTPUT }));
    await idle(0);
    const view = show(captured);
    await idle(STARTUP_HINT_AFTER_MS + 1_000);
    expect(hint(), '前提:这一行此刻在屏幕上').not.toBeNull();

    view.rerender(
      <I18nProvider initial="zh-CN">
        <AssistantMessage message={turnOf([...captured, { kind: 'text', text: '好的,' }], '好的,')} streaming projectId="p1" />
      </I18nProvider>,
    );
    await idle(0);

    expect(hint(), '正文都开始流了还挂着这一行').toBeNull();
  });

  it('到了 60 秒交给既有的「思考中」,两行不叠', async () => {
    live.push(sseEvent((frameId += 1), 'agent', { ...WAITING_FOR_FIRST_OUTPUT }));
    await idle(0);
    show(captured);
    await idle(WAITING_FIRST_OUTPUT_AFTER_MS + 7_000);

    expect(screen.getByText('思考中'), '60 秒之后那一行照旧由 waitingForFirstOutput 补出来').toBeTruthy();
    expect(hint(), '两行说的是同一段等待').toBeNull();
  });

  it('不在跑的轮次不出现', async () => {
    render(
      <I18nProvider initial="zh-CN">
        <AssistantMessage
          message={{ ...turnOf([]), runStatus: 'succeeded' } as ChatMessage}
          streaming={false}
          projectId="p1"
        />
      </I18nProvider>,
    );
    await idle(STARTUP_HINT_AFTER_MS + 1_000);
    expect(hint(), '跑着的时候才说正在启动').toBeNull();
  });
});
