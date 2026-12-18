// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { I18nProvider } from '../src/i18n';
import { AiEditMarks } from '../src/oneprd/AiEditMarks';
import { createEditItem, useEditQueue, useEditRun } from '../src/oneprd/EditQueue';

function Harness({ running }: { running: boolean }) {
  const queue = useEditQueue();
  useEditRun(queue, running);
  const marks = queue.items.flatMap(item => item.rect ? [{ item, rect: item.rect }] : []);
  return <>
    <AiEditMarks marks={marks} onClear={id => queue.update(current => ({
      ...current, items: current.items.filter(item => item.id !== id),
    }))} />
    <button type="button" onClick={() => queue.update(current => ({ ...current, items: [...current.items, createEditItem({
      path: 'index.html', note: '把标题改成蓝色', prompt: '把标题改成蓝色', anchor: '@h1',
      rect: { anchor: '@h1', x: 10, y: 20, width: 80, height: 24, visible: true, count: 1 }, status: 'draft',
    })] }))}>seed</button>
    <button type="button" onClick={() => queue.update(current => ({ ...current, items: current.items.map(item =>
      item.status === 'draft' ? { ...item, status: 'sent' as const, seenRun: false } : item,
    ) }))}>send</button>
    <output data-testid="queue-status">{queue.items.map(item => item.status + ':' + (item.seenRun ? '1' : '0')).join(',')}</output>
  </>;
}

afterEach(() => cleanup());

describe('AI edit marks', () => {
  it('tracks draft, sent, and done statuses through the run', () => {
    const { rerender } = render(<I18nProvider initial="zh-CN"><Harness running={false} /></I18nProvider>);
    fireEvent.click(screen.getByText('seed'));
    const mark = screen.getByTestId('ai-edit-mark');
    expect(mark.getAttribute('data-status')).toBe('draft');
    expect(mark.style.left).toBe('10px');
    fireEvent.click(screen.getByRole('button', { name: /查看修改意见/ }));
    expect(screen.getByRole('dialog').textContent).toContain('待开始');
    fireEvent.click(screen.getByText('send'));
    expect(screen.getByTestId('queue-status').textContent).toBe('sent:0');
    expect(screen.getByTestId('ai-edit-mark').getAttribute('data-status')).toBe('sent');
    expect(screen.getByRole('dialog').textContent).toContain('处理中');
    rerender(<I18nProvider initial="zh-CN"><Harness running /></I18nProvider>);
    expect(screen.getByTestId('queue-status').textContent).toBe('sent:1');
    expect(screen.getByTestId('ai-edit-mark').getAttribute('data-status')).toBe('sent');
    rerender(<I18nProvider initial="zh-CN"><Harness running={false} /></I18nProvider>);
    expect(screen.getByTestId('queue-status').textContent).toBe('done:0');
    expect(screen.getByTestId('ai-edit-mark').getAttribute('data-status')).toBe('done');
    expect(screen.getByRole('dialog').textContent).toContain('处理完成');
  });

  it('marks failed edits with a failed status and label', () => {
    const item = createEditItem({
      path: 'index.html', note: '把标题改成蓝色', prompt: '把标题改成蓝色', anchor: '@h1',
      rect: { anchor: '@h1', x: 10, y: 20, width: 80, height: 24, visible: true, count: 1 },
      status: 'failed',
    });
    render(<I18nProvider initial="zh-CN"><AiEditMarks marks={[{ item, rect: item.rect! }]} onClear={() => {}} /></I18nProvider>);
    const mark = screen.getByTestId('ai-edit-mark');
    expect(mark.getAttribute('data-status')).toBe('failed');
    fireEvent.click(screen.getByRole('button', { name: /查看修改意见/ }));
    expect(screen.getByRole('dialog').textContent).toContain('失败');
  });

  it('opens the note panel and clears a mark', () => {
    render(<I18nProvider initial="zh-CN"><Harness running={false} /></I18nProvider>);
    fireEvent.click(screen.getByText('seed'));
    fireEvent.click(screen.getByRole('button', { name: /查看修改意见/ }));
    expect(screen.getByRole('dialog', { name: '修改意见' }).textContent).toContain('把标题改成蓝色');
    fireEvent.click(screen.getByRole('button', { name: /清除标记/ }));
    expect(screen.queryByTestId('ai-edit-mark')).toBeNull();
    expect(screen.getByTestId('queue-status').textContent).toBe('');
  });
});
