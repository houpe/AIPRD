// @vitest-environment jsdom
import type { Editor } from '@tiptap/core';
import { act, cleanup, render } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../src/i18n';
import { articleTitle, useDocEditor } from '../src/oneprd/DocEditor';
import { cleanDoc } from '../src/oneprd/docContent';
import { useLinkedDocs } from '../src/oneprd/LinkedDoc';
import { useProjectDraft } from '../src/oneprd/ProjectDraft';

type Post = { name: string; content: string };

function stubFiles(initial: Record<string, unknown>) {
  const files: Record<string, string> = Object.fromEntries(
    Object.entries(initial).map(([name, value]) => [name, JSON.stringify(value)]),
  );
  const posts: Post[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Post;
      posts.push(body);
      files[body.name] = body.content;
      return Response.json({ file: { name: body.name, path: body.name, size: body.content.length } });
    }
    const match = String(input).match(/\/raw\/([^?]+)/);
    const name = match ? decodeURIComponent(match[1]!) : '';
    if (files[name] !== undefined) return new Response(files[name], { status: 200 });
    return new Response(null, { status: 404 });
  }) as unknown as typeof fetch);
  return posts;
}

function caretCellText(editor: Editor): string | null {
  const { $from } = editor.state.selection;
  for (let depth = $from.depth; depth >= 1; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (name === 'tableCell' || name === 'tableHeader') return $from.parent.textContent;
  }
  return null;
}

function typeAtText(editor: Editor, needle: string, suffix: string) {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at < 0 && node.isText && node.text?.includes(needle)) at = pos + needle.length;
  });
  if (at < 0) throw new Error('text not found: ' + needle);
  act(() => {
    editor.commands.setTextSelection(at);
    editor.view.dispatch(editor.state.tr.insertText(suffix, at));
  });
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await Promise.resolve();
    await Promise.resolve();
  });
}

function LinkedHarness({ editorRef }: { editorRef: { current?: Editor } }) {
  const book = useLinkedDocs('p1');
  const article = book.articles?.find(item => item.page === 'tickets.html');
  const { editor, paper } = useDocEditor({
    projectId: 'p1',
    initial: article?.html ?? '',
    onChange: html => book.edit('tickets.html', articleTitle(html, 'tickets'), html),
  });
  useEffect(() => { editorRef.current = editor; }, [editor]);
  return <div ref={paper} />;
}

function ProjectHarness({ editorRef }: { editorRef: { current?: Editor } }) {
  const { draft, setDraft } = useProjectDraft('p1', true);
  const { editor, paper } = useDocEditor({
    projectId: 'p1',
    initial: draft?.html ?? '',
    onChange: html => setDraft({ html }),
  });
  useEffect(() => { editorRef.current = editor; }, [editor]);
  return <div ref={paper} />;
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('表格内输入后自动保存不把光标挤出单元格', () => {
  it('功能说明表：停手触发 750ms 自动保存后，光标仍留在原单元格', async () => {
    vi.useFakeTimers();
    const posts = stubFiles({
      'oneprd-doc2.json': {
        articles: ['<h1>tickets</h1><table><colgroup><col><col></colgroup><tbody><tr><th><p>页面目标</p></th><th><p>交互说明</p></th></tr><tr><td><p>你说的很多</p></td><td><p>另一格</p></td></tr></tbody></table><p></p>'],
        articlePages: ['tickets.html'],
      },
    });
    const editorRef: { current?: Editor } = {};
    render(<I18nProvider initial="zh-CN"><LinkedHarness editorRef={editorRef} /></I18nProvider>);
    await advance(0);
    const editor = editorRef.current!;
    expect(editor).toBeTruthy();

    typeAtText(editor, '你说的很多', '啊');
    expect(caretCellText(editor)).toBe('你说的很多啊');

    await advance(749);
    expect(posts).toHaveLength(0);
    await advance(1);
    await advance(50);

    expect(posts.length).toBeGreaterThanOrEqual(1);
    expect(posts.at(-1)?.content).toContain('你说的很多啊');
    expect(editor.getHTML()).toContain('你说的很多啊');
    expect(caretCellText(editor)).toBe('你说的很多啊');
  });

  it('基础信息表：自动保存并重新读取回写后，光标仍留在原单元格', async () => {
    vi.useFakeTimers();
    const posts = stubFiles({
      'oneprd-project.json': {
        html: '<h1>基础信息</h1><table><colgroup><col><col></colgroup><tbody><tr><td><p>背景内容</p></td><td><p>范围内容</p></td></tr></tbody></table><p></p>',
      },
    });
    const editorRef: { current?: Editor } = {};
    render(<I18nProvider initial="zh-CN"><ProjectHarness editorRef={editorRef} /></I18nProvider>);
    await advance(0);
    const editor = editorRef.current!;
    expect(editor.getHTML()).toContain('背景内容');

    typeAtText(editor, '背景内容', '补充');
    expect(caretCellText(editor)).toBe('背景内容补充');

    await advance(749);
    expect(posts).toHaveLength(0);
    await advance(1);
    await advance(50);

    expect(posts.length).toBeGreaterThanOrEqual(1);
    expect(editor.getHTML()).toContain('背景内容补充');
    expect(caretCellText(editor)).toBe('背景内容补充');
  });

  it('外部真正改写正文时仍会同步进编辑器', async () => {
    vi.useFakeTimers();
    const editorRef: { current?: Editor } = {};
    let pushExternal: (html: string) => void = () => {};
    function ExternalHarness() {
      const book = useLinkedDocs('p1');
      const article = book.articles?.find(item => item.page === 'tickets.html');
      const [external, setExternal] = useState<string | undefined>();
      pushExternal = setExternal;
      const { editor, paper } = useDocEditor({
        projectId: 'p1',
        initial: external ?? article?.html ?? '',
        onChange: html => book.edit('tickets.html', articleTitle(html, 'tickets'), html),
      });
      useEffect(() => { editorRef.current = editor; }, [editor]);
      return <div ref={paper} />;
    }
    stubFiles({
      'oneprd-doc2.json': {
        articles: ['<h1>tickets</h1><p>原始内容</p>'],
        articlePages: ['tickets.html'],
      },
    });
    render(<I18nProvider initial="zh-CN"><ExternalHarness /></I18nProvider>);
    await advance(0);
    const editor = editorRef.current!;
    expect(editor.getHTML()).toContain('原始内容');

    act(() => { pushExternal('<h1>远端标题</h1><p>外部改写的内容</p>'); });
    expect(editor.getHTML()).toContain('外部改写的内容');
    expect(editor.getHTML()).not.toContain('原始内容');
  });

  it('本地有未保存输入时收到文件监听 reload，不回滚正文、不丢光标', async () => {
    vi.useFakeTimers();
    stubFiles({
      'oneprd-doc2.json': {
        articles: ['<h1>tickets</h1><table><colgroup><col><col></colgroup><tbody><tr><td><p>你说的很多</p></td><td><p>另一格</p></td></tr></tbody></table><p></p>'],
        articlePages: ['tickets.html'],
      },
    });
    const editorRef: { current?: Editor } = {};
    let bumpReload: (updater: (value: number) => number) => void = () => {};
    function ReloadableLinkedHarness() {
      const [reload, setReload] = useState(0);
      bumpReload = setReload;
      const book = useLinkedDocs('p1', false, reload);
      const article = book.articles?.find(item => item.page === 'tickets.html');
      const { editor, paper } = useDocEditor({
        projectId: 'p1',
        initial: article?.html ?? '',
        onChange: html => book.edit('tickets.html', articleTitle(html, 'tickets'), html),
      });
      useEffect(() => { editorRef.current = editor; }, [editor]);
      return <div ref={paper} />;
    }
    render(<I18nProvider initial="zh-CN"><ReloadableLinkedHarness /></I18nProvider>);
    await advance(0);
    const editor = editorRef.current!;

    // 刚输入还没落盘（磁盘仍是旧内容），此刻 chokidar 文件变动触发 refreshKey 递增。
    typeAtText(editor, '你说的很多', '啊');
    expect(caretCellText(editor)).toBe('你说的很多啊');
    act(() => { bumpReload(value => value + 1); });
    await advance(50);

    expect(editor.getHTML()).toContain('你说的很多啊');
    expect(caretCellText(editor)).toBe('你说的很多啊');
  });

  it('自动保存完成后不因为 dirty/saving 归零而回读磁盘旧稿把正文冲掉', async () => {
    vi.useFakeTimers();
    const initialHtml = '<h1>tickets</h1><table><colgroup><col><col></colgroup><tbody><tr><td><p>原始内容</p></td><td><p>另一格</p></td></tr></tbody></table><p></p>';
    const posts: string[] = [];
    let getCount = 0;
    // 模拟磁盘读滞后（或未落盘的旧快照）：GET 一直返回首次快照，POST 正常成功。
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as { content: string };
        posts.push(body.content);
        return Response.json({ file: { name: 'oneprd-doc2.json' } });
      }
      if (String(input).includes('oneprd-doc2.json')) {
        getCount += 1;
        return Response.json({ articles: [initialHtml], articlePages: ['tickets.html'] });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch);

    const editorRef: { current?: Editor } = {};
    render(<I18nProvider initial="zh-CN"><LinkedHarness editorRef={editorRef} /></I18nProvider>);
    await advance(0);
    const editor = editorRef.current!;
    expect(editor.getHTML()).toContain('原始内容');
    expect(getCount).toBe(1);

    typeAtText(editor, '原始内容', '刚插入的改动');
    await advance(750); // 750ms 防抖到期，触发自动保存
    await advance(50);  // 等 POST 与 saving/dirty 收尾完成

    expect(posts).toHaveLength(1);
    expect(posts[0]).toContain('刚插入的改动');
    expect(getCount).toBe(1);
    expect(editor.getHTML()).toContain('刚插入的改动');
    expect(caretCellText(editor)).toBe('原始内容刚插入的改动');

    await advance(1000); // 若旧稿覆盖内存导致 dirty 再次为真，这里会出现第二轮 POST 把旧稿写回文件
    expect(posts).toHaveLength(1);
    expect(editor.getHTML()).toContain('刚插入的改动');
  });

  it('外部 reload 拉取途中本地又有新输入，慢返回的结果不覆盖本地改动', async () => {
    vi.useFakeTimers();
    const initialHtml = '<h1>tickets</h1><p>初始内容</p>';
    const staleExternal = '<h1>tickets</h1><p>外部旧稿</p>';
    let getCalls = 0;
    let resolvePendingGet: ((response: Response) => void) | null = null;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init?.method === 'POST') return Response.json({ file: {} });
      if (String(input).includes('oneprd-doc2.json')) {
        getCalls += 1;
        if (getCalls === 1) return Response.json({ articles: [initialHtml], articlePages: ['tickets.html'] });
        return new Promise<Response>(resolve => { resolvePendingGet = resolve; });
      }
      return new Response(null, { status: 404 });
    }) as unknown as typeof fetch);

    const editorRef: { current?: Editor } = {};
    let bumpReload: (updater: (value: number) => number) => void = () => {};
    function DeferredReloadHarness() {
      const [reload, setReload] = useState(0);
      bumpReload = setReload;
      const book = useLinkedDocs('p1', false, reload);
      const article = book.articles?.find(item => item.page === 'tickets.html');
      const { editor, paper } = useDocEditor({
        projectId: 'p1',
        initial: article?.html ?? '',
        onChange: html => book.edit('tickets.html', articleTitle(html, 'tickets'), html),
      });
      useEffect(() => { editorRef.current = editor; }, [editor]);
      return <div ref={paper} />;
    }
    render(<I18nProvider initial="zh-CN"><DeferredReloadHarness /></I18nProvider>);
    await advance(0);
    const editor = editorRef.current!;
    expect(editor.getHTML()).toContain('初始内容');

    act(() => { bumpReload(value => value + 1); });
    await advance(10);
    expect(getCalls).toBe(2);
    expect(resolvePendingGet).toBeTruthy();

    typeAtText(editor, '初始内容', '本地新输入');
    await act(async () => {
      resolvePendingGet!(Response.json({ articles: [staleExternal], articlePages: ['tickets.html'] }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(editor.getHTML()).toContain('初始内容本地新输入');
    expect(editor.getHTML()).not.toContain('外部旧稿');
  });

  it('外部真正改写同一篇文档重灌时，光标仍留在原单元格内而不是表格下方', async () => {
    vi.useFakeTimers();
    const editorRef: { current?: Editor } = {};
    let pushExternal: (html: string) => void = () => {};
    function ExternalTableHarness() {
      const book = useLinkedDocs('p1');
      const article = book.articles?.find(item => item.page === 'tickets.html');
      const [external, setExternal] = useState<string | undefined>();
      pushExternal = setExternal;
      const { editor, paper } = useDocEditor({
        projectId: 'p1',
        initial: external ?? article?.html ?? '',
        onChange: html => book.edit('tickets.html', articleTitle(html, 'tickets'), html),
      });
      useEffect(() => { editorRef.current = editor; }, [editor]);
      return <div ref={paper} />;
    }
    stubFiles({
      'oneprd-doc2.json': {
        articles: ['<h1>tickets</h1><table><colgroup><col><col></colgroup><tbody><tr><td><p>第一格原文</p></td><td><p>第二格原文</p></td></tr></tbody></table><p></p>'],
        articlePages: ['tickets.html'],
      },
    });
    render(<I18nProvider initial="zh-CN"><ExternalTableHarness /></I18nProvider>);
    await advance(0);
    const editor = editorRef.current!;

    typeAtText(editor, '第一格原文', 'x');
    expect(caretCellText(editor)).toBe('第一格原文x');

    // 外部进程改写了同一篇文档的另一格（先落盘保存语义：用户当前未在输入，但焦点在编辑器内）。
    act(() => { pushExternal('<h1>tickets</h1><table><colgroup><col><col></colgroup><tbody><tr><td><p>第一格原文</p></td><td><p>第二格被外部改写了</p></td></tr></tbody></table><p></p>'); });
    expect(editor.getHTML()).toContain('第二格被外部改写了');
    expect(caretCellText(editor)).not.toBeNull();
  });
});

describe('cleanDoc 表格样式', () => {
  it('保留表格/列/单元格的宽度与对齐，剥掉危险样式', () => {
    const html = '<table style="min-width: 100px;"><colgroup><col style="width: 120px;"></colgroup>'
      + '<tbody><tr><td style="text-align: center; min-width: 60px; position: fixed; background: url(javascript:alert(1));">x</td>'
      + '<td style="width: expression(alert(1))"><script>alert(1)</script>y</td></tr></tbody></table>';
    const cleaned = cleanDoc(html);
    expect(cleaned).toContain('<table style="min-width: 100px;">');
    expect(cleaned).toContain('<col style="width: 120px;">');
    expect(cleaned).toContain('text-align: center;');
    expect(cleaned).toContain('min-width: 60px;');
    expect(cleaned).not.toContain('expression');
    expect(cleaned).not.toContain('javascript');
    expect(cleaned).not.toContain('position');
    expect(cleaned).not.toContain('<script');
    expect(cleanDoc(cleaned)).toBe(cleaned);
  });
});
