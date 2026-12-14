/**
 * @vitest-environment node
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

const reply = {
  title: '计数器',
  background: '背景',
  goal: '目标',
  html: '<!doctype html><html lang="zh-CN"><body><button data-aiprd="a1">加一</button></body></html>',
  rules: [
    { id: 'r1', number: 1, title: '加一', detail: '点击加一', acceptance: '数字加一', status: 'confirmed', anchor: 'a1' },
    { id: 'r2', number: 2, title: '缺锚点', detail: '文档规则', acceptance: '', status: 'draft', anchor: 'a9' },
  ],
  nodes: [{ id: 'n1', label: '加一', ruleIds: ['r1'] }],
  edges: [],
};

const streaming = { text: '' };
let lastOptions: Record<string, unknown> | null = null;

vi.mock('../../src/providers/daemon', () => ({
  streamViaDaemon: async (options: {
    handlers: { onDelta: (delta: string) => void; onDone: () => void };
  }) => {
    lastOptions = options as Record<string, unknown>;
    options.handlers.onDelta(streaming.text);
    options.handlers.onDone();
  },
}));

const { createStudioApi } = await import('../../src/studio/api');

afterEach(() => {
  lastOptions = null;
  streaming.text = '';
  vi.unstubAllGlobals();
});

function makeApi() {
  return createStudioApi({ agentId: () => 'amr', model: () => 'm1' });
}

describe('studio api', () => {
  it('把模型输出收敛成候选 bundle：确认状态不升、失效锚点降级、编号接续', async () => {
    streaming.text = `说明文字\n\`\`\`json\n${JSON.stringify(reply)}\n\`\`\``;
    const api = makeApi();
    const bundle = await api.generate({ prompt: '做一个计数器', current: null });
    expect(bundle.rules.map((rule) => rule.number)).toEqual([1, 2]);
    // 模型自写的 confirmed 一律降级为草稿
    expect(bundle.rules[1]?.status).toBe('draft');
    expect(bundle.rules[1]?.anchor).toBe('');
    expect(lastOptions).toMatchObject({ projectId: null, conversationId: null, model: 'm1' });
  });

  it('没有可用模型时直接报错，不发请求', async () => {
    const api = createStudioApi({ agentId: () => null, model: () => null });
    await expect(api.generate({ prompt: 'x', current: null })).rejects.toThrow('还没有可用模型');
  });

  it('模型返回空文本或坏 JSON 时带原文报错', async () => {
    streaming.text = '抱歉，我无法完成。';
    await expect(makeApi().generate({ prompt: 'x', current: null })).rejects.toThrow('模型原文');
  });
});
