import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { ProjectPrd, RuleStatus } from '@open-design/contracts/studio';
import { Icon } from '../components/Icon';
import { renderMarkdown } from '../runtime/markdown';
import { appendResourceQuery } from '../collab/workspace-identity';
import { projectRawUrl } from '../providers/registry';
import { bookFile, readBook, type Article } from './DocumentBook';
import { PrototypePane } from './PrototypePane';
import './editor.css';
import './ProjectPreviewPage.css';

export type PreviewPage = {
  path: string;
  title: string;
  version?: number;
  prd: ProjectPrd | null;
};

export type PreviewPayload = {
  project: { id: string; name: string };
  pages: PreviewPage[];
};

const RULE_STATUS: Record<RuleStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  question: '待确认',
};

export function previewPageSlug(path: string): string {
  return (
    path
      .replace(/\.html?$/iu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/gu, '') || 'page'
  );
}

export function resolvePreviewPage(pages: PreviewPage[], requested: string | null): string | null {
  if (pages.length === 0) return null;
  if (requested) {
    const hit = pages.find(
      (page) =>
        page.path === requested ||
        previewPageSlug(page.path) === requested ||
        page.title === requested,
    );
    if (hit) return hit.path;
  }
  return (pages.find((page) => page.prd) ?? pages[0])?.path ?? null;
}

export type PreviewFolder = {
  name: string;
  path: string;
  folders: PreviewFolder[];
  pages: PreviewPage[];
};

/** Group pages by their project directory so nested HTML files render as tree children. */
export function buildPreviewTree(pages: PreviewPage[]): PreviewFolder {
  const root: PreviewFolder = { name: '', path: '', folders: [], pages: [] };
  for (const page of [...pages].sort((a, b) => a.path.localeCompare(b.path))) {
    const segments = page.path.split('/').filter(Boolean);
    let folder = root;
    for (let index = 0; index < segments.length - 1; index += 1) {
      const name = segments[index]!;
      const path = segments.slice(0, index + 1).join('/');
      let child = folder.folders.find((item) => item.name === name && item.path === path);
      if (!child) {
        child = { name, path, folders: [], pages: [] };
        folder.folders.push(child);
      }
      folder = child;
    }
    folder.pages.push(page);
  }
  const sortFolders = (folder: PreviewFolder) => {
    folder.folders.sort((a, b) => a.name.localeCompare(b.name));
    folder.folders.forEach(sortFolders);
  };
  sortFolders(root);
  return root;
}

function pageCount(folder: PreviewFolder): number {
  return (
    folder.pages.length + folder.folders.reduce((total, child) => total + pageCount(child), 0)
  );
}

function PreviewTree({
  root,
  selectedPath,
  collapsed,
  onToggleFolder,
  onSelectPage,
}: {
  root: PreviewFolder;
  selectedPath: string | null;
  collapsed: Set<string>;
  onToggleFolder: (path: string) => void;
  onSelectPage: (path: string) => void;
}) {
  const pageItem = (page: PreviewPage) => (
    <button
      key={page.path}
      type="button"
      className={`pv-nav-item${page.path === selectedPath ? ' is-active' : ''}`}
      aria-current={page.path === selectedPath ? 'page' : undefined}
      title={page.path}
      onClick={() => onSelectPage(page.path)}
    >
      <span className="pv-nav-item__row">
        <span className="pv-nav-item__name">{page.title}</span>
        {page.prd?.rules.length ? (
          <span className="pv-nav-item__badge">{page.prd.rules.length}</span>
        ) : null}
      </span>
      <span className="pv-nav-item__path">{page.path}</span>
    </button>
  );

  const folderItem = (folder: PreviewFolder) => {
    const isCollapsed = collapsed.has(folder.path);
    return (
      <div className="pv-folder" key={folder.path}>
        <button
          type="button"
          className="pv-folder__toggle"
          aria-expanded={!isCollapsed}
          onClick={() => onToggleFolder(folder.path)}
        >
          <Icon name={isCollapsed ? 'chevron-right' : 'chevron-down'} size={13} />
          <Icon name="folder" size={14} />
          <span className="pv-folder__name">{folder.name}</span>
          <span className="pv-folder__count">{pageCount(folder)}</span>
        </button>
        {isCollapsed ? null : (
          <div className="pv-folder__children">
            {folder.pages.map(pageItem)}
            {folder.folders.map(folderItem)}
          </div>
        )}
      </div>
    );
  };

  return (
    <nav className="pv-tree" aria-label="项目页面">
      {root.pages.map(pageItem)}
      {root.folders.map(folderItem)}
    </nav>
  );
}

function workspaceQuery(): string {
  const current = new URLSearchParams(window.location.search);
  const query = new URLSearchParams();
  for (const key of ['workspaceId', 'workspaceMemberId']) {
    const value = current.get(key);
    if (value) query.set(key, value);
  }
  return query.toString();
}

function Chapter({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="pv-section">
      <h3 className="pv-section__title">{title}</h3>
      {children}
    </section>
  );
}

function PageDocument({ prd, active, onLocate }: {
  prd: ProjectPrd;
  active: string | null;
  onLocate: (id: string) => void;
}) {
  const rules = prd.rules ?? [];
  const nodeNames = new Map(prd.nodes.map((node) => [node.id, node.label || '未命名步骤']));
  const chapters: Array<[string, string]> = [
    ['背景', prd.background],
    ['目标', prd.goal],
  ];
  const extras: Array<[string, string]> = [
    ['AI 理想态', prd.ideal],
    ['测试集', prd.testCases],
    ['风险', prd.risks],
  ];
  return (
    <div className="pv-document">
      {chapters.map(([title, value]) =>
        value?.trim() ? (
          <Chapter key={title} title={title}>
            <p className="pv-prose">{value}</p>
          </Chapter>
        ) : null,
      )}

      <section className="pv-section">
        <div className="pv-section__head">
          <h3 className="pv-section__title">需求规则</h3>
          <span className="pv-count">{rules.length}</span>
        </div>
        {rules.length === 0 ? (
          <p className="pv-muted">还没有需求规则。</p>
        ) : (
          <ol className="pv-rules">
            {rules.map((rule) => (
              <li className="pv-rule" id={'pv-rule-' + rule.id} key={rule.id} aria-current={active === rule.id}>
                <div className="pv-rule__head">
                  <span className="pv-rule__no">{rule.number}</span>
                  <h4 className="pv-rule__title">{rule.title || '未命名需求'}</h4>
                  <span className={`pv-status pv-status--${rule.status}`}>
                    {RULE_STATUS[rule.status]}
                  </span>
                </div>
                {rule.detail?.trim() ? <div className="oneprd-markdown">{renderMarkdown(rule.detail)}</div> : null}
                {rule.acceptance?.trim() ? (
                  <p className="pv-acceptance">
                    <span>验收标准</span>
                    {rule.acceptance}
                  </p>
                ) : null}
                {rule.anchor && <button type="button" className="oneprd-link pv-locate" onClick={() => onLocate(rule.id)}>定位原型</button>}
              </li>
            ))}
          </ol>
        )}
      </section>

      {extras.map(([title, value]) =>
        value?.trim() ? (
          <Chapter key={title} title={title}>
            <p className="pv-prose">{value}</p>
          </Chapter>
        ) : null,
      )}

      {prd.nodes.length > 0 ? (
        <section className="pv-section">
          <div className="pv-section__head">
            <h3 className="pv-section__title">流程</h3>
            <span className="pv-count">{prd.nodes.length} 步</span>
          </div>
          <ol className="pv-flow">
            {prd.nodes.map((node) => (
              <li className="pv-flow__step" key={node.id}>
                <span className="pv-flow__dot" aria-hidden="true" />
                <span>{node.label || '未命名步骤'}</span>
                {node.ruleIds.length > 0 ? (
                  <small>{`关联 ${node.ruleIds.length} 条需求`}</small>
                ) : null}
              </li>
            ))}
          </ol>
          {prd.edges.length > 0 ? (
            <ul className="pv-edges">
              {prd.edges.map((edge, index) => (
                <li key={`${edge.from}-${edge.to}-${index}`}>
                  {nodeNames.get(edge.from) ?? edge.from} → {nodeNames.get(edge.to) ?? edge.to}
                  {edge.label ? `（${edge.label}）` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}

export function ProjectPreviewPage() {
  const [projectId] = useState(
    () => new URLSearchParams(window.location.search).get('projectId') ?? '',
  );
  const [requestedPage] = useState(
    () => new URLSearchParams(window.location.search).get('page') ?? null,
  );
  const [articles, setArticles] = useState<Article[]>([]);
  const [article, setArticle] = useState<Article>();
  const [bookError, setBookError] = useState(false);
  const [payload, setPayload] = useState<PreviewPayload | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Set<string>>(() => new Set());
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!projectId) {
      setError('缺少 projectId 参数');
      setLoading(false);
      return undefined;
    }
    let alive = true;
    setLoading(true);
    setError('');
    const query = workspaceQuery();
    const url = projectRawUrl(projectId, bookFile);
    void readBook(query ? appendResourceQuery(url, query) : url).then(items => {
      if (!alive) return;
      setArticles(items);
      const id = new URLSearchParams(window.location.search).get('document');
      setArticle(items.find(item => item.id === id));
    }).catch(() => { if (alive) setBookError(true); });
    fetch(`/api/projects/${encodeURIComponent(projectId)}/oneprd/pages${query ? `?${query}` : ''}`)
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as
          | (PreviewPayload & { error?: { message?: string } })
          | null;
        if (!response.ok) {
          throw new Error(body?.error?.message || `加载失败（HTTP ${response.status}）`);
        }
        return body as PreviewPayload;
      })
      .then((body) => {
        if (!alive) return;
        setPayload(body);
        const resolved = resolvePreviewPage(body.pages ?? [], requestedPage);
        setSelectedPath(resolved);
        if (resolved && resolved !== requestedPage) {
          const url = new URL(window.location.href);
          url.searchParams.set('page', resolved);
          window.history.replaceState(window.history.state, '', url.toString());
        }
      })
      .catch((failure: unknown) => {
        if (!alive) return;
        setError(failure instanceof Error ? failure.message : '加载失败');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [projectId, requestedPage]);

  const selected = useMemo(
    () => payload?.pages.find((page) => page.path === selectedPath) ?? null,
    [payload, selectedPath],
  );

  const selectPage = (pagePath: string) => {
    setFocus(null);
    setArticle(undefined);
    setSelectedPath(pagePath);
    const url = new URL(window.location.href);
    url.searchParams.delete('document');
    url.searchParams.set('page', pagePath);
    window.history.replaceState(window.history.state, '', url.toString());
  };

  const target = useMemo(() => ({
    path: selected?.path ?? '', label: selected?.title ?? '',
    anchor: selected?.prd?.rules.find(rule => rule.id === focus?.id)?.anchor ?? '',
  }), [selected, focus]);

  if (loading) {
    return (
      <div className="pv-state" role="status">
        正在加载 PRD 预览…
      </div>
    );
  }
  if (error) {
    return (
      <div className="pv-state pv-state--error" role="alert">
        {error}
      </div>
    );
  }
  if (!payload) return null;

  const pages = payload.pages ?? [];
  const tree = buildPreviewTree(pages);
  const toggleFolder = (folderPath: string) => {
    setCollapsedFolders((current) => {
      const next = new Set(current);
      if (next.has(folderPath)) next.delete(folderPath);
      else next.add(folderPath);
      return next;
    });
  };
  const prd = selected?.prd ?? null;
  const confirmed = prd?.rules.filter((rule) => rule.status === 'confirmed').length ?? 0;
  const pending = prd?.rules.filter((rule) => rule.status === 'question').length ?? 0;

  return (
    <div className="pv-shell">
      <aside className="pv-sidebar" aria-label="项目页面">
        <header className="pv-sidebar__head">
          <span className="pv-eyebrow">PRD 预览</span>
          <h1 className="pv-project">{payload.project.name || payload.project.id}</h1>
          <span className="pv-count">{pages.length} 个页面</span>
        </header>
        {bookError && <p role="alert">项目文档加载失败</p>}
        {articles.length > 0 && <nav className="pv-tree" aria-label="项目文档">
          <span className="pv-count">项目文档</span>
          {articles.map(item => <button type="button" key={item.id}
            className={'pv-nav-item' + (item.id === article?.id ? ' is-active' : '')}
            onClick={() => {
              setArticle(item);
              const url = new URL(window.location.href);
              url.searchParams.set('document', item.id);
              window.history.replaceState(window.history.state, '', url.toString());
            }}>{item.title}</button>)}
        </nav>}
        {pages.length === 0 ? (
          <p className="pv-sidebar__empty">这个项目还没有可预览的 HTML 页面。</p>
        ) : (
          <PreviewTree
            root={tree}
            selectedPath={article ? null : selectedPath}
            collapsed={collapsedFolders}
            onToggleFolder={toggleFolder}
            onSelectPage={selectPage}
          />
        )}
      </aside>

      {!article && selected && <PrototypePane key={selected.path} projectId={projectId} query={workspaceQuery()} target={target}
        rules={prd?.rules ?? []} selected={focus?.id ?? null} onSelect={id => {
          if (!id) return;
          setFocus({ id });
          document.getElementById('pv-rule-' + id)?.scrollIntoView?.({ block: 'nearest' });
        }} />}
      <main className="pv-main" key={article?.id ?? 'doc:' + selectedPath}>
        {article ? <article className="pv-article oneprd-markdown">
          <h2 className="pv-title">{article.title}</h2>
          {renderMarkdown(article.body, { onLinkClick: (href, event) => {
            if (!href.startsWith('#oneprd/')) return;
            event.preventDefault();
            for (const page of pages) {
              const rule = page.prd?.rules.find(item => href === '#oneprd/' + encodeURIComponent(page.path) + '/' + encodeURIComponent(item.id));
              if (!rule) continue;
              selectPage(page.path);
              setFocus({ id: rule.id });
              break;
            }
          } })}
        </article> : selected ? (
          <article className="pv-article">
            <header className="pv-article__head">
              <p className="pv-path">{selected.path}</p>
              <h2 className="pv-title">{selected.title}</h2>
              <div className="pv-meta">
                {selected.version !== undefined ? <span>v{selected.version}</span> : null}
                {prd ? <span>{prd.rules.length} 条需求</span> : null}
                {prd && confirmed > 0 ? <span>{confirmed} 条已确认</span> : null}
                {prd && pending > 0 ? <span>{pending} 条待确认</span> : null}
              </div>
            </header>
            {prd ? (
              <PageDocument prd={prd} active={focus?.id ?? null} onLocate={id => {
                setFocus({ id });
                document.querySelector('.pv-shell .oneprd-prototype')?.scrollIntoView?.({ block: 'nearest' });
              }} />
            ) : (
              <p className="pv-empty">
                这个页面还没有保存的 PRD 信息，在项目中打开页面并保存需求后会显示在这里。
              </p>
            )}
          </article>
        ) : (
          <p className="pv-empty">这个项目还没有可预览的 HTML 页面。</p>
        )}
      </main>
    </div>
  );
}
