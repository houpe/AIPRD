import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { useI18n } from '../i18n';
import { useAutosave } from './useAutosave';
import { projectRawUrl, writeProjectTextFile } from '../providers/registry';
import { renderMarkdown } from '../runtime/markdown';
import { oneprdEditorText } from './editor-i18n';
import { PrototypePane, type Target } from './PrototypePane';
import { ProjectFileTree, type ProjectTreeFile } from './ProjectFileTree';
import { PreviewDocsGroup } from './PreviewDocsGroup';
import { MarkdownToolbar } from './MarkdownToolbar';
import { Icon } from '../components/Icon';
import {
  emptyPageMeta,
  pageStorageKey,
  readPageMeta,
  type PageMeta,
} from './page-library';
import type { ProjectPrd } from '@open-design/contracts/studio';

export const bookFile = 'oneprd-documents.json';
export type Article = { id: string; title: string; body: string };
type Page = { path: string; title: string; prd?: ProjectPrd | null };

export function DocumentBook({ projectId, pages, treeFiles, viewerOnly, children, revision, outline, flushPending }: {
  outline?: ReactNode;
  flushPending?: () => Promise<boolean>;
  revision: number;
  projectId: string;
  pages: Page[];
  treeFiles?: ProjectTreeFile[];
  viewerOnly?: boolean;
  children: (path: string, locate: (target: Target) => void) => ReactNode;
}) {
  const { workspaceContext } = useProjectCollabContext();
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const text = oneprdEditorText(locale);
  const [articles, setArticles] = useState<Article[]>();
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<Article>();
  const [error, setError] = useState('');
  const [moving, setMoving] = useState(false);
  const baseline = useRef(articles);
  baseline.current = articles;
  const original = articles?.find(item => item.id === draft?.id);
  const untitled = zh ? '未命名文档' : 'Untitled document';
  const draftTitle = draft?.title.trim() || untitled;
  const dirty = !!draft && (original ? draftTitle !== original.title || draft.body !== original.body
    : !!draft.title.trim() || !!draft.body.trim());
  const { flush, saving } = useAutosave(bookFile, draft, dirty, saveArticle);
  const busy = moving || saving;
  const [target, setTarget] = useState<Target>();
  const [width, setWidth] = useState(50);
  const [nav, setNav] = useState(true);
  const [page, setPage] = useState('');
  const [pageMeta, setPageMeta] = useState<PageMeta>(() => emptyPageMeta());
  const reader = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const url = projectRawUrl(projectId, bookFile, workspaceContext);
  const active = articles?.find(item => item.id === selected);
  const links = pages.flatMap(entry => entry.prd?.rules.filter(rule => rule.anchor).map(rule => ({
    href: '#oneprd/' + encodeURIComponent(entry.path) + '/' + encodeURIComponent(rule.id),
    path: entry.path, anchor: rule.anchor, label: (entry.prd?.title || entry.title) + ' · ' + (rule.title || '#' + rule.number),
  })) ?? []);

  useEffect(() => {
    if (!projectId) return undefined;
    setPageMeta(readPageMeta(projectId));
    const key = pageStorageKey(projectId);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setPageMeta(readPageMeta(projectId));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [projectId]);

  useEffect(() => {
    if (draft) return;
    const controller = new AbortController();
    setError('');
    void readBook(url, controller.signal).then(result => {
      if (!controller.signal.aborted) setArticles(result);
    }).catch(() => { if (!controller.signal.aborted) setError(text.loadFailed); });
    return () => controller.abort();
  }, [url, text.loadFailed, revision, !!draft]);

  const choose = async (id: string, path = '') => {
    if (moving || ((dirty || saving) && !await flush())) return;
    if (!draft && flushPending && !await flushPending()) return;
    setDraft(undefined);
    setSelected(id);
    setPage(path);
    if (articles) setError('');
    if (reader.current) reader.current.scrollTop = 0;
  };
  const locate = (next: Target) => {
    setTarget(next);
    setNav(false);
  };
  async function saveArticle(value?: Article) {
    const current = baseline.current;
    if (!value || !current) return false;
    const article = { ...value, title: value.title.trim() || untitled };
    const next = current.some(item => item.id === value.id)
      ? current.map(item => item.id === value.id ? article : item) : [...current, article];
    if (!await persist(next)) return false;
    setSelected(article.id);
    setPage('');
    return true;
  }

  async function persist(next: Article[]) {
    if (!baseline.current || viewerOnly) return false;
    setError('');
    try {
      const latest = await readBook(url);
      if (JSON.stringify(latest) !== JSON.stringify(baseline.current)) {
        setError(draftTitle + ' · ' + text.conflict);
        return false;
      }
      const result = await writeProjectTextFile(projectId, bookFile, JSON.stringify(next, null, 2), undefined, workspaceContext);
      if (!result) throw new Error();
      baseline.current = next;
      setArticles(next);
      return true;
    } catch {
      setError(draftTitle + ' · ' + text.saveFailed);
      return false;
    }
  }
  const move = (index: number, offset: number) => {
    const next = [...articles!];
    const [item] = next.splice(index, 1);
    next.splice(index + offset, 0, item!);
    setMoving(true);
    void persist(next).finally(() => setMoving(false));
  };
  const insertLink = (href: string) => {
    const link = links.find(item => item.href === href);
    const field = input.current;
    if (!draft || !link || !field) return;
    const label = link.label.replace(/[\[\]\n]/g, ' ');
    field.setRangeText('[' + label + '](' + href + ')' + '\n\n', field.selectionStart, field.selectionEnd, 'end');
    setDraft({ ...draft, body: field.value });
    field.focus();
  };
  const directory = zh ? '文档目录' : 'Documents';
  const resolvedTreeFiles: ProjectTreeFile[] = treeFiles ?? pages
    .filter((entry) => entry.prd)
    .map((entry) => ({
      path: entry.path,
      title: entry.prd?.title || entry.title,
      kind: 'page' as const,
    }));

  const docs = [
    {
      id: 'prd:project',
      outline: !draft && outline,
      title: zh ? '项目 PRD 文档' : 'Project PRD document',
      active: !selected && !page,
      onSelect: () => void choose(''),
    },
    ...(articles ?? []).map((item, index, list) => ({
      id: item.id,
      title: item.title,
      active: item.id === selected,
      onSelect: () => void choose(item.id),
      actions: !viewerOnly && list.length > 1 && <>
        <button type="button" disabled={!!draft || busy || !index} aria-label={(zh ? '上移 ' : 'Move up ') + item.title} onClick={() => move(index, -1)}>↑</button>
        <button type="button" disabled={!!draft || busy || index === list.length - 1} aria-label={(zh ? '下移 ' : 'Move down ') + item.title} onClick={() => move(index, 1)}>↓</button>
      </>,
    })),
  ];
  return <div className="oneprd-book">
    {nav && <nav aria-label={directory}>
      <ProjectFileTree
        embedded
        leading={<>
          <PreviewDocsGroup docs={docs} label={zh ? '项目文档' : 'Project documents'} emptyLabel={zh ? '暂无文档' : 'No documents'}>
            {!viewerOnly && <button type="button" className="pv-nav-item" disabled={!articles || busy || !!draft}
              onClick={async () => {
                if (flushPending && !await flushPending()) return;
                setDraft({ id: crypto.randomUUID(), title: '', body: '' });
              }}>
              <Icon name="plus" size={16} /><span className="pv-nav-item__name">{zh ? '新建文档' : 'New document'}</span>
            </button>}
          </PreviewDocsGroup>
        </>}
        files={resolvedTreeFiles}
        meta={pageMeta}
        selectedPath={page || null}
        onSelectFile={(file) => void choose('', file.path)}
      />
    </nav>}
    {target && <div className="oneprd-split" style={{ flexBasis: width + '%' }}>
      <PrototypePane projectId={projectId} key={target.path} target={target} onClose={() => { setTarget(undefined); setNav(true); }} />
      <div role="separator" tabIndex={0} aria-orientation="vertical" aria-valuemin={25} aria-valuemax={75} aria-valuenow={width}
        onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
        onPointerMove={event => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          const panel = event.currentTarget.parentElement!;
          const space = panel.offsetWidth + panel.nextElementSibling!.clientWidth;
          setWidth(Math.min(75, Math.max(25, (event.clientX - panel.getBoundingClientRect().left) * 100 / space)));
        }}
        onKeyDown={event => {
          if (event.key === 'ArrowLeft') setWidth(Math.max(25, width - 5));
          if (event.key === 'ArrowRight') setWidth(Math.min(75, width + 5));
        }} />
    </div>}
    <div className="oneprd-reading">
      <header>
        <button type="button" className="oneprd-button" aria-expanded={nav} onClick={() => setNav(!nav)}>{directory}</button>
        {pages.length > 0 && <select className="oneprd-button" aria-label={zh ? '分屏查看原型' : 'Preview prototype'} value={target?.path ?? ''}
          onChange={event => {
            const entry = pages.find(item => item.path === event.target.value);
            if (entry) locate({ path: entry.path, anchor: '', label: entry.title });
            else setTarget(undefined);
          }}>
          <option value="">{zh ? '分屏查看原型' : 'Preview prototype'}</option>
          {pages.map(entry => <option key={entry.path} value={entry.path}>{entry.title}</option>)}
        </select>}
        {active && !draft && !viewerOnly && <button type="button" disabled={busy} className="oneprd-button" onClick={() => setDraft(active)}>{zh ? '编辑文档' : 'Edit document'}</button>}
      </header>
      {error && <p role="alert">{error}</p>}
      <div ref={reader} className="oneprd-reader">
        {draft ? <div className="oneprd-article-edit">
          <input autoFocus className="oneprd-input" placeholder={text.title} aria-label={text.title} value={draft.title}
            onChange={event => setDraft({ ...draft, title: event.target.value })} />
          <header>
            <select className="oneprd-button" disabled={busy || !links.length} value="" aria-label={zh ? '插入标注' : 'Insert note'} onChange={event => insertLink(event.target.value)}>
              <option value="">{zh ? '插入标注' : 'Insert note'}</option>
              {links.map(link => <option key={link.href} value={link.href}>{link.label}</option>)}
            </select>
            <span role="status">{saving ? text.saving : dirty ? text.dirty : original ? text.saved : ''}</span>
            {dirty && <button type="button" className="oneprd-button" disabled={busy} onClick={() => setDraft(undefined)}>{text.discard}</button>}
            <button type="button" className="oneprd-button oneprd-button--primary" disabled={busy}
              onClick={async () => { if (await flush()) setDraft(undefined); }}>{dirty ? text.save : zh ? '完成' : 'Done'}</button>
          </header>
          <MarkdownToolbar textareaRef={input} value={draft.body} onChange={next => setDraft({ ...draft, body: next })} />
          <textarea ref={input} className="oneprd-input" placeholder="Markdown" value={draft.body}
            onChange={event => setDraft({ ...draft, body: event.target.value })} />
        </div> : active ? <article className="oneprd-project-doc oneprd-markdown">
          <h1>{active.title}</h1>
          {renderMarkdown(active.body, { onLinkClick: (href, event) => {
            if (!href.startsWith('#oneprd/')) return;
            event.preventDefault();
            const link = links.find(item => item.href === href);
            if (link) { setError(''); locate(link); }
            else setError(text.missing);
          } })}
        </article> : children(page, locate)}
      </div>
    </div>
  </div>;
}

export async function readBook(url: string, signal?: AbortSignal): Promise<Article[]> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (response.status === 404) return [];
  if (!response.ok) throw new Error();
  const articles = await response.json();
  if (!Array.isArray(articles) || !articles.every(item => item && typeof item.id === 'string' && typeof item.title === 'string' && typeof item.body === 'string')) throw new Error();
  return articles;
}
