import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { PRD_CHAPTERS, PRD_LABELS, type ProjectPrd, type RuleStatus } from '@open-design/contracts/studio';
import { renderMarkdown } from '../runtime/markdown';
import { appendResourceQuery } from '../collab/workspace-identity';
import { projectRawUrl } from '../providers/registry';
import { bookFile, readBook, type Article } from './DocumentBook';
import { PrototypePane } from './PrototypePane';
import { SketchPreview } from '../components/SketchPreview';
import { ProjectFileTree, type ProjectTreeFile } from './ProjectFileTree';
import { PreviewDocsGroup } from './PreviewDocsGroup';
import {
  emptyPageMeta,
  pageStorageKey,
  readPageMeta,
  type PageMeta,
} from './page-library';
import './editor.css';
import './ProjectPreviewPage.css';

export type PreviewPage = {
  path: string;
  title: string;
  kind?: 'html' | 'sketch';
  version?: number;
  prd: ProjectPrd | null;
  sketchText?: string;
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
      .replace(/\.sketch\.json$/iu, '')
      .replace(/\.html?$/iu, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, '-')
      .replace(/^-+|-+$/gu, '') || 'page'
  );
}

export function isSketchPage(page: PreviewPage): boolean {
  return page.kind === 'sketch' || /\.sketch\.json$/iu.test(page.path);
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
              <RuleItem key={rule.id} rule={rule} active={active === rule.id} onLocate={() => onLocate(rule.id)} />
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

type PreviewRule = ProjectPrd['rules'][number];

function RuleItem({ rule, active, onLocate }: {
  rule: PreviewRule;
  active: boolean;
  onLocate: () => void;
}) {
  return (
    <li className="pv-rule" id={'pv-rule-' + rule.id} aria-current={active}>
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
      {rule.anchor && <button type="button" className="oneprd-link pv-locate" onClick={onLocate}>定位原型</button>}
    </li>
  );
}

/** 项目级 PRD 文档：所有页面的章节与需求规则汇总，与工作区「PRD 文档」阅读区一致。 */
function ProjectDocument({ pages, active, onLocate }: {
  pages: PreviewPage[];
  active: string | null;
  onLocate: (pagePath: string, ruleId: string) => void;
}) {
  const docs = pages.filter(
    (page): page is PreviewPage & { prd: ProjectPrd } => Boolean(page.prd),
  );
  const totalRules = docs.reduce((sum, page) => sum + page.prd.rules.length, 0);
  return (
    <div className="pv-document">
      {PRD_CHAPTERS.map((key) => {
        const sources = docs.filter((page) => page.prd[key]?.trim());
        if (sources.length === 0) return null;
        return (
          <Chapter key={key} title={PRD_LABELS[key]}>
            {sources.map((page) => (
              <div className="pv-chapter-doc" key={page.path}>
                <h4 className="pv-chapter-page">{page.title}</h4>
                <div className="oneprd-markdown">{renderMarkdown(page.prd[key]!)}</div>
              </div>
            ))}
          </Chapter>
        );
      })}
      <section className="pv-section">
        <div className="pv-section__head">
          <h3 className="pv-section__title">需求规则</h3>
          <span className="pv-count">{totalRules}</span>
        </div>
        {docs.map((page) => (
          <div className="pv-chapter-doc" key={page.path}>
            <h4 className="pv-chapter-page">{page.title}</h4>
            {page.prd.rules.length === 0 ? (
              <p className="pv-muted">还没有需求规则。</p>
            ) : (
              <ol className="pv-rules">
                {page.prd.rules.map((rule) => (
                  <RuleItem key={rule.id} rule={rule} active={active === rule.id} onLocate={() => onLocate(page.path, rule.id)} />
                ))}
              </ol>
            )}
          </div>
        ))}
      </section>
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
  const [projectDoc, setProjectDoc] = useState(false);
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const [pageMeta, setPageMeta] = useState<PageMeta>(() => emptyPageMeta());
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

  useEffect(() => {
    if (!projectId) {
      setPageMeta(emptyPageMeta());
      return undefined;
    }
    setPageMeta(readPageMeta(projectId));
    const key = pageStorageKey(projectId);
    const onStorage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) setPageMeta(readPageMeta(projectId));
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [projectId]);

  const selected = useMemo(
    () => payload?.pages.find((page) => page.path === selectedPath) ?? null,
    [payload, selectedPath],
  );

  const docTitle = projectDoc ? '项目 PRD 文档' : article?.title || selected?.title || payload?.project.name || '';
  useEffect(() => {
    if (docTitle) document.title = docTitle;
  }, [docTitle]);

  const selectPage = (pagePath: string) => {
    setFocus(null);
    setArticle(undefined);
    setProjectDoc(false);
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

  const treeFiles = useMemo<ProjectTreeFile[]>(
    () =>
      (payload?.pages ?? []).map((page) => ({
        path: page.path,
        title: page.title,
        kind: isSketchPage(page) ? 'board' : 'page',
        ...(page.prd?.rules.length ? { badge: page.prd.rules.length } : {}),
      })),
    [payload],
  );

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
  const pageItems = pages.filter((page) => !isSketchPage(page));
  const sketchItems = pages.filter(isSketchPage);
  const docItems = [
    ...(pages.some((page) => page.prd) ? [{
      id: 'prd:project',
      title: '项目 PRD 文档',
      active: projectDoc && !article,
      onSelect: () => {
        setArticle(undefined);
        setProjectDoc(true);
        setFocus(null);
        const url = new URL(window.location.href);
        url.searchParams.delete('document');
        url.searchParams.delete('page');
        window.history.replaceState(window.history.state, '', url.toString());
      },
    }] : []),
    ...articles.map((item) => ({
      id: item.id,
      title: item.title,
      active: article?.id === item.id,
      onSelect: () => {
        setProjectDoc(false);
        setArticle(item);
        const url = new URL(window.location.href);
        url.searchParams.set('document', item.id);
        window.history.replaceState(window.history.state, '', url.toString());
      },
    })),
  ];
  const prd = selected?.prd ?? null;
  const isSketch = Boolean(
    selected && (selected.kind === 'sketch' || /\.sketch\.json$/iu.test(selected.path)),
  );
  const confirmed = prd?.rules.filter((rule) => rule.status === 'confirmed').length ?? 0;
  const pending = prd?.rules.filter((rule) => rule.status === 'question').length ?? 0;

  return (
    <div className="pv-shell">
      <aside className="pv-sidebar" aria-label="项目页面">
        <header className="pv-sidebar__head">
          <span className="pv-eyebrow">PRD 预览</span>
          <h1 className="pv-project">{payload.project.name || payload.project.id}</h1>
          <span className="pv-count">
            {pageItems.length} 个页面{sketchItems.length > 0 ? ` · ${sketchItems.length} 个白板` : ''}
          </span>
        </header>
        {bookError && <p role="alert">项目文档加载失败</p>}
        <ProjectFileTree
          files={treeFiles}
          meta={pageMeta}
          selectedPath={article ? null : selectedPath}
          onSelectFile={(file) => selectPage(file.path)}
          leading={<PreviewDocsGroup docs={docItems} />}
        />
        {pages.length === 0 ? (
          <p className="pv-sidebar__empty">这个项目还没有可预览的页面或白板。</p>
        ) : null}
      </aside>

      {!article && !projectDoc && selected && !isSketch && <PrototypePane key={selected.path} projectId={projectId} query={workspaceQuery()} target={target}
        rules={prd?.rules ?? []} selected={focus?.id ?? null} onSelect={id => {
          if (!id) return;
          setFocus({ id });
          document.getElementById('pv-rule-' + id)?.scrollIntoView?.({ block: 'nearest' });
        }} />}
      {!article && !projectDoc && selected && isSketch ? (
        <section className="oneprd-prototype pv-sketch-pane" aria-label="白板预览">
          <header>
            <strong title={selected.path}>{selected.title}</strong>
            <span className="pv-count">白板</span>
          </header>
          <div className="pv-sketch-stage">
            {selected.sketchText?.trim() ? (
              <SketchPreview
                projectId={projectId}
                file={{ kind: 'sketch', name: selected.path, mtime: 0 }}
                sketchText={selected.sketchText}
              />
            ) : (
              <p className="pv-empty">这个白板还没有内容。</p>
            )}
          </div>
        </section>
      ) : null}
      {!article && !projectDoc && selected && isSketch ? null : (
      <main className={`pv-main${projectDoc && !article ? ' pv-main--project' : ''}`} key={projectDoc && !article ? 'project-doc' : article?.id ?? 'doc:' + selectedPath}>
        {projectDoc && !article ? (
          <article className="pv-article">
            <header className="pv-article__head">
              <p className="pv-path">项目文档</p>
              <h2 className="pv-title">项目 PRD 文档</h2>
              <div className="pv-meta">
                <span>{pages.filter((page) => page.prd).length} 个页面</span>
                <span>{pages.reduce((sum, page) => sum + (page.prd?.rules.length ?? 0), 0)} 条需求</span>
              </div>
            </header>
            <ProjectDocument pages={pages} active={focus?.id ?? null} onLocate={(path, id) => {
              selectPage(path);
              setFocus({ id });
            }} />
          </article>
        ) : article ? <article className="pv-article oneprd-markdown">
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
          <p className="pv-empty">这个项目还没有可预览的页面或白板。</p>
        )}
      </main>
      )}
    </div>
  );
}
