// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../src/i18n';
import { applyMarkdownFormat } from '../src/oneprd/MarkdownToolbar';
import { ProjectChapters } from '../src/oneprd/ProjectChapters';
import { blankDraft, type ProjectDraft } from '../src/oneprd/ProjectDraft';

afterEach(() => cleanup());

describe('applyMarkdownFormat', () => {
  it('formats inline text and line prefixes', () => {
    expect(applyMarkdownFormat('hello', 0, 5, 'bold')).toMatchObject({ value: '**hello**' });
    expect(applyMarkdownFormat('hello', 0, 5, 'italic').value).toBe('*hello*');
    expect(applyMarkdownFormat('hello', 0, 5, 'strike').value).toBe('~~hello~~');
    expect(applyMarkdownFormat('one\ntwo', 0, 7, 'h2').value).toBe('## one\n## two');
    expect(applyMarkdownFormat('## one', 0, 6, 'h2').value).toBe('one');
    expect(applyMarkdownFormat('one\ntwo', 0, 7, 'ul').value).toBe('- one\n- two');
    expect(applyMarkdownFormat('one\ntwo', 0, 7, 'ol').value).toBe('1. one\n2. two');
    expect(applyMarkdownFormat('one', 0, 3, 'quote').value).toBe('> one');
  });

  it('inserts blocks for tables, mermaid, code and dividers', () => {
    expect(applyMarkdownFormat('', 0, 0, 'table').value).toContain('| 字段 | 说明 |');
    expect(applyMarkdownFormat('', 0, 0, 'mermaid').value).toContain('```mermaid');
    expect(applyMarkdownFormat('', 0, 0, 'mermaid').value).toContain('flowchart LR');
    expect(applyMarkdownFormat('', 0, 0, 'codeblock').value).toContain('```');
    expect(applyMarkdownFormat('', 0, 0, 'hr').value).toContain('---');
  });

  it('builds links and selects the URL placeholder', () => {
    const result = applyMarkdownFormat('', 0, 0, 'link');
    expect(result.value).toBe('[链接文本](https://)');
    expect(result.value.slice(result.selectionStart, result.selectionEnd)).toBe('https://');
  });
});

function Harness() {
  const [draft, setDraft] = useState<ProjectDraft>(blankDraft);
  return <I18nProvider initial="zh-CN">
    <ProjectChapters projectId="p1" draft={draft} docs={[]} onChange={setDraft}
      onEdit={vi.fn()} editing="goals" onLocate={vi.fn()} />
  </I18nProvider>;
}

describe('ProjectChapters rich editor', () => {
  it('shows a markdown toolbar and live preview while editing a chapter', () => {
    render(<Harness />);
    const textarea = screen.getByRole('textbox', { name: '背景与目标' });
    expect(screen.getByRole('toolbar', { name: 'Markdown 格式' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '加粗' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '表格' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Mermaid 流程图' })).toBeTruthy();
    fireEvent.change(textarea, { target: { value: '**重点**' } });
    expect(screen.getAllByText('重点').some((node) => node.tagName === 'STRONG')).toBe(true);
  });

  it('formats the current selection from the toolbar', () => {
    render(<Harness />);
    const textarea = screen.getByRole('textbox', { name: '背景与目标' }) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'hello' } });
    textarea.setSelectionRange(0, 5);
    fireEvent.click(screen.getByRole('button', { name: '加粗' }));
    expect(textarea.value).toBe('**hello**');
  });
});
