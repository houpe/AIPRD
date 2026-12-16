import { Editor } from '@tiptap/core';
import { MousePointer2, PanelRight, Plus } from 'lucide-react';
import { cleanDoc, docExtensions } from './docContent';
import { DocToolbar } from './DocToolbar';
import { useEffect, useRef, useState } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { projectRawUrl, writeProjectTextFile } from '../providers/registry';
import { PrototypePane, type Target } from './PrototypePane';
import { chapters, labels, presets } from './ProjectDraft';
import { useAutosave } from './useAutosave';
import './LinkedDoc.css';

const docFile = 'oneprd-doc2.json';
type Article = { html: string; title: string };


function articleFrom(node: HTMLElement): Article {
  const title = (node.querySelector('h1') ?? node).textContent?.trim().slice(0, 60) || '未命名文章';
  return { html: node.innerHTML, title };
}

export function LinkedDoc({ projectId, pages, readOnly, onSend }: {
  projectId: string; pages: string[]; readOnly?: boolean;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
}) {
  const { workspaceContext } = useProjectCollabContext();
  const url = projectRawUrl(projectId, docFile, workspaceContext);
  const paper = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor>();
  const [opened, setOpened] = useState<{ html: string; index: number; fresh?: boolean }>();
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [wide, setWide] = useState(false);
  const [articles, setArticles] = useState<Article[]>([]);
  const [saved, setSaved] = useState<Article[]>();
  const [active, setActive] = useState(0);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [picking, setPicking] = useState(false);
  const [target, setTarget] = useState<Target>({ path: pages[0] ?? '', anchor: '', label: '' });
  const path = target.path || pages[0] || '';
  const writable = !readOnly && saved !== undefined;
  const editing = writable && !reading;
  const dirty = writable && articles !== saved;
  const { saving, flush } = useAutosave(docFile, articles, dirty, async draft => {
    const contents = draft.map(item => cleanDoc(item.html));
    const data = contents.length === 1 ? { html: contents[0] } : { articles: contents };
    const ok = await writeProjectTextFile(projectId, docFile, JSON.stringify(data), undefined, workspaceContext);
    if (ok) setSaved(draft);
    setError(ok ? '' : '保存失败');
    return !!ok;
  });
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok && response.status !== 404) throw Error();
      const data = response.ok ? await response.json() : { html: '' };
      const contents = data?.articles ?? [data?.html];
      if (!Array.isArray(contents) || !contents.length || !contents.every(item => typeof item === 'string')) throw Error();
      if (controller.signal.aborted) return;
      const node = document.createElement('div');
      const items = contents.map(html => {
        node.innerHTML = cleanDoc(html);
        return articleFrom(node);
      });
      setOpened({ html: items[0]!.html, index: 0 });
      setActive(0);
      setSaved(items);
      setArticles(items);
    }).catch(() => { if (!controller.signal.aborted) setError('读取失败，请重新打开文档'); });
    return () => controller.abort();
  }, [url]);

  useEffect(() => {
    if (!opened || !paper.current) return;
    const instance = new Editor({
      element: paper.current,
      content: opened.html,
      extensions: docExtensions(name => projectRawUrl(projectId, name, workspaceContext)),
      editorProps: {
        attributes: { class: 'linked-editor', role: 'textbox', 'aria-label': '文档正文', 'aria-multiline': 'true' },
        transformPastedHTML: cleanDoc,
      },
      onUpdate: ({ editor: current }) => {
        const title = current.view.dom.querySelector('h1')?.textContent || current.getText();
        const article = { html: current.getHTML(), title: title.trim().slice(0, 60) || '未命名文章' };
        setArticles(items => items.map((item, index) => index === opened.index ? article : item));
      },
    });
    if (opened.fresh) instance.commands.focus(instance.state.doc.firstChild!.nodeSize + 1);
    setEditor(instance);
    paper.current.scrollTop = 0;
    return () => instance.destroy();
  }, [opened, projectId, workspaceContext]);

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(editing, false);
  }, [editor, editing]);

  function openArticle(index: number, items = articles, fresh = false) {
    setOpened({ html: items[index]!.html, index, fresh });
    setActive(index);
    setPicking(false);
    setCreating(false);
    setTarget({ path, anchor: '', label: '' });
  }

  function createArticle(form: HTMLFormElement) {
    const fields = new FormData(form);
    const template = String(fields.get('template'));
    const node = document.createElement('div');
    const title = document.createElement('h1');
    title.textContent = String(fields.get('title')).trim() || '未命名文章';
    node.append(title);
    const preset = presets[template];
    const sections = preset ? chapters({ template, extras: preset.extras, sections: {} }) : [null];
    for (const key of sections) {
      if (key) {
        const heading = document.createElement('h2');
        heading.textContent = labels[key][0]!;
        node.append(heading);
      }
      const paragraph = document.createElement('p');
      paragraph.append(document.createElement('br'));
      node.append(paragraph);
    }
    const items = articles.length === 1 && !articles[0]!.html ? [] : [...articles];
    items.push(articleFrom(node));
    setArticles(items);
    openArticle(items.length - 1, items, true);
  }


  return <section className="linked-doc" aria-label="文档2">
    <header>
      {articles.length > 0 && <select className="oneprd-button" aria-label="切换文章" value={active}
        onChange={event => openArticle(Number(event.target.value))}>
        {articles.map((article, index) => <option key={index} value={index}>{article.title}</option>)}
      </select>}
      {editing && <button type="button" className="oneprd-button" aria-expanded={creating}
        onClick={() => { setPicking(false); setCreating(!creating); }}><Plus size={14} />新建文章</button>}
      {writable && <select aria-label="文档模式" className="oneprd-button" value={reading ? 'read' : 'edit'}
        onChange={event => { setReading(event.target.value === 'read'); setCreating(false); setPicking(false); }}>
        <option value="edit">编辑</option><option value="read">阅读</option>
      </select>}
      <select className="oneprd-button" aria-label="文档缩放" value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        {[75, 90, 100, 110, 125, 150, 200].map(value => <option key={value} value={value}>{value}%</option>)}
      </select>
      <small role="status">{error || (saved === undefined ? '读取中…' : readOnly ? '只读' : saving || dirty ? '保存中…' : saved[0]?.html ? '已自动保存' : '自动保存')}</small>
      {error && writable && <button type="button" className="oneprd-link" onClick={() => void flush()}>重试</button>}
      {pages.length > 0 && <div className="linked-controls">
        <select className="oneprd-button" aria-label="关联原型" value={path} onChange={event => {
          setTarget({ path: event.target.value, anchor: '', label: '' });
        }}>{pages.map(name => <option key={name} value={name}>{name.replace(/\.html?$/i, '')}</option>)}</select>
        {editing && <button type="button" className="oneprd-button" title="在右侧点选控件，插入正文光标处"
          aria-pressed={picking} onClick={() => { setCreating(false); setPreview(true); setPicking(!picking); }}><MousePointer2 size={14} />{picking ? '取消点选' : '插入控件'}</button>}
        <button type="button" className="oneprd-icon" title={preview ? '收起原型' : '显示原型'} aria-label="原型预览"
          aria-pressed={preview} onClick={() => { setPreview(!preview); setPicking(false); }}><PanelRight size={16} /></button>
      </div>}
    </header>
    {creating && writable && <form className="linked-create" aria-label="新建文章"
      onSubmit={event => { event.preventDefault(); createArticle(event.currentTarget); }}
      onKeyDown={event => { if (event.key === 'Escape') setCreating(false); }}>
      <input autoFocus className="oneprd-input" name="title" aria-label="文章标题" placeholder="输入文章标题" maxLength={60} />
      <select name="template" className="oneprd-button" aria-label="文章模板">
        <option value="">空白文档</option>
        {Object.entries(presets).map(([key, preset]) => <option key={key} value={key}>{preset.names[0]}</option>)}
      </select>
      <button className="oneprd-button oneprd-button--primary" type="submit">创建</button>
      <button className="oneprd-button" type="button" onClick={() => setCreating(false)}>取消</button>
    </form>}
    {editor && !editor.isDestroyed && <DocToolbar key={active} editor={editor} projectId={projectId} editing={editing}
      title={articles[active]?.title ?? ''} wide={wide} onWide={() => setWide(!wide)} onSend={readOnly ? undefined : onSend} />}
    <div className="linked-body">
      <div className={wide ? 'linked-paper is-wide' : 'linked-paper'} style={{ '--doc-zoom': zoom / 100 } as React.CSSProperties}
        ref={paper} onClick={event => {
          const chip = (event.target as Element).closest('button');
          if (!chip?.dataset.page || !chip.dataset.anchor) return;
          setPicking(false);
          setPreview(true);
          setTarget({ path: chip.dataset.page, anchor: chip.dataset.anchor, label: chip.innerText });
        }} />
      {path && preview && <aside>
        <div className="linked-caption">{picking ? '点击下方控件，插入正文' : target.label ? '已关联 · ' + target.label : '原型预览'}</div>
        {pages.includes(path) ? <PrototypePane key={path} projectId={projectId} target={target.path ? target : { ...target, path }}
          picking={picking && editing} highlight={target.anchor} onEdit={item => {
            setPicking(false);
            if (!item || !editing || !editor) return;
            const label = item.rect?.label || item.anchor;
            editor.chain().focus().insertContent([
              { type: 'control', attrs: { 'data-page': path, 'data-anchor': item.anchor, label } },
              { type: 'text', text: ' ' },
            ]).run();
            setTarget({ path, anchor: item.anchor, label });
          }} /> : <p>关联页面已移除</p>}
      </aside>}
    </div>
  </section>;
}
