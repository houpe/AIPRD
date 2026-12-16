// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../src/i18n';
import { applyMarkdownFormat } from '../src/oneprd/MarkdownToolbar';
import { BasicDoc } from '../src/oneprd/BasicDoc';
import { blankDraft, readProject, type ProjectDraft } from '../src/oneprd/ProjectDraft';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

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
    <BasicDoc projectId="p1" draft={draft} editable onChange={setDraft} />
  </I18nProvider>;
}

describe('BasicDoc rich editor', () => {
  it('renders all basic sections in one article editor with the rich toolbar', async () => {
    render(<Harness />);
    const editor = await screen.findByRole('textbox', { name: '文档正文' });
    expect(editor.querySelectorAll('h2')).toHaveLength(6);
    expect(editor.textContent).toContain('背景与目标');
    expect(editor.textContent).toContain('风险与待确认');
    expect(editor.querySelectorAll('blockquote')).toHaveLength(6);
    expect(editor.textContent?.match(/填写提示：/g)).toHaveLength(6);
    expect(screen.getByRole('toolbar', { name: '文档工具' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '加粗' })).toBeTruthy();
    expect(screen.getByLabelText('插入表格')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '添加章节' })).toBeNull();
  });
});

describe('readProject basic template', () => {
  it('fills hints for the legacy heading-only template without touching written docs', async () => {
    const legacy = '<h1>基础信息</h1><h2>背景与目标</h2><p><br></p><h2>本期范围</h2><p></p>'
      + '<h2>角色与流程</h2><p><br></p><h2>功能与规则</h2><p></p><h2>验收与测试</h2><p><br></p><h2>风险与待确认</h2><p></p>';
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ html: legacy })));
    expect((await readProject('/legacy')).html).toContain('填写提示：');

    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ html: '<h1>基础信息</h1><h2>背景与目标</h2><p>已有背景</p>' })));
    expect((await readProject('/written')).html).toBe('<h1>基础信息</h1><h2>背景与目标</h2><p>已有背景</p>');
  });
});
