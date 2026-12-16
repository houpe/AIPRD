import { MousePointer2, PanelRight, X } from 'lucide-react';
import type { Editor } from '@tiptap/core';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { projectRawUrl, writeProjectTextFile } from '../providers/registry';
import { cleanDoc } from './docContent';
import { DocFootnotes, articleTitle, readFootnotes, useDocEditor } from './DocEditor';
import { DocToolbar } from './DocToolbar';
import { oneprdEditorText } from './editor-i18n';
import { PrototypePane, type Target } from './PrototypePane';
import { useAutosave } from './useAutosave';
import './LinkedDoc.css';
import './PreviewCanvas.css';

const docFile = 'oneprd-doc2.json';
const templateSections = ['页面目标', '交互说明', '业务规则', '异常处理', '验收标准', '其他'];

export type LinkedArticle = { html: string; title: string; page: string };
export type LinkedDocs = ReturnType<typeof useLinkedDocs>;
type PageRef = { path: string; title: string };

function pageTemplate(title: string) {
  const root = document.createElement('div');
  const heading = document.createElement('h1');
  heading.textContent = title;
  const table = document.createElement('table');
  const body = document.createElement('tbody');
  const row = document.createElement('tr');
  for (const label of templateSections) {
    const cell = document.createElement('th');
    const paragraph = document.createElement('p');
    paragraph.textContent = label;
    cell.append(paragraph);
    row.append(cell);
  }
  body.append(row);
  table.append(body);
  root.append(heading, table);
  return root.innerHTML;
}

function templateTable(editor: Editor) {
  let found: { pos: number; size: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (found || node.type.name !== 'table' || !node.firstChild) return;
    const labels: string[] = [];
    node.firstChild.forEach(cell => labels.push(cell.textContent.trim()));
    if (labels.length === templateSections.length
      && labels.every((label, index) => label === templateSections[index])) {
      found = { pos, size: node.nodeSize };
    }
  });
  return found;
}

function insertControl(editor: Editor, page: string, item: { anchor: string; label: string }) {
  const table = templateTable(editor);
  const { tableRow, tableCell, paragraph, control } = editor.schema.nodes;
  if (table && tableRow && tableCell && paragraph && control) {
    const cells = templateSections.map((_, index) => tableCell.create(null,
      paragraph.create(null, index === 0 ? control.create({
        'data-page': page, 'data-anchor': item.anchor, label: item.label,
      }) : null)));
    editor.view.dispatch(editor.state.tr.insert(table.pos + table.size - 1, tableRow.create(null, cells)));
    editor.commands.focus();
    return;
  }
  editor.chain().focus().insertContent([
    { type: 'control', attrs: { 'data-page': page, 'data-anchor': item.anchor, label: item.label } },
    { type: 'text', text: ' ' },
  ]).run();
}

/** 老项目没有 articlePages：从正文里第一个控件的 data-page 推出它属于哪个页面。 */
function pageOf(html: string): string {
  const node = document.createElement('div');
  node.innerHTML = html;
  return node.querySelector('[data-page]')?.getAttribute('data-page')?.trim() ?? '';
}

export async function readLinkedDocs(url: string, signal?: AbortSignal): Promise<LinkedArticle[]> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error();
  const data = await response.json();
  // 兼容老格式：{ html } 或只有 { articles }，没有 articlePages。
  const raws: unknown = Array.isArray(data?.articles) ? data.articles
    : typeof data?.html === 'string' ? [data.html] : null;
  if (!Array.isArray(raws) || !raws.every((html: unknown) => typeof html === 'string')) throw new Error();
  const explicit = Array.isArray(data?.articlePages) && data.articlePages.length === raws.length
    && data.articlePages.every((page: unknown) => typeof page === 'string');
  const pages: string[] = explicit ? data.articlePages : raws.map((raw: string) => pageOf(raw));
  const seen = new Set<string>();
  const articles: LinkedArticle[] = [];
  raws.forEach((raw: string, index: number) => {
    const page = pages[index] as string;
    // 老格式可能多篇指向同一页或没有页面，全部保留，免得下次保存把内容写丢。
    if (explicit && seen.has(page)) return;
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
  const { saving, flush, notice } = useAutosave(docFile, articles, dirty, save);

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
    notice,
    loading: articles === undefined && !error,
    flush,
    edit,
    remove,
    relink,
    retry,
  };
}

export function LinkedDoc({ projectId, page, orphan, notes, available, book, projectName, onBack, onReload, onOpenNav,
  onSwitchPage, onSend, onRelink, onRemoved, children }: {
  projectId: string;
  page: PageRef;
  orphan?: boolean;
  notes?: boolean;
  available: PageRef[];
  book: LinkedDocs;
  projectName?: string;
  onBack?: () => void;
  onReload?: () => void;
  onOpenNav?: () => void;
  onSwitchPage?: (path: string) => void;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
  onRelink?: (page: string) => void;
  onRemoved?: () => void;
  children?: ReactNode;
}) {
  const { locale } = useI18n();
  const text = oneprdEditorText(locale);
  const article = book.articles?.find(item => item.page === page.path);
  const title = article?.title || page.title;
  const [preview, setPreview] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [wide, setWide] = useState(false);
  const [picking, setPicking] = useState(false);
  const [relinkPage, setRelinkPage] = useState('');
  const [target, setTarget] = useState<Target>({ path: page.path, anchor: '', label: '' });
  const [device, setDevice] = useState<'mobile' | 'desktop'>('mobile');
  const [protoRatio, setProtoRatio] = useState(0.5);
  const pageRef = useRef(page);
  const change = useRef(book.edit);
  const asideRef = useRef<HTMLElement>(null);
  pageRef.current = page;
  change.current = book.edit;
  const writable = book.writable;
  const editing = writable;
  const choices = available.filter(item => !orphan || item.path === page.path
    || !book.articles?.some(entry => entry.page === item.path));
  const { editor, footnotes, paper } = useDocEditor({
    projectId,
    initial: article?.html || pageTemplate(page.title),
    editable: editing,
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

  function startResize(event: React.PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const aside = asideRef.current;
    const container = aside?.parentElement?.clientWidth ?? 1200;
    const startWidth = aside?.offsetWidth ?? container * protoRatio;
    const max = Math.max(300, container - 280);
    const move = (next: PointerEvent) => {
      const width = Math.min(Math.max(startWidth + startX - next.clientX, 300), max);
      setProtoRatio(width / container);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }

  function resizeKey(event: React.KeyboardEvent) {
    const delta = event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : 0;
    if (!delta) return;
    event.preventDefault();
    const container = asideRef.current?.parentElement?.clientWidth ?? 1200;
    const current = asideRef.current?.offsetWidth ?? container * protoRatio;
    const max = Math.max(300, container - 280);
    setProtoRatio(Math.min(Math.max(current + delta, 300), max) / container);
  }

  const failNotice = !!book.notice && !book.notice.ok;
  const status = book.saving ? text.saving
    : book.error ? (failNotice ? text.autoSaveFailed : book.error)
    : book.loading ? '读取中…' : !writable ? '只读'
    : failNotice ? text.autoSaveFailed : book.notice?.ok ? text.autoSaved : book.dirty ? text.dirty : '';
  const saveState = book.saving || book.loading ? ''
    : failNotice || book.error ? 'is-error'
    : book.notice?.ok ? 'is-ok' : '';
  return <section className="linked-doc" aria-label={page.title + ' · 功能说明'}>
    <header className="doc-head">
      <div className="doc-head__lead">
        {onOpenNav && <button type="button" className="oneprd-icon od-tooltip" aria-label="文档目录" title="文档目录"
          data-tooltip="文档目录" data-tooltip-placement="bottom" onClick={onOpenNav}><Icon name="panel-left" size={16} /></button>}
        {onBack && <button type="button" className="oneprd-icon od-tooltip" aria-label="返回" title="返回"
          data-tooltip="返回" data-tooltip-placement="bottom" onClick={onBack}><Icon name="arrow-left" size={15} /></button>}
        {projectName && <span className="doc-head__crumb" title={projectName + ' · PRD 文档'}>{projectName} · PRD 文档</span>}
        {onSwitchPage && !orphan && available.length > 1 ? (
          <select className="oneprd-button doc-title-select" aria-label="切换页面" title="切换页面"
            value={page.path} onChange={event => onSwitchPage(event.target.value)}>
            {available.map(item => <option key={item.path} value={item.path}>{item.title}</option>)}
          </select>
        ) : (
          <strong className="linked-title" title={title}>{title}</strong>
        )}
        {orphan && <span className="linked-orphan-badge">已解绑页面</span>}
        {status && <small className={saveState ? 'doc-save-status ' + saveState : 'doc-save-status'}
          role={saveState === 'is-error' ? 'alert' : 'status'}>{status}</small>}
        {book.error && <button type="button" className="oneprd-link" onClick={book.retry}>重试</button>}
      </div>
      <div className="doc-head__tools">
        {editor && !editor.isDestroyed && <DocToolbar key={page.path} inline editor={editor} projectId={projectId}
          editing={editing} title={title} wide={wide} onWide={() => setWide(!wide)}
          zoom={zoom} onZoom={setZoom} onSend={onSend} />}
      </div>
      {!orphan && <div className="linked-controls doc-head__actions">
        {editing && <button type="button" className="oneprd-button" title="在右侧点选控件，插入正文光标处"
          aria-pressed={picking} onClick={() => { setPreview(true); setPicking(!picking); }}><MousePointer2 size={14} />{picking ? '取消点选' : '插入控件'}</button>}
        <button type="button" className="oneprd-icon" title={preview ? '收起原型' : '显示原型'} aria-label="原型预览"
          aria-pressed={preview} onClick={() => { setPreview(!preview); setPicking(false); }}><PanelRight size={16} /></button>
      </div>}
      {onReload && <button type="button" className="oneprd-icon od-tooltip" aria-label="重新加载" title="重新加载"
        data-tooltip="重新加载" data-tooltip-placement="bottom" onClick={onReload}><Icon name="reload" size={14} /></button>}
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
    <div className="linked-body" style={{ '--proto-width': (protoRatio * 100).toFixed(2) + '%' } as React.CSSProperties}>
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
      {!orphan && preview && <div className="linked-splitter" role="separator" aria-orientation="vertical"
        aria-label="调整原型宽度" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(protoRatio * 100)}
        aria-valuetext={Math.round(protoRatio * 100) + '%'}
        tabIndex={0} onPointerDown={startResize} onKeyDown={resizeKey} />}
      {!orphan && preview && <aside ref={asideRef}>
        <div className="linked-caption">
          <span>{picking ? '点击下方控件，插入正文' : target.label ? '已关联 · ' + target.label : '页面原型 · ' + page.title}</span>
          <div className="pvc-segment" role="group" aria-label="原型视图">
            {(['mobile', 'desktop'] as const).map(mode => {
              const active = device === mode;
              return <button key={mode} type="button" aria-pressed={active} className={active ? 'is-active' : ''}
                onClick={() => setDevice(mode)}>{mode === 'mobile' ? '手机' : '桌面'}</button>;
            })}
          </div>
          <button type="button" className="oneprd-icon" aria-label="关闭页面原型" title="关闭页面原型"
            onClick={() => { setPreview(false); setPicking(false); }}><X size={14} /></button>
        </div>
        <PrototypePane key={page.path} projectId={projectId} target={target.path ? target : { ...target, path: page.path }}
          device={device}
          picking={picking && editing} highlight={target.anchor} onEdit={item => {
            setPicking(false);
            if (!item || !editing || !editor) return;
            const label = item.rect?.label || '页面控件';
            insertControl(editor, page.path, { anchor: item.anchor, label });
            setTarget({ path: page.path, anchor: item.anchor, label });
          }} />
      </aside>}
    </div>
  </section>;
}
