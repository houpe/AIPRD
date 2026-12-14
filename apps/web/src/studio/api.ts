// Studio HTTP client. Design CRUD/export/review/publish go to /api/studio/*;
// generation reuses the daemon run pipeline so the user's model setting, SSE,
// cancel and reconnect all come for free.
import {
  extractStudioJson,
  finalizeStudioBundle,
  parseStudioBundle,
} from '@open-design/contracts/studio';
import { streamViaDaemon } from '../providers/daemon';
import { buildStudioInstruction } from './instruction';
import type {
  Bundle,
  DesignItem,
  GenerateInput,
  LocalDesign,
  ReviewInput,
  SaveInput,
  StudioApi,
} from './types';

async function requestJson<T>(url: string, body?: unknown): Promise<T> {
  const response = await fetch(url, {
    method: body === undefined ? 'GET' : 'POST',
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) {
    const payload = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
    throw new Error(payload?.error?.message || `${url} 失败（${response.status}）`);
  }
  return (await response.json()) as T;
}

function saveBlob(blob: Blob, filename: string): string {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return filename;
}

function safeStem(name: string): string {
  return name.replace(/[\\/:*?"<>|\s]+/gu, '-').slice(0, 60) || 'studio';
}

export function createStudioApi(options: {
  agentId: () => string | null;
  model: () => string | null;
  onDelta?: (text: string) => void;
}): StudioApi {
  let running: AbortController | null = null;

  async function collect(prompt: string): Promise<string> {
    const agentId = options.agentId();
    if (!agentId) throw new Error('还没有可用模型：先在设置里选择一个模型或本地 CLI。');
    const signal = new AbortController();
    running = signal;
    let text = '';
    let failure: Error | null = null;
    await streamViaDaemon({
      agentId,
      history: [{ id: crypto.randomUUID(), role: 'user', content: prompt }],
      signal: signal.signal,
      cancelSignal: signal.signal,
      projectId: null,
      conversationId: null,
      model: options.model(),
      locale: 'zh-CN',
      handlers: {
        onDelta: (delta) => {
          text += delta;
          options.onDelta?.(delta);
        },
        onDone: () => {},
        onError: (error) => {
          failure = error;
        },
        onAgentEvent: () => {},
      },
    });
    running = null;
    if (failure) throw failure;
    if (text.trim().length === 0) throw new Error('模型没有返回内容，请重试或换一个模型。');
    return text;
  }

  return {
    list: async () => (await requestJson<{ designs: DesignItem[] }>('/api/studio/designs')).designs,
    load: (id) => requestJson<LocalDesign>(`/api/studio/designs/${encodeURIComponent(id)}`),
    save: (input: SaveInput) => requestJson<LocalDesign>('/api/studio/designs', input),
    export: async (bundle: Bundle) => {
      const response = await fetch('/api/studio/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bundle }),
      });
      if (!response.ok) throw new Error(`导出失败（${response.status}）`);
      return saveBlob(await response.blob(), `${safeStem(bundle.title)}.zip`);
    },
    review: async (input: ReviewInput) => {
      const { html } = await requestJson<{ html: string }>('/api/studio/review', input);
      return saveBlob(new Blob([html], { type: 'text/html' }), `${safeStem(input.title)}-评审.html`);
    },
    publish: async (input: ReviewInput, destination: string) => {
      const { url } = await requestJson<{ url: string }>('/api/studio/publish', {
        ...input,
        destination,
      });
      return url;
    },
    generate: async (input: GenerateInput) => {
      const text = await collect(buildStudioInstruction(input));
      let bundle: Bundle;
      try {
        bundle = finalizeStudioBundle(parseStudioBundle(extractStudioJson(text)), input.current);
      } catch (error) {
        throw new Error(`${error instanceof Error ? error.message : String(error)}\n\n模型原文：\n${text.slice(0, 2000)}`);
      }
      return bundle;
    },
    cancel: async () => {
      running?.abort();
      running = null;
    },
  };
}
