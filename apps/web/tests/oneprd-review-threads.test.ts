import { describe, expect, it } from 'vitest';
import { nextReviewNumber, updateReviewAssistants, type ReviewThread } from '../src/oneprd/review-threads';

const thread: ReviewThread = {
  id: 't1', number: 2, projectId: 'p1', path: 'index.html', anchor: '@h1', label: '标题',
  resolved: false, messages: [
    { role: 'user', text: '改成蓝色', createdAt: 1 },
    { role: 'assistant', text: 'AI 正在处理…', createdAt: 2, assistantMessageId: 'a1', state: 'waiting' },
  ],
};

describe('onePRD AI edit 2 review threads', () => {
  it('keeps numbering after reload and allocates the next number', () => {
    expect(nextReviewNumber([thread, { ...thread, id: 't2', number: 5 }])).toBe(6);
  });

  it('hydrates the linked assistant reply without changing other threads', () => {
    const updated = updateReviewAssistants([thread], [{
      id: 'a1', role: 'assistant', content: '已经把标题改成蓝色', runStatus: 'succeeded',
    }]);
    expect(updated[0]?.messages[1]).toMatchObject({ text: '已经把标题改成蓝色', state: undefined });
    expect(updated[0]?.messages[1]?.assistantMessageId).toBe('a1');
  });
});
