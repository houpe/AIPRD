import { MousePointer2, PanelRight, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { projectRawUrl, writeProjectTextFile } from '../providers/registry';
import { cleanDoc } from './docContent';
import { DocFootnotes, articleTitle, readFootnotes, useDocEditor } from './DocEditor';
import { DocToolbar } from './DocToolbar';
import { PrototypePane, type Target } from './PrototypePane';
import { useAutosave } from './useAutosave';
import './LinkedDoc.css';

const docFile = 'oneprd-doc2.json';
const templateSections = ['页面目标', '交互说明', '业务规则', '异常处理', '验收标准', '待确认'];

export type LinkedArticle = { html: string; title: string; page: string };
export type LinkedDocs = ReturnType<typeof useLinkedDocs>;
type PageRef = { path: string; title: string };

function pageTemplate(title: string) {
  const root = document.createElement('div');
  const heading = document.createElement('h1');
  heading.textContent = title;
  root.append(heading);
  for (const label of templateSections) {
    const subheading = document.createElement('h2');
    subheading.textContent = label;
    const paragraph = document.createElement('p');
    paragraph.append(document.createElement('br'));
    root.append(subheading, paragraph);
  }
  return root.innerHTML;
}

export async function readLinkedDocs(url: string, signal?: AbortSignal): Promise<LinkedArticle[]> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (!Array.isArray(data?.articles) || !Array.isArray(data?.articlePages)
    || data.articles.length !== data.articlePages.length
    || !data.articles.every((html: unknown) => typeof html === 'string')
    || !data.articlePages.every((page: unknown) => typeof page === 'string' && !!page)) throw new Error();
  const seen = new Set<string>();
  const articles: LinkedArticle[] = [];
  data.articles.forEach((raw: string, index: number) => {
    const page = data.articlePages[index] as string;
    if (seen.has(page)) return;
    seen.add(page);
    const html = cleanDoc(raw);
    articles.push({ html, title: articleTitle(html), page });
  });
  return articles;
}

export function useLinkedDocs(projectId: string, readOnly = false, reload = 0) {
  const { workspaceContext } = useProjectCollabContext();
  const url = projectRawUrl(projectId, docFile, workspaceContext);
  const [articles, setArticles] = useState<LinkedArticle[]>();
  const [saved, setSaved] = useState<LinkedArticle[]>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const writable = !readOnly && saved !== undefined;
  const dirty = !!articles && !!saved && articles !== saved;
  const { saving, flush } = useAutosave(docFile, articles, dirty, save);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    void readLinkedDocs(url, controller.signal).then(items => {
      if (controller.signal.aborted) return;
      setArticles(items);
      setSaved(items);
    }).catch(() => {
      if (!controller.signal.aborted) setError('读取失败，请重新打开文档');
    });
    return () => controller.abort();
  }, [url, reload, attempt]);

  async function save(value?: LinkedArticle[]) {
    if (!value || readOnly) return false;
    const clean = value.map(item => {
      const html = cleanDoc(item.html);
      return { ...item, html, title: articleTitle(html, item.title) };
    });
    const ok = await writeProjectTextFile(projectId, docFile, JSON.stringify({
      articles: clean.map(item => item.html),
      articlePages: clean.map(item => item.page),
    }), undefined, workspaceContext);
    if (!ok) {
      setError('保存失败');
      return false;
    }
    setError('');
    setSaved(clean);
    setArticles(current => current === value ? clean : current);
    return true;
  }

  const edit = useCallback((page: string, title: string, html: string) => {
    setError('');
    setArticles(current => {
      if (!current) return current;
      if (current.some(item => item.page === page)) {
        return current.map(item => item.page === page ? { html, title, page } : item);
      }
      return [...current, { html, title, page }];
    });
  }, []);

  const remove = useCallback((page: string) => {
    setError('');
    setArticles(current => current?.filter(item => item.page !== page));
  }, []);

  const relink = useCallback((page: string, nextPage: string) => {
    if (!writable || !articles?.some(item => item.page === page)) return false;
    if (articles.some(item => item.page === nextPage)) {
      setError('该页面已经有功能说明');
      return false;
    }
    setError('');
    setArticles(current => current?.map(item => item.page === page ? { ...item, page: nextPage } : item));
    return true;
  }, [articles, writable]);

  const retry = useCallback(() => {
    if (saved === undefined) setAttempt(count => count + 1);
    else void flush();
  }, [flush, saved]);

  return {
    articles,
    saved,
    error,
    writable,
    dirty,
    saving,
    loading: articles === undefined && !error,
    flush,
    edit,
    remove,
    relink,
    retry,
  };
}

export function LinkedDoc({ projectId, page, orphan, notes, available, book, onSend, onRelink, onRemoved, children }: {
  projectId: string;
  page: PageRef;
  orphan?: boolean;
  notes?: boolean;
  available: PageRef[];
  book: LinkedDocs;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
  onRelink?: (page: string) => void;
  onRemoved?: () => void;
  children?: ReactNode;
}) {
  const article = book.articles?.find(item => item.page === page.path);
  const title = article?.title || page.title;
  const [reading, setReading] = useState(false);
  const [preview, setPreview] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [wide, setWide] = useState(false);
  const [picking, setPicking] = useState(false);
  const [relinkPage, setRelinkPage] = useState('');
  const [target, setTarget] = useState<Target>({ path: page.path, anchor: '', label: '' });
  const pageRef = useRef(page);
  const change = useRef(book.edit);
  pageRef.current = page;
  change.current = book.edit;
  const writable = book.writable;
  const editing = writable && !reading;
  const choices = available.filter(item => !orphan || item.path === page.path
    || !book.articles?.some(entry => entry.page === item.path));
  const { editor, footnotes, paper } = useDocEditor({
    projectId,
    initial: article?.html || pageTemplate(page.title),
    onChange: html => {
      const nextTitle = articleTitle(html, pageRef.current.title);
      change.current(pageRef.current.path, nextTitle, html);
    },
  });

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(editing, false);
  }, [editor, editing]);

  function relinkCurrent() {
    if (!relinkPage || !book.relink(page.path, relinkPage)) return;
    setRelinkPage('');
    onRelink?.(relinkPage);
  }

  const status = book.error || (book.loading ? '读取中…' : !writable ? '只读'
    : book.saving || book.dirty ? '保存中…' : article ? '已自动保存' : '自动保存');
  return <section className="linked-doc" aria-label={page.title + ' · 功能说明'}>
    <header>
      <strong className="linked-title" title={title}>{title}</strong>
      {orphan && <span className="linked-orphan-badge">已解绑页面</span>}
      {writable && <select className="oneprd-button" aria-label="文档模式" value={reading ? 'read' : 'edit'}
        onChange={event => { setReading(event.target.value === 'read'); setPicking(false); }}>
        <option value="edit">编辑</option><option value="read">阅读</option>
      </select>}
      <select className="oneprd-button" aria-label="文档缩放" value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        {[75, 90, 100, 110, 125, 150, 200].map(value => <option key={value} value={value}>{value}%</option>)}
      </select>
      <small role="status">{status}</small>
      {book.error && <button type="button" className="oneprd-link" onClick={book.retry}>重试</button>}
      {!orphan && <div className="linked-controls">
        {editing && <button type="button" className="oneprd-button" title="在右侧点选控件，插入正文光标处"
          aria-pressed={picking} onClick={() => { setPreview(true); setPicking(!picking); }}><MousePointer2 size={14} />{picking ? '取消点选' : '插入控件'}</button>}
        <button type="button" className="oneprd-icon" title={preview ? '收起原型' : '显示原型'} aria-label="原型预览"
          aria-pressed={preview} onClick={() => { setPreview(!preview); setPicking(false); }}><PanelRight size={16} /></button>
      </div>}
    </header>
    {orphan && <div className="linked-orphan" role="region" aria-label="重新关联页面">
      <span>原关联页面已移除</span>
      <select className="oneprd-button" aria-label="重新关联页面" value={relinkPage} onChange={event => setRelinkPage(event.target.value)}>
        <option value="">选择页面</option>
        {choices.map(item => <option key={item.path} value={item.path}>{item.title}</option>)}
      </select>
      <button type="button" className="oneprd-button oneprd-button--primary" disabled={!relinkPage || book.saving} onClick={relinkCurrent}>重新关联</button>
      <button type="button" className="oneprd-button" disabled={!writable || book.saving}
        onClick={() => { book.remove(page.path); onRemoved?.(); }}>移除文档</button>
    </div>}
    {editor && !editor.isDestroyed && <DocToolbar key={page.path} editor={editor} projectId={projectId} editing={editing}
      title={title} wide={wide} onWide={() => setWide(!wide)} onSend={onSend} />}
    <div className="linked-body">
      <div className={wide ? 'linked-paper is-wide' : 'linked-paper'} style={{ '--doc-zoom': zoom / 100 } as React.CSSProperties}>
        {notes && <details className="linked-notes">
          <summary>来自需求标注</summary>
          <div className="linked-notes__body">{children}</div>
        </details>}
        <div ref={paper} onClick={event => {
          const chip = (event.target as Element).closest('button');
          if (!chip?.dataset.page || !chip.dataset.anchor || chip.dataset.page !== page.path) return;
          setPicking(false);
          setPreview(true);
          setTarget({ path: page.path, anchor: chip.dataset.anchor, label: chip.innerText || chip.textContent || chip.dataset.anchor });
        }} />
        <DocFootnotes footnotes={footnotes} />
      </div>
      {!orphan && preview && <aside>
        <div className="linked-caption">
          <span>{picking ? '点击下方控件，插入正文' : target.label ? '已关联 · ' + target.label : '页面原型 · ' + page.title}</span>
          <button type="button" className="oneprd-icon" aria-label="关闭页面原型" title="关闭页面原型"
            onClick={() => { setPreview(false); setPicking(false); }}><X size={14} /></button>
        </div>
        <PrototypePane key={page.path} projectId={projectId} target={target.path ? target : { ...target, path: page.path }}
          picking={picking && editing} highlight={target.anchor} onEdit={item => {
            setPicking(false);
            if (!item || !editing || !editor) return;
            const label = item.rect?.label || item.anchor;
            editor.chain().focus().insertContent([
              { type: 'control', attrs: { 'data-page': page.path, 'data-anchor': item.anchor, label } },
              { type: 'text', text: ' ' },
            ]).run();
            setTarget({ path: page.path, anchor: item.anchor, label });
          }} />
      </aside>}
    </div>
  </section>;
}
