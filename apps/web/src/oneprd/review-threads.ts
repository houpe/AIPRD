import type { ChatMessage } from '@open-design/contracts';

export type ReviewMessage = {
  role: 'user' | 'assistant';
  text: string;
  createdAt: number;
  assistantMessageId?: string;
  state?: 'waiting' | 'failed';
};

export type ReviewThread = {
  id: string;
  number: number;
  projectId: string;
  path: string;
  anchor: string;
  label: string;
  rect?: { x: number; y: number; width: number; height: number };
  resolved: boolean;
  messages: ReviewMessage[];
};

export function nextReviewNumber(threads: ReviewThread[]) {
  return threads.reduce((max, thread) => Math.max(max, thread.number), 0) + 1;
}

export function updateReviewAssistants(threads: ReviewThread[], messages: ChatMessage[]) {
  const byId = new Map(messages.map(message => [message.id, message]));
  return threads.map(thread => ({
    ...thread,
    messages: thread.messages.map(message => {
      if (message.role !== 'assistant' || !message.assistantMessageId) return message;
      const current = byId.get(message.assistantMessageId);
      if (!current) return message;
      const failed = current.runStatus === 'failed' || current.runStatus === 'canceled';
      return {
        ...message,
        text: current.content || message.text,
        ...(failed ? { state: 'failed' as const } : current.content ? { state: undefined } : {}),
      };
    }),
  }));
}

export function reviewStorageKey(projectId: string) {
  return `oneprd:ai-edit-2:${projectId}`;
}

export function readReviewThreads(projectId: string): ReviewThread[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const value = JSON.parse(localStorage.getItem(reviewStorageKey(projectId)) ?? '[]');
    return Array.isArray(value) ? value.filter(item => item?.projectId === projectId) : [];
  } catch {
    return [];
  }
}

export function writeReviewThreads(projectId: string, threads: ReviewThread[]) {
  if (typeof localStorage === 'undefined') return;
  localStorage.setItem(reviewStorageKey(projectId), JSON.stringify(threads));
}
