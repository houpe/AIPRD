import { getMarkRange, type Editor } from '@tiptap/core';
import { AlignCenter, AlignLeft, AlignRight, Bold, Code, Highlighter, ImagePlus, Italic, Link2, List, ListChecks, ListOrdered, Maximize2, MessageSquare, Minus, Quote, Redo2, Search, Sparkles, Strikethrough, Table2, Underline, Undo2, Workflow, X, type LucideIcon } from 'lucide-react';
import { useEffect, useReducer, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useProjectCollabContext } from '../collab/collab-context';
import { uploadProjectFile } from '../providers/registry';
import { defaultFlow } from './DocFlowchart';

type Props = {
  editor: Editor; projectId: string; editing: boolean; title: string;
  wide: boolean; onWide: () => void;
  zoom: number; onZoom: (zoom: number) => void;
  inline?: boolean;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
  onPolish?: () => Promise<boolean>;
};

export function DocToolbar({ editor, projectId, editing, title, wide, onWide, zoom, onZoom, inline, onSend, onPolish }: Props) {
  const { workspaceContext } = useProjectCollabContext();
  const [, refresh] = useReducer(count => count + 1, 0);
  const [panel, setPanel] = useState('');
  const [message, setMessage] = useState('');
  const [size, setSize] = useState({ rows: 3, cols: 3 });
  const [tablePos, setTablePos] = useState<{ x: number; y: number }>();
  const [polishBusy, setPolishBusy] = useState(false);
  const media = useRef<HTMLInputElement>(null);
  const toolbar = useRef<HTMLDivElement>(null);
  const tableBar = useRef<HTMLDivElement>(null);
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

  const { from, to, $from } = editor.state.selection;
  const selected = editor.state.doc.textBetween(from, to, '\n');
  const table = editor.isActive('table');
  useEffect(() => { if (!table) setTablePos(undefined); }, [table]);
  const heading = editor.getAttributes('heading').level ?? 0;
  const note = editor.getAttributes('note')['data-note'];
  const link = editor.getAttributes('link').href;
  const suggestion = editor.getAttributes('suggestion')['data-suggestion'];
  const range = suggestion && getMarkRange($from, editor.schema.marks.suggestion!, { 'data-suggestion': suggestion });
  const footnote = editor.getAttributes('footnote')['data-footnote'];
  const entries: { label: string; from: number; to: number }[] = [];
  if (panel === '审阅' || panel === '大纲') editor.state.doc.descendants((node, pos) => {
    if (panel === '大纲') {
      if (node.type.name === 'heading') entries.push({ label: 'H' + node.attrs.level + '  ' + node.textContent, from: pos + 1, to: pos + 1 });
      return;
    }
    for (const mark of node.marks) {
      const name = mark.type.name;
      if (name !== 'note' && name !== 'suggestion') continue;
      const bounds = getMarkRange(editor.state.doc.resolve(pos), mark.type, mark.attrs);
      if (!bounds || bounds.from !== pos) continue;
      const label = (name === 'note' ? '批注 · ' : '建议 · ') + mark.attrs['data-' + name];
      entries.push({ label, ...bounds });
    }
  });
  const canSuggest = selected && editor.state.selection.$from.sameParent(editor.state.selection.$to)
    && selected.length === to - from && !editor.isActive('codeBlock');
  const run = () => editor.chain().focus();
  function startTableDrag(event: React.PointerEvent<HTMLSpanElement>) {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const bar = tableBar.current;
    const host = bar?.offsetParent as HTMLElement | null;
    if (!bar || !host) return;
    handle.setPointerCapture(pointerId);
    const hostBox = host.getBoundingClientRect();
    const barBox = bar.getBoundingClientRect();
    const start = { x: barBox.left - hostBox.left, y: barBox.top - hostBox.top, px: event.clientX, py: event.clientY };
    const maxX = Math.max(0, host.clientWidth - bar.offsetWidth);
    const maxY = Math.max(0, Math.min(host.clientHeight, window.innerHeight - hostBox.top) - bar.offsetHeight);
    const move = (next: PointerEvent) => setTablePos({
      x: Math.min(Math.max(start.x + next.clientX - start.px, 0), maxX),
      y: Math.min(Math.max(start.y + next.clientY - start.py, 0), maxY),
    });
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      window.removeEventListener('pointercancel', stop);
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
    };
    document.body.style.cursor = 'grabbing';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
    window.addEventListener('pointercancel', stop);
  }
  function tool(label: string, Icon: LucideIcon, action: () => unknown, active?: boolean, disabled = false) {
    return <button type="button" className="oneprd-icon" title={label} aria-label={label} aria-pressed={active} disabled={disabled}
      onMouseDown={event => event.preventDefault()} onClick={() => { setMessage(''); setPanel(''); action(); }}><Icon size={16} /></button>;
  }
  function toggle(label: string) {
    setMessage('');
    setPanel(panel === label ? '' : label);
  }
  function printArticle() {
    const copy = editor.view.dom.cloneNode(true) as HTMLElement;
    copy.className = 'linked-editor doc-print';
    copy.removeAttribute('contenteditable');
    const notes = editor.view.dom.closest('.linked-paper')?.querySelector('.doc-footnotes');
    if (notes) copy.append(notes.cloneNode(true));
    copy.querySelectorAll('select').forEach((select, index) => {
      select.replaceWith(editor.view.dom.querySelectorAll('select')[index]!.value);
    });
    document.body.append(copy);
    window.addEventListener('afterprint', () => copy.remove(), { once: true });
    window.print();
    setPanel('');
  }
  function insertFlowchart() {
    setMessage('');
    setPanel('');
    run().insertContent({ type: 'flowchart', attrs: { 'data-flow': JSON.stringify(defaultFlow()) } }).run();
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
    if (panel === '日期') run().insertContent(value).run();
    if (panel === '脚注') {
      const attrs = { 'data-footnote': value };
      if (footnote) run().updateAttributes('footnote', attrs).run();
      else run().setTextSelection(to).insertContent({ type: 'footnote', attrs }).run();
    }
    if (panel === '下拉选项') {
      const options = value.split(/[，,|]/).map(text => text.trim()).filter(Boolean);
      if (options.length < 2) return setMessage('请用逗号分隔至少两个选项');
      run().insertContent({ type: 'choice', attrs: { 'data-choices': options.join('|'), value: options[0] } }).run();
    }
    if (panel === '链接') {
      if (!/^(https?:\/\/|mailto:)/i.test(value)) return setMessage('请输入 http、https 或 mailto 链接');
      const chain = run().extendMarkRange('link');
      if (from === to && !link) chain.insertContent({ type: 'text', text: value, marks: [{ type: 'link', attrs: { href: value } }] }).run();
      else chain.setLink({ href: value }).run();
    }
    if (panel === '批注') run().extendMarkRange('note').setMark('note', { 'data-note': value }).run();
    if (panel === '修改建议' && canSuggest) run().setMark('suggestion', { 'data-suggestion': value }).run();
    if (panel === '问 AI' && onSend) {
      const ok = await onSend(['PRD 文档《' + title + '》', selected ? '选中内容：' + selected : editor.getText(), value].join('\n\n'), true);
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

  async function polishDoc() {
    if (!onPolish || polishBusy) return;
    setPolishBusy(true);
    setMessage('');
    try {
      const ok = await onPolish();
      setMessage(ok ? '已发送 AI 润色任务' : '发送失败，请重试');
    } catch {
      setMessage('发送失败，请重试');
    } finally {
      setPolishBusy(false);
    }
  }

  const tableHost = editor.view.dom.closest('.linked-body');
  const tableBarNode = editing && table && !panel && <div ref={tableBar} className="doc-row doc-table-row doc-table-float" role="toolbar" aria-label="表格工具"
    style={tablePos ? { left: tablePos.x, top: tablePos.y, right: 'auto' } : undefined}>
    <span className="doc-drag-handle" title="拖动移动表格工具" onMouseDown={event => event.preventDefault()} onPointerDown={startTableDrag}><Table2 size={15} /></span>
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => run().addRowBefore().run()}>上方插行</button>
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => run().addRowAfter().run()}>下方插行</button>
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => run().addColumnBefore().run()}>左侧插列</button>
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => run().addColumnAfter().run()}>右侧插列</button>
    <i />
    <button type="button" aria-pressed={editor.isActive('tableHeader')} onMouseDown={event => event.preventDefault()} onClick={() => run().toggleHeaderRow().run()}>表头行</button>
    <button type="button" disabled={!editor.can().mergeCells()} onMouseDown={event => event.preventDefault()} onClick={() => run().mergeCells().run()}>合并单元格</button>
    <button type="button" disabled={!editor.can().splitCell()} onMouseDown={event => event.preventDefault()} onClick={() => run().splitCell().run()}>拆分单元格</button>
    <i />
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => run().deleteRow().run()}>删除行</button>
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => run().deleteColumn().run()}>删除列</button>
    <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => run().deleteTable().run()}>删除表格</button>
  </div>;
  return <div className={inline ? 'doc-tools doc-tools--inline' : 'doc-tools'} ref={toolbar} data-expanded={panel === '更多'}>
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
        <div className="doc-secondary">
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
        </div>
        <i />
        <button type="button" className="oneprd-button" aria-label="插入表格" aria-expanded={panel === '表格'}
          onMouseDown={event => event.preventDefault()} onClick={() => toggle('表格')}><Table2 size={15} />表格</button>
        <button type="button" className="oneprd-button" aria-label="插入流程图" title="在光标处插入可编辑流程图"
          onMouseDown={event => event.preventDefault()} onClick={insertFlowchart}><Workflow size={15} />流程图</button>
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
      {editing && onPolish && <button type="button" className="oneprd-button" title="让 AI 自动完善当前页控件说明"
        disabled={polishBusy} onMouseDown={event => event.preventDefault()} onClick={() => void polishDoc()}>
        <Sparkles size={14} />{polishBusy ? '润色中…' : 'AI 润色'}
      </button>}
      <button type="button" className="oneprd-button" aria-expanded={panel === '更多'} onClick={() => toggle('更多')}>更多</button>
      <select className="oneprd-button" aria-label="文档缩放" value={zoom} onChange={event => onZoom(Number(event.target.value))}>
        {[75, 90, 100, 110, 125, 150, 200].map(value => <option key={value} value={value}>{value}%</option>)}
      </select>
      <small>{editor.getText().replace(/\s/g, '').length} 字</small>
      {message && <button type="button" className="oneprd-link" onClick={() => setMessage('')}>{message}</button>}
    </div>
    {panel === '更多' && <div className="doc-row doc-table-row">
      {editing && <>
        <button type="button" onClick={() => toggle('日期')}>插入日期</button>
        <button type="button" onClick={() => toggle('脚注')}>{footnote ? '编辑脚注' : '插入脚注'}</button>
        <button type="button" onClick={() => toggle('下拉选项')}>插入下拉选项</button>
        <button type="button" disabled={!canSuggest} title="选中一段文字后提出替换建议" onClick={() => toggle('修改建议')}>修改建议</button>
        <button type="button" onClick={() => { run().unsetAllMarks().clearNodes().run(); setPanel(''); }}>清除格式</button>
      </>}
      <button type="button" onClick={() => toggle('大纲')}>文档大纲</button>
      <button type="button" onClick={() => toggle('审阅')}>审阅列表</button>
      <button type="button" onClick={() => editor.view.dom.classList.toggle('doc-serif')}>切换衬线字体</button>
      <button type="button" onClick={printArticle}>打印本文</button>
    </div>}
    {(panel === '审阅' || panel === '大纲') && <div className="doc-row doc-index" aria-label={panel}>
      {entries.length === 0 && <span>{panel === '审阅' ? '暂无批注或建议' : '暂无标题'}</span>}
      {entries.map(entry => <button type="button" className="oneprd-link" key={entry.from + entry.label} onClick={() => {
        run().setTextSelection({ from: entry.from, to: entry.to }).scrollIntoView().run();
        setPanel('');
      }}>{entry.label}</button>)}
    </div>}
    {editing && range && to <= range.to && !panel && <div className="doc-row doc-review">
      <span>建议改为「{suggestion}」</span>
      <button type="button" className="oneprd-button" onClick={() => run().setTextSelection(range).unsetMark('suggestion')
        .insertContent({ type: 'text', text: suggestion }).run()}>采纳</button>
      <button type="button" className="oneprd-button" onClick={() => run().setTextSelection(range).unsetMark('suggestion').run()}>拒绝</button>
    </div>}
    {tableBarNode && (tableHost ? createPortal(tableBarNode, tableHost) : tableBarNode)}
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
    {panel && panel !== '表格' && panel !== '更多' && <form className="doc-row doc-form" key={panel} onSubmit={event => { event.preventDefault(); void submit(event.currentTarget); }}>
      <input autoFocus className="oneprd-input" aria-label={panel} name="value" required type={panel === '日期' ? 'date' : 'text'}
        defaultValue={panel === '链接' ? link : panel === '脚注' ? footnote : panel === '批注' ? note : panel === '查找' || panel === '修改建议' ? selected : panel === '下拉选项' ? '待确认，进行中，已完成' : ''}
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
