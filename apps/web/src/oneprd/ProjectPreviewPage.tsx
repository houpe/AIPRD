import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { ProjectPrd, RuleStatus } from '@open-design/contracts/studio';
import { BasicDoc } from './BasicDoc';
import { projectFile, readProject, type ProjectDraft } from './ProjectDraft';
import { LiveCanvas } from './LiveCanvas';
import { PreviewCanvas } from './PreviewCanvas';
import { renderMarkdown } from '../runtime/markdown';
import { appendResourceQuery } from '../collab/workspace-identity';
import { projectRawUrl } from '../providers/registry';
import { PrototypePane } from './PrototypePane';
import { DesignEditor } from './DesignEditor';
import { designKeys, designScope } from './design-store';
import type { OneprdRect } from './bridge';
import { SketchPreview } from '../components/SketchPreview';
import { Icon } from '../components/Icon';
import { buildDrawing } from './drawio-model';
import { FlowGraph } from './FlowGraph';
import { ProjectFileTree, type ProjectTreeFile } from './ProjectFileTree';
import { PreviewDocsGroup } from './PreviewDocsGroup';
import { controlPinsFromHtml, readLinkedDocs, type LinkedArticle } from './LinkedDoc';
import { isSharePreview } from './share-mode';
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
  markdownFiles?: Array<{ path: string; title: string }>;
};

const RULE_STATUS: Record<RuleStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  question: '待确认',
};

// A page without requirement rules must pass one stable empty rule list every
// render: a fresh `[]` would re-arm the element probe each time the prototype
// reports element positions and never settle.
const NO_RULES: ProjectPrd['rules'] = [];

/**
 * Brings a control's chip in the page notes into view and flashes it. Returns
 * false when the notes do not hold that chip, which is the case while the notes
 * pane is still closed or has not rendered yet.
 */
function focusControlChip(anchor: string, page: string): boolean {
  const chip = Array.from(document.querySelectorAll<HTMLElement>('.pv-main button[data-page][data-anchor]'))
    .find(node => node.dataset.page === page && node.dataset.anchor === anchor);
  if (!chip) return false;
  chip.classList.remove('oneprd-pin-flash');
  void chip.offsetWidth;
  chip.classList.add('oneprd-pin-flash');
  chip.scrollIntoView?.({ block: 'center' });
  return true;
}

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

function PageDocument({ prd, active, rects, onLocate }: {
  prd: ProjectPrd;
  rects: OneprdRect[];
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
              <RuleItem key={rule.id} rule={rule} rect={rects.find(item => item.anchor === rule.anchor)}
                active={active === rule.id} onLocate={() => onLocate(rule.id)} />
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

function RuleItem({ rule, active, rect, onLocate }: {
  rule: PreviewRule;
  rect?: OneprdRect;
  active: boolean;
  onLocate: () => void;
}) {
  const unavailable = rect && (rect.count !== 1 || !rect.visible);
  const label = !rule.anchor ? '未绑定' : rect && rect.count > 1 ? '匹配到多个要素'
    : unavailable ? '当前视图未显示' : rect?.label || rule.anchor.replace(/^@/, '');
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
      <footer className="pv-rule__target">
        <span>关联要素</span>
        <span title={rule.anchor || undefined}>{label}</span>
        {rule.anchor && <button type="button" className="oneprd-link pv-locate" disabled={unavailable} onClick={onLocate}>定位原型</button>}
      </footer>
    </li>
  );
}

function FlowPreview({ prd, title }: { prd: ProjectPrd; title: string }) {
  const [active, setActive] = useState<string | null>(null);
  const source = useMemo(() => {
    // The shared page can neither serve nor (under its CSP) load the offline
    // draw.io viewer, and the browser-service build ships without it: both
    // draw the flow with the built-in graph instead.
    if (isSharePreview() || process.env.NEXT_PUBLIC_ONEDESIGN_SERVICE === '1') return null;
    const graph = document.createElement('div');
    graph.className = 'mxgraph';
    graph.style.cssText = 'width:100vw;height:100vh;overflow:hidden';
    try {
      graph.setAttribute('data-mxgraph', JSON.stringify({
        xml: buildDrawing(prd), toolbar: 'pages zoom layers', lightbox: false,
        'auto-fit': true, center: true, nav: true, border: 16,
      }));
    } catch {
      return null;
    }
    return '<!doctype html><body style="margin:0">' + graph.outerHTML +
      '<script src="/drawio/32.8.8-local/js/viewer-static.min.js"></script></body>';
  }, [prd]);

  return (
    <section className="oneprd-prototype pv-sketch-pane" aria-label="流程图预览">
      <header><strong>{title}</strong></header>
      {source ? (
        <iframe title={title} sandbox="allow-scripts" srcDoc={source} />
      ) : (
        <FlowGraph nodes={prd.nodes} edges={prd.edges} activeNode={active} onSelectNode={setActive} />
      )}
    </section>
  );
}

// The shared page runs this component from embedded data: it cannot use the
// query string, so the share bootstrap hands its params over a global.
const shareParams = () => (window as { __ONEPRD_SHARE_PARAMS__?: Record<string, string> }).__ONEPRD_SHARE_PARAMS__;
const readParam = (key: string) => new URLSearchParams(window.location.search).get(key) ?? shareParams()?.[key] ?? null;

export function ProjectPreviewPage() {
  const [projectId] = useState(() => readParam('projectId') ?? '');
  const [requestedPage] = useState(() => readParam('page'));
  const [docId, setDocId] = useState(() => readParam('document'));
  const markdownPath = docId?.startsWith('md:') ? docId.slice(3) : null;
  const [markdownDoc, setMarkdownDoc] = useState<{
    path: string;
    text: string | null;
    error: string;
  } | null>(null);
  const [linkedDocs, setLinkedDocs] = useState<LinkedArticle[]>();
  const docIndex = docId?.startsWith('doc:') ? Number(docId.slice(4)) : -1;
  const docArticle = Number.isInteger(docIndex) && docIndex >= 0 ? linkedDocs?.[docIndex] ?? null : null;
  const projectDoc = docId === 'prd:project';
  const [payload, setPayload] = useState<PreviewPayload | null>(null);
  const [selectedPath, setSelectedPath] = useState<string | null>(null);
  const [canvas, setCanvas] = useState(() => readParam('view'));
  const canvasOpen = canvas === 'canvas';
  const live = canvas === 'canvas2';
  const [pageSplit, setPageSplit] = useState<'both' | 'prototype' | 'notes'>('both');
  // How the prototype is shown. "auto" follows the detected device: a desktop
  // page is fitted whole into a 1280×800 frame, since the prototype column is
  // far narrower than a desktop page; a mobile page keeps filling the column
  // as it always did. A reader's choice holds while they move between pages.
  const [deviceChoice, setDeviceChoice] = useState<'auto' | 'mobile' | 'desktop'>('auto');
  const [detectedDevice, setDetectedDevice] = useState<'mobile' | 'desktop'>('desktop');
  const device = deviceChoice === 'auto'
    ? (detectedDevice === 'desktop' ? 'desktop' : undefined)
    : deviceChoice;
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [draft, setDraft] = useState<ProjectDraft>();
  const [focus, setFocus] = useState<{ id: string } | null>(null);
  const [rects, setRects] = useState<OneprdRect[]>([]);
  const [pageMeta, setPageMeta] = useState<PageMeta>(() => emptyPageMeta());
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [designPaths, setDesignPaths] = useState(new Set<string>());
  const params = new URLSearchParams(workspaceQuery());
  const scope = designScope(projectId, {
    workspaceId: params.get('workspaceId') ?? '', workspaceMemberId: params.get('workspaceMemberId') ?? '',
  });
  useEffect(() => {
    let alive = true;
    const refresh = () => void designKeys(scope).then(keys => {
      if (alive) setDesignPaths(new Set(keys.map(key => key[1])));
    }).catch(() => {});
    refresh();
    window.addEventListener('focus', refresh);
    return () => { alive = false; window.removeEventListener('focus', refresh); };
  }, [scope]);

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
    const projectUrl = projectRawUrl(projectId, projectFile);
    void readProject(query ? appendResourceQuery(projectUrl, query) : projectUrl).then(value => {
      if (alive) setDraft(value);
    }).catch(() => {});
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

  useEffect(() => {
    if (!projectId) return undefined;
    const controller = new AbortController();
    const query = workspaceQuery();
    const url = projectRawUrl(projectId, 'oneprd-doc2.json');
    void readLinkedDocs(query ? appendResourceQuery(url, query) : url, controller.signal)
      .then((items) => { if (!controller.signal.aborted) setLinkedDocs(items); })
      .catch(() => { if (!controller.signal.aborted) setLinkedDocs([]); });
    return () => controller.abort();
  }, [projectId]);

  const selected = useMemo(
    () => payload?.pages.find((page) => page.path === selectedPath) ?? null,
    [payload, selectedPath],
  );
  const markdownTitle = markdownPath
    ? payload?.markdownFiles?.find((file) => file.path === markdownPath)?.title
      || markdownPath.split('/').pop()?.replace(/\.md$/iu, '')
      || markdownPath
    : '';
  useEffect(() => {
    if (!projectId || !markdownPath) {
      setMarkdownDoc(null);
      return undefined;
    }
    let alive = true;
    const controller = new AbortController();
    setMarkdownDoc({ path: markdownPath, text: null, error: '' });
    const query = workspaceQuery();
    const url = projectRawUrl(projectId, markdownPath);
    fetch(query ? appendResourceQuery(url, query) : url, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error(`加载失败（HTTP ${response.status}）`);
        return response.text();
      })
      .then((text) => {
        if (alive) setMarkdownDoc({ path: markdownPath, text, error: '' });
      })
      .catch((failure: unknown) => {
        if (!alive) return;
        setMarkdownDoc({
          path: markdownPath,
          text: null,
          error: failure instanceof Error ? failure.message : '加载失败',
        });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [projectId, markdownPath]);
  const pageArticle = useMemo(
    () => selected ? (linkedDocs ?? []).find(article => article.page === selected.path) ?? null : null,
    [linkedDocs, selected],
  );
  // The controls this page's 功能说明 numbered. The prototype wears the same
  // numbers here as it does in the document view, so a reader can match a
  // 页面目标 row to the element it describes.
  const docPins = useMemo(
    () => pageArticle && selected ? controlPinsFromHtml(pageArticle.html, selected.path) : [],
    [pageArticle, selected],
  );
  const docPinAnchors = useMemo(() => docPins.map(pin => pin.anchor), [docPins]);
  // A pin's 查看完整说明 is the one thing that opens the notes pane: until then
  // the reader stays on the prototype. When the pane is hidden its chips are not
  // in the document yet, so the jump waits for it to render.
  const [pendingControl, setPendingControl] = useState<string | null>(null);
  const revealControl = (anchor: string) => {
    if (pageSplit === 'prototype') {
      setPendingControl(anchor);
      setPageSplit('both');
      return;
    }
    if (focusControlChip(anchor, selectedPath ?? '')) setPendingControl(null);
  };
  useEffect(() => {
    if (pendingControl && focusControlChip(pendingControl, selectedPath ?? '')) setPendingControl(null);
  });

  const flowPaths = useMemo(() => new Set(payload?.pages.filter(page =>
    !isSketchPage(page) && (page.prd?.nodes.length || page.prd?.edges.length || /(?:vertex|edge)="1"/.test(page.prd?.drawio ?? '')),
  ).map(page => page.path)), [payload]);
  const flow = docId === 'prd:flow' && selected && flowPaths.has(selected.path) ? selected.prd : null;
  const design = docId === 'prd:design' && selected && designPaths.has(selected.path);
  const showPage = !projectDoc && !docArticle && !markdownPath && !flow && !design;
  const docTitle = live ? (payload?.project.name || '项目') + ' · 画布' : canvasOpen ? (payload?.project.name || '项目') + ' · 脑图' : design ? selected?.title + ' · 设计稿' : flow ? selected?.title + ' · 流程图' : markdownPath ? markdownTitle : docArticle ? docArticle.title || '功能说明' : projectDoc ? '基础信息' : selected?.title || payload?.project.name || '';
  useEffect(() => {
    if (docTitle) document.title = docTitle;
  }, [docTitle]);

  const setCanvasView = (open: false | 'canvas' | 'canvas2') => {
    setCanvas(open || null);
    const url = new URL(window.location.href);
    if (open) url.searchParams.set('view', open);
    else url.searchParams.delete('view');
    window.history.replaceState(window.history.state, '', url.toString());
  };

  const selectPage = (pagePath: string, child: 'prd:flow' | 'prd:design' | null = null) => {
    if (live) setCanvasView(false);
    if (pagePath !== selectedPath || child) setRects([]);
    setFocus(null);
    setDocId(child);
    setSelectedPath(pagePath);
    const url = new URL(window.location.href);
    if (child) url.searchParams.set('document', child);
    else url.searchParams.delete('document');
    url.searchParams.set('page', pagePath);
    window.history.replaceState(window.history.state, '', url.toString());
  };

  const selectMarkdown = (path: string) => {
    if (live) setCanvasView(false);
    setFocus(null);
    setDocId(`md:${path}`);
    const url = new URL(window.location.href);
    url.searchParams.set('document', `md:${path}`);
    url.searchParams.delete('page');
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
  const markdownFiles = payload.markdownFiles ?? [];
  const pageItems = pages.filter((page) => !isSketchPage(page));
  const sketchItems = pages.filter(isSketchPage);
  const prd = selected?.prd ?? null;
  const openBasicInfo = () => {
    if (live) setCanvasView(false);
    setDocId('prd:project');
    setFocus(null);
    const url = new URL(window.location.href);
    url.searchParams.set('document', 'prd:project');
    url.searchParams.delete('page');
    window.history.replaceState(window.history.state, '', url.toString());
  };
  const isSketch = Boolean(
    selected && (selected.kind === 'sketch' || /\.sketch\.json$/iu.test(selected.path)),
  );
  const splitReady = showPage && !!selected && !isSketch;
  const hidePrototype = splitReady && pageSplit === 'notes';
  const hideNotes = splitReady && pageSplit === 'prototype';
  const confirmed = prd?.rules.filter((rule) => rule.status === 'confirmed').length ?? 0;
  const pending = prd?.rules.filter((rule) => rule.status === 'question').length ?? 0;

  return (
    <div className={`pv-shell${splitReady ? ' pv-shell--split' : ''}${hideNotes ? ' pv-shell--prototype-only' : ''}${sidebarOpen ? '' : ' pv-shell--no-sidebar'}${device === 'desktop' && splitReady && !hideNotes ? ' pv-shell--desktop' : ''}`}>
      {!sidebarOpen ? (
        <button type="button" className="pv-pane-float" aria-label="展开侧栏" title="展开侧栏" data-testid="pv-sidebar-open"
          onClick={() => setSidebarOpen(true)}><Icon name="panel-left" size={15} /></button>
      ) : null}
      {sidebarOpen ? <aside className="pv-sidebar" aria-label="项目页面">
        <header className="pv-sidebar__head">
          <div className="pv-sidebar__bar">
            <span className="pv-eyebrow">PRD 预览</span>
            <button type="button" className="pv-pane-toggle" aria-label="收起侧栏" title="收起侧栏" data-testid="pv-sidebar-close"
              onClick={() => setSidebarOpen(false)}><Icon name="panel-left" size={15} /></button>
          </div>
          <h1 className="pv-project">{payload.project.name || payload.project.id}</h1>
          <span className="pv-count">
            {pageItems.length} 个页面{sketchItems.length > 0 ? ` · ${sketchItems.length} 个白板` : ''}
          </span>
          <div className="pv-view-switch" role="group" aria-label="预览视图">
            <button type="button" className={!canvasOpen && !live ? 'is-active' : ''} aria-pressed={!canvasOpen && !live} onClick={() => setCanvasView(false)}>阅读</button>
            <button type="button" className={live ? 'is-active' : ''} aria-pressed={live} onClick={() => setCanvasView('canvas2')}>画布</button>
            <button type="button" className={canvasOpen ? 'is-active' : ''} aria-pressed={canvasOpen} onClick={() => setCanvasView('canvas')}>脑图</button>
          </div>
        </header>
        <ProjectFileTree
          files={treeFiles}
          meta={pageMeta}
          selectedPath={showPage ? selectedPath : null}
          onSelectFile={(file) => selectPage(file.path)}
          renderChild={file => {
            if (!flowPaths.has(file.path) && !designPaths.has(file.path)) return null;
            const active = flow && selectedPath === file.path;
            const designing = design && selectedPath === file.path;
            return <>
              {designPaths.has(file.path) && <button type="button" className={designing ? 'pv-nav-item is-active' : 'pv-nav-item'}
                aria-current={designing ? 'page' : undefined} onClick={() => selectPage(file.path, 'prd:design')}>
                <Icon name="eye" size={16} />
                <span className="pv-nav-item__name">设计稿</span>
              </button>}
              {flowPaths.has(file.path) && <button type="button" className={active ? 'pv-nav-item is-active' : 'pv-nav-item'}
                aria-current={active ? 'page' : undefined} onClick={() => selectPage(file.path, 'prd:flow')}>
                <Icon name="fork" size={16} />
                <span className="pv-nav-item__name">流程图</span>
              </button>}
            </>;
          }}
          leading={<>
            {/* 基础信息 stands on its own: each page's 功能说明 is read inside its page,
                so listing every article again only repeated the page list below it. */}
            <div className="pv-doc-row">
              <button type="button" className={`pv-nav-item od-tooltip${projectDoc ? ' is-active' : ''}`}
                aria-current={projectDoc ? 'page' : undefined} title="基础信息" data-tooltip="基础信息"
                data-tooltip-placement="right" onClick={openBasicInfo}>
                <Icon name="file-text" size={16} />
                <span className="pv-nav-item__name">基础信息</span>
              </button>
            </div>
            {markdownFiles.length > 0 ? (
              <PreviewDocsGroup
                docs={markdownFiles.map((file) => ({
                  id: `md:${file.path}`,
                  title: file.title,
                  path: file.path,
                  active: markdownPath === file.path,
                  onSelect: () => selectMarkdown(file.path),
                }))}
                label="Markdown 文档"
                testId="pv-group-markdown-docs"
              />
            ) : null}
          </>}
        />
        {pages.length === 0 ? (
          <p className="pv-sidebar__empty">这个项目还没有可预览的页面或白板。</p>
        ) : null}
      </aside> : null}

      {live ? (
        <LiveCanvas key={scope} projectId={projectId} pages={pageItems} query={workspaceQuery()} onOpen={selectPage} />
      ) : canvasOpen ? (
        <PreviewCanvas projectId={projectId} projectName={payload.project.name || payload.project.id}
          pages={pages}
          onOpenPage={(pagePath) => { selectPage(pagePath); setCanvasView(false); }}
          onClose={() => setCanvasView(false)} />
      ) : (
      <>
      {flow && <FlowPreview key={selectedPath} prd={flow} title={docTitle} />}
      {design && selected && <DesignEditor key={selected.path} scope={scope} path={selected.path} />}
      {splitReady && !hidePrototype && <PrototypePane key={selected.path} projectId={projectId} query={workspaceQuery()} target={target}
        rules={prd?.rules ?? NO_RULES} pins={docPinAnchors} docBadges={docPins} onPinSelect={revealControl} onRects={setRects} selected={focus?.id ?? null} onSelect={id => {
          if (!id) return;
          setFocus({ id });
          document.getElementById('pv-rule-' + id)?.scrollIntoView?.({ block: 'nearest' });
        }} {...(device ? { device } : {})} onDeviceDetect={next => setDetectedDevice(next)} />}
      {showPage && selected && isSketch ? (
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
      {design || flow || (showPage && isSketch) || hideNotes ? null : (
      <main className={`pv-main${projectDoc || docArticle || pageArticle || markdownPath ? ' pv-main--project' : ''}${splitReady && pageSplit === 'notes' ? ' pv-main--solo' : ''}`} key={markdownPath ? 'markdown:' + markdownPath : docArticle ? 'linked-doc:' + docIndex : projectDoc ? 'project-doc' : 'doc:' + selectedPath}>
        {splitReady ? (
          <button type="button" className="pv-pane-toggle pv-pane-toggle--notes" aria-label="收起说明" title="收起说明" data-testid="pv-notes-close"
            onClick={() => setPageSplit('prototype')}><Icon name="layout-right" size={15} /></button>
        ) : null}
        {markdownPath ? (
          <article className="pv-article">
            <header className="pv-article__head">
              <p className="pv-path">{markdownPath}</p>
              <h2 className="pv-title">{markdownTitle}</h2>
              <div className="pv-meta">
                <span>Markdown</span>
              </div>
            </header>
            {markdownDoc?.path === markdownPath && markdownDoc.error ? (
              <p className="pv-empty" role="alert">{markdownDoc.error}</p>
            ) : !markdownDoc || markdownDoc.path !== markdownPath || markdownDoc.text === null ? (
              <p className="pv-empty">正在加载文档…</p>
            ) : markdownDoc.text.trim() ? (
              <div className="oneprd-markdown">{renderMarkdown(markdownDoc.text)}</div>
            ) : (
              <p className="pv-empty">这个文档还没有内容。</p>
            )}
          </article>
        ) : docArticle ? (
          <article className="pv-article">
            <header className="pv-article__head">
              <p className="pv-path">{docArticle.page || '功能说明'}</p>
              <h2 className="pv-title">{docArticle.title || '功能说明'}</h2>
            </header>
            <BasicDoc projectId={projectId} draft={{ html: docArticle.html }} editable={false} preview />
          </article>
        ) : projectDoc ? (
          <article className="pv-article">
            <header className="pv-article__head">
              <p className="pv-path">文档汇总</p>
              <h2 className="pv-title">基础信息</h2>
              <div className="pv-meta">
                <span>{pages.filter((page) => page.prd).length} 个页面</span>
                <span>{pages.reduce((sum, page) => sum + (page.prd?.rules.length ?? 0), 0)} 条需求</span>
              </div>
            </header>
            {draft ? <BasicDoc projectId={projectId} draft={draft} editable={false} preview /> : <p className="pv-empty">正在加载文档…</p>}
          </article>
        ) : selected ? (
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
              <PageDocument prd={prd} rects={rects} active={focus?.id ?? null} onLocate={id => {
                setFocus({ id });
                document.querySelector('.pv-shell .oneprd-prototype')?.scrollIntoView?.({ block: 'nearest' });
              }} />
            ) : null}
            {pageArticle ? (
              <section className="pv-section pv-page-notes" aria-label="页面功能说明">
                <h3 className="pv-section__title">页面功能说明</h3>
                <BasicDoc projectId={projectId} draft={{ html: pageArticle.html }} editable={false} preview />
              </section>
            ) : null}
            {!prd && !pageArticle ? (
              <p className="pv-empty">
                这个页面还没有保存的 PRD 信息，在项目中打开页面并保存需求后会显示在这里。
              </p>
            ) : null}
          </article>
        ) : (
          <p className="pv-empty">这个项目还没有可预览的页面或白板。</p>
        )}
      </main>
      )}
      {splitReady ? (
        <div className="pv-dock">
          {!hidePrototype ? (
            <div className="pv-split-switch" role="group" aria-label="原型尺寸">
              <button type="button" className={deviceChoice === 'auto' ? 'is-active' : ''} aria-pressed={deviceChoice === 'auto'} onClick={() => setDeviceChoice('auto')}>自动</button>
              <button type="button" className={deviceChoice === 'mobile' ? 'is-active' : ''} aria-pressed={deviceChoice === 'mobile'} onClick={() => setDeviceChoice('mobile')}>手机</button>
              <button type="button" className={deviceChoice === 'desktop' ? 'is-active' : ''} aria-pressed={deviceChoice === 'desktop'} onClick={() => setDeviceChoice('desktop')}>桌面</button>
            </div>
          ) : null}
          <div className="pv-split-switch" role="group" aria-label="预览显示范围">
            <button type="button" className={pageSplit === 'both' ? 'is-active' : ''} aria-pressed={pageSplit === 'both'} onClick={() => setPageSplit('both')}>原型 + 说明</button>
            <button type="button" className={pageSplit === 'prototype' ? 'is-active' : ''} aria-pressed={pageSplit === 'prototype'} onClick={() => setPageSplit('prototype')}>仅原型</button>
            <button type="button" className={pageSplit === 'notes' ? 'is-active' : ''} aria-pressed={pageSplit === 'notes'} onClick={() => setPageSplit('notes')}>仅说明</button>
          </div>
        </div>
      ) : null}
      </>
      )}
    </div>
  );
}
