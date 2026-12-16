import type { Editor } from '@tiptap/core';
import { AlignCenter, AlignLeft, AlignRight, Bold, Code, Highlighter, ImagePlus, Italic, Link2, List, ListChecks, ListOrdered, Maximize2, MessageSquare, Minus, Quote, Redo2, Search, Sparkles, Strikethrough, Table2, Underline, Undo2, X, type LucideIcon } from 'lucide-react';
import { useEffect, useReducer, useRef, useState } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { uploadProjectFile } from '../providers/registry';

type Props = {
  editor: Editor; projectId: string; editing: boolean; title: string;
  wide: boolean; onWide: () => void;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
};

export function DocToolbar({ editor, projectId, editing, title, wide, onWide, onSend }: Props) {
  const { workspaceContext } = useProjectCollabContext();
  const [, refresh] = useReducer(count => count + 1, 0);
  const [panel, setPanel] = useState('');
  const [message, setMessage] = useState('');
  const [size, setSize] = useState({ rows: 3, cols: 3 });
  const media = useRef<HTMLInputElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const update = () => refresh();
    editor.on('transaction', update);
    return () => { editor.off('transaction', update); };
  }, [editor]);
  useEffect(() => {
    setPanel('');
    const close = (event: PointerEvent) => {
      if (!toolbar.current?.contains(event.target as HTMLElement)) setPanel('');
    };
    const shortcut = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setPanel('');
      if ((event.ctrlKey || event.metaKey) && event.key === 'f' && editor.isFocused) {
        event.preventDefault();
        setPanel('查找');
      }
    };
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', shortcut);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', shortcut);
    };
  }, [editing, editor]);

  const { from, to } = editor.state.selection;
  const selected = editor.state.doc.textBetween(from, to, '\n');
  const table = editor.isActive('table');
  const heading = editor.getAttributes('heading').level ?? 0;
  const note = editor.getAttributes('note')['data-note'];
  const link = editor.getAttributes('link').href;
  const run = () => editor.chain().focus();
  function tool(label: string, Icon: LucideIcon, action: () => unknown, active?: boolean, disabled = false) {
    return <button type="button" className="oneprd-icon" title={label} aria-label={label} aria-pressed={active} disabled={disabled}
      onMouseDown={event => event.preventDefault()} onClick={() => { setMessage(''); setPanel(''); action(); }}><Icon size={16} /></button>;
  }
  function toggle(label: string) {
    setPanel(panel === label ? '' : label);
  }
  async function upload(file: File) {
    setMessage('上传中…');
    const saved = await uploadProjectFile(projectId, file, 'doc2-' + crypto.randomUUID() + '-' + file.name, workspaceContext);
    if (editor.isDestroyed || !editor.isEditable) return;
    if (!saved) return setMessage('上传失败，请重试');
    const type = file.type.startsWith('video/') ? 'video' : 'image';
    run().insertContent({ type, attrs: { 'data-file': saved.name, alt: file.name } }).run();
    setMessage('');
  }
  async function submit(form: HTMLFormElement) {
    const value = String(new FormData(form).get('value')).trim();
    if (!value) return;
    if (panel === '链接') {
      if (!/^(https?:\/\/|mailto:)/i.test(value)) return setMessage('请输入 http、https 或 mailto 链接');
      const chain = run().extendMarkRange('link');
      if (from === to && !link) chain.insertContent({ type: 'text', text: value, marks: [{ type: 'link', attrs: { href: value } }] }).run();
      else chain.setLink({ href: value }).run();
    }
    if (panel === '批注') run().extendMarkRange('note').setMark('note', { 'data-note': value }).run();
    if (panel === '问 AI' && onSend) {
      const ok = await onSend(['文档2《' + title + '》', selected ? '选中内容：' + selected : editor.getText(), value].join('\n\n'), true);
      if (!ok) return setMessage('放入对话失败，请重试');
      setMessage('已放入当前对话草稿');
    }
    if (panel === '查找') {
      const hits: number[] = [];
      editor.state.doc.descendants((node, pos) => {
        if (!node.text) return;
        for (let offset = node.text.indexOf(value); offset >= 0; offset = node.text.indexOf(value, offset + value.length)) hits.push(pos + offset);
      });
      const start = hits.find(pos => pos >= to) ?? hits[0];
      if (start === undefined) return setMessage('无匹配结果');
      setMessage((hits.indexOf(start) + 1) + ' / ' + hits.length);
      run().setTextSelection({ from: start, to: start + value.length }).scrollIntoView().run();
      return;
    }
    setPanel('');
  }

  return <div className="doc-tools" ref={toolbar}>
    <div className="doc-row" role="toolbar" aria-label="文档工具">
      {editing && <>
        {tool('撤销', Undo2, () => run().undo().run(), undefined, !editor.can().undo())}
        {tool('重做', Redo2, () => run().redo().run(), undefined, !editor.can().redo())}
        <select className="oneprd-button" aria-label="段落样式" value={heading} onChange={event => {
          const level = Number(event.target.value) as 1 | 2 | 3;
          if (level) run().setHeading({ level }).run();
          else run().setParagraph().run();
        }}>
          {['正文', '标题 1', '标题 2', '标题 3'].map((label, index) => <option key={label} value={index}>{label}</option>)}
        </select>
        {tool('加粗', Bold, () => run().toggleBold().run(), editor.isActive('bold'))}
        {tool('斜体', Italic, () => run().toggleItalic().run(), editor.isActive('italic'))}
        {tool('下划线', Underline, () => run().toggleUnderline().run(), editor.isActive('underline'))}
        {tool('删除线', Strikethrough, () => run().toggleStrike().run(), editor.isActive('strike'))}
        {tool('高亮', Highlighter, () => run().toggleHighlight().run(), editor.isActive('highlight'))}
        <i />
        {tool('左对齐', AlignLeft, () => run().setTextAlign('left').run(), editor.isActive({ textAlign: 'left' }))}
        {tool('居中', AlignCenter, () => run().setTextAlign('center').run(), editor.isActive({ textAlign: 'center' }))}
        {tool('右对齐', AlignRight, () => run().setTextAlign('right').run(), editor.isActive({ textAlign: 'right' }))}
        <i />
        {tool('项目列表', List, () => run().toggleBulletList().run(), editor.isActive('bulletList'))}
        {tool('编号列表', ListOrdered, () => run().toggleOrderedList().run(), editor.isActive('orderedList'))}
        {tool('任务清单', ListChecks, () => run().toggleTaskList().run(), editor.isActive('taskList'))}
        {tool('引用', Quote, () => run().toggleBlockquote().run(), editor.isActive('blockquote'))}
        {tool('代码块', Code, () => run().toggleCodeBlock().run(), editor.isActive('codeBlock'))}
        {tool('分隔线', Minus, () => run().setHorizontalRule().run())}
        <i />
        <button type="button" className="oneprd-button" aria-label="插入表格" aria-expanded={panel === '表格'}
          onMouseDown={event => event.preventDefault()} onClick={() => toggle('表格')}><Table2 size={15} />表格</button>
        {tool('插入图片或视频', ImagePlus, () => media.current?.click())}
        <input hidden type="file" accept="image/*,video/*" ref={media} onChange={event => {
          const file = event.target.files?.[0];
          if (file) void upload(file);
          event.target.value = '';
        }} />
        {tool('链接', Link2, () => toggle('链接'), !!link)}
        {tool('批注', MessageSquare, () => toggle('批注'), !!note, !selected && !note)}
      </>}
      {tool('查找和替换', Search, () => toggle('查找'), panel === '查找')}
      {tool('宽版正文', Maximize2, onWide, wide)}
      {onSend && <button type="button" className="oneprd-button" title="将选中文字或本文放入当前对话草稿" onClick={() => toggle('问 AI')}><Sparkles size={14} />问 AI</button>}
      <small>{editor.getText().replace(/\s/g, '').length} 字</small>
      {message && <button type="button" className="oneprd-link" onClick={() => setMessage('')}>{message}</button>}
    </div>
    {editing && table && <div className="doc-row doc-table-row" role="toolbar" aria-label="表格工具">
      <Table2 size={15} />
      <button type="button" onClick={() => run().addRowBefore().run()}>上方插行</button>
      <button type="button" onClick={() => run().addRowAfter().run()}>下方插行</button>
      <button type="button" onClick={() => run().addColumnBefore().run()}>左侧插列</button>
      <button type="button" onClick={() => run().addColumnAfter().run()}>右侧插列</button>
      <i />
      <button type="button" aria-pressed={editor.isActive('tableHeader')} onClick={() => run().toggleHeaderRow().run()}>表头行</button>
      <button type="button" disabled={!editor.can().mergeCells()} onClick={() => run().mergeCells().run()}>合并单元格</button>
      <button type="button" disabled={!editor.can().splitCell()} onClick={() => run().splitCell().run()}>拆分单元格</button>
      <i />
      <button type="button" onClick={() => run().deleteRow().run()}>删除行</button>
      <button type="button" onClick={() => run().deleteColumn().run()}>删除列</button>
      <button type="button" onClick={() => run().deleteTable().run()}>删除表格</button>
    </div>}
    {editing && panel === '表格' && <div className="doc-grid" role="dialog" aria-label="选择表格尺寸">
      <strong>{size.rows} 行 × {size.cols} 列</strong>
      {Array.from({ length: 80 }, (_, index) => {
        const rows = Math.floor(index / 10) + 1;
        const cols = index % 10 + 1;
        return <button key={index} type="button" aria-label={rows + ' 行 ' + cols + ' 列'}
          className={rows <= size.rows && cols <= size.cols ? 'chosen' : ''}
          onFocus={() => setSize({ rows, cols })} onMouseEnter={() => setSize({ rows, cols })}
          onClick={() => { run().insertTable({ rows, cols, withHeaderRow: true }).run(); setPanel(''); }} />;
      })}
    </div>}
    {panel && panel !== '表格' && <form className="doc-row doc-form" key={panel} onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
      <input autoFocus className="oneprd-input" aria-label={panel} name="value" required
        defaultValue={panel === '链接' ? link : panel === '批注' ? note : panel === '查找' ? selected : ''}
        placeholder={panel === '问 AI' ? selected ? '针对选中文字提问…' : '针对本文提问…' : panel === '链接' ? 'https://…' : panel} />
      <button type="submit" className="oneprd-button">{panel === '查找' ? '查找下一个' : panel === '问 AI' ? '放入对话' : '确定'}</button>
      {panel === '查找' && editing && <>
        <input className="oneprd-input" name="replacement" aria-label="替换为" placeholder="替换为" />
        <button type="button" className="oneprd-button" disabled={!selected} onClick={event => {
          const fields = new FormData(event.currentTarget.form!);
          if (selected !== fields.get('value')) return setMessage('请先查找');
          const replacement = String(fields.get('replacement'));
          if (replacement) run().insertContent({ type: 'text', text: replacement }).run();
          else run().deleteSelection().run();
        }}>替换</button>
      </>}
      {editing && ((panel === '链接' && link) || (panel === '批注' && note)) && <button type="button" className="oneprd-button" onClick={() => {
        if (panel === '链接') run().extendMarkRange('link').unsetLink().run();
        else run().extendMarkRange('note').unsetMark('note').run();
        setPanel('');
      }}>移除{panel}</button>}
      {tool('关闭', X, () => setPanel(''))}
    </form>}
  </div>;
}
