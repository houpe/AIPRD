import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  FileText,
  Image as ImageIcon,
  Layers,
  Maximize2,
  Workflow,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { appendResourceQuery } from '../collab/workspace-identity';
import { fetchProjectPreviewBaseHref, projectRawUrl } from '../providers/registry';
import { buildSrcdoc } from '../runtime/srcdoc';
import { useDesignRevision } from './design-preview';
import { SketchPreview } from '../components/SketchPreview';
import { Icon } from '../components/Icon';
import type { PreviewPage } from './ProjectPreviewPage';
import './PreviewCanvas.css';

export type CanvasMode = 'mindmap' | 'snapshot';
export type CanvasNodeKind = 'project' | 'group' | 'page' | 'board' | 'flow';

export type CanvasNode = {
  id: string;
  kind: CanvasNodeKind;
  title: string;
  subtitle?: string;
  pagePath?: string;
  parentId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  ruleCount?: number;
  order: number;
};

export type CanvasEdge = {
  id: string;
  from: string;
  to: string;
  kind: 'hierarchy' | 'flow';
};

export type CanvasLayout = {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  bounds: { x: number; y: number; width: number; height: number };
};

const GAPS: Record<CanvasMode, { x: number; y: number }> = {
  mindmap: { x: 88, y: 18 },
  snapshot: { x: 88, y: 28 },
};

function isBoard(page: PreviewPage): boolean {
  return page.kind === 'sketch' || /\.sketch\.json$/iu.test(page.path);
}

function nodeSize(kind: CanvasNodeKind, mode: CanvasMode): { width: number; height: number } {
  if (kind === 'project') return { width: 220, height: 58 };
  if (kind === 'group') return { width: 136, height: 42 };
  if (kind === 'flow') return { width: 176, height: 38 };
  if (kind === 'board') return mode === 'snapshot' ? { width: 244, height: 218 } : { width: 214, height: 62 };
  return mode === 'snapshot' ? { width: 244, height: 218 } : { width: 224, height: 62 };
}

/** Build the preview canvas graph: project → pages/boards → PRD flow steps. */
export function buildCanvasLayout(pages: PreviewPage[], projectName: string, mode: CanvasMode): CanvasLayout {
  const nodes: CanvasNode[] = [{
    id: 'project',
    kind: 'project',
    title: projectName || '项目',
    subtitle: `${pages.length} 个页面/白板`,
    parentId: null,
    x: 0, y: 0,
    ...nodeSize('project', mode),
    order: 0,
  }];
  const edges: CanvasEdge[] = [];
  const pageChildren = pages.filter((page) => !isBoard(page));
  const boardChildren = pages.filter(isBoard);
  const groups: Array<{ id: string; title: string; kind: 'page' | 'board'; items: PreviewPage[]; order: number }> = [];
  if (pageChildren.length) groups.push({ id: 'group:page', title: `页面 · ${pageChildren.length}`, kind: 'page', items: pageChildren, order: 0 });
  if (boardChildren.length) groups.push({ id: 'group:board', title: `白板 · ${boardChildren.length}`, kind: 'board', items: boardChildren, order: 1 });
  for (const group of groups) {
    nodes.push({
      id: group.id,
      kind: 'group',
      title: group.title,
      parentId: 'project',
      x: 0, y: 0,
      ...nodeSize('group', mode),
      order: group.order,
    });
    edges.push({ id: `edge:project:${group.id}`, from: 'project', to: group.id, kind: 'hierarchy' });
    group.items.forEach((page, index) => {
      const id = `page:${page.path}`;
      const kind: CanvasNodeKind = isBoard(page) ? 'board' : 'page';
      nodes.push({
        id,
        kind,
        title: page.title || page.path,
        subtitle: page.path,
        pagePath: page.path,
        parentId: group.id,
        x: 0, y: 0,
        ...nodeSize(kind, mode),
        ruleCount: page.prd?.rules.length ?? 0,
        order: index,
      });
      edges.push({ id: `edge:${group.id}:${id}`, from: group.id, to: id, kind: 'hierarchy' });
      if (mode !== 'mindmap' || !page.prd?.nodes.length) return;
      for (const step of page.prd.nodes) {
        const flowId = `flow:${page.path}:${step.id}`;
        nodes.push({
          id: flowId,
          kind: 'flow',
          title: step.label || '未命名步骤',
          subtitle: page.title,
          pagePath: page.path,
          parentId: id,
          x: 0, y: 0,
          ...nodeSize('flow', mode),
          ruleCount: step.ruleIds.length,
          order: nodes.filter((node) => node.parentId === id).length,
        });
        edges.push({ id: `edge:${id}:${flowId}`, from: id, to: flowId, kind: 'hierarchy' });
      }
      const prefix = `flow:${page.path}:`;
      for (const edge of page.prd.edges) {
        const from = prefix + edge.from;
        const to = prefix + edge.to;
        if (!nodes.some((node) => node.id === from) || !nodes.some((node) => node.id === to)) continue;
        edges.push({ id: `flow-edge:${page.path}:${edge.from}:${edge.to}`, from, to, kind: 'flow' });
      }
    });
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const children = new Map<string, CanvasNode[]>();
  for (const node of nodes) {
    if (!node.parentId) continue;
    const list = children.get(node.parentId) ?? [];
    list.push(node);
    children.set(node.parentId, list);
  }
  for (const list of children.values()) list.sort((left, right) => left.order - right.order);
  const root = nodes[0]!;
  const gaps = GAPS[mode];
  const spans = new Map<string, number>();
  const span = (node: CanvasNode): number => {
    const cached = spans.get(node.id);
    if (cached !== undefined) return cached;
    const kids = children.get(node.id) ?? [];
    const kidsSpan = kids.reduce((sum, child, index) => sum + span(child) + (index ? gaps.y : 0), 0);
    const value = Math.max(node.height, kidsSpan);
    spans.set(node.id, value);
    return value;
  };
  const place = (node: CanvasNode, x: number, centerY: number) => {
    node.x = Math.round(x);
    node.y = Math.round(centerY - node.height / 2);
    const kids = children.get(node.id) ?? [];
    if (!kids.length) return;
    const total = kids.reduce((sum, child, index) => sum + span(child) + (index ? gaps.y : 0), 0);
    let cursor = centerY - total / 2;
    for (const child of kids) {
      const childSpan = span(child);
      place(child, node.x + node.width + gaps.x, cursor + childSpan / 2);
      cursor += childSpan + gaps.y;
    }
  };
  place(root, 0, 0);
  const minX = Math.min(...nodes.map((node) => node.x));
  const minY = Math.min(...nodes.map((node) => node.y));
  const maxX = Math.max(...nodes.map((node) => node.x + node.width));
  const maxY = Math.max(...nodes.map((node) => node.y + node.height));
  return {
    nodes,
    edges: edges.filter((edge) => byId.has(edge.from) && byId.has(edge.to)),
    bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  };
}

function edgePath(from: CanvasNode, to: CanvasNode): string {
  const x1 = from.x + from.width;
  const y1 = from.y + from.height / 2;
  const x2 = to.x;
  const y2 = to.y + to.height / 2;
  const bend = Math.max(28, (x2 - x1) * 0.5);
  return `M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`;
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

function CanvasPageFrame({ projectId, page, query }: { projectId: string; page: PreviewPage; query: string }) {
  const [source, setSource] = useState<string | null>();
  const revision = useDesignRevision(projectId, page.path);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const url = projectRawUrl(projectId, page.path);
    void Promise.all([
      fetch(query ? appendResourceQuery(url, query) : url, { signal, cache: 'no-store' })
        .then(response => response.ok ? response.text() : null),
      fetchProjectPreviewBaseHref(projectId, page.path),
    ]).then(([html, scope]) => {
      if (signal.aborted) return;
      if (html === null) {
        setSource(null);
        return;
      }
      const folder = page.path.slice(0, page.path.lastIndexOf('/') + 1);
      const baseHref = scope?.href ?? new URL(projectRawUrl(projectId, folder), window.location.href).href;
      setSource(buildSrcdoc(html, { baseHref, aiprdBridge: false, previewFocusGuard: false }));
    }).catch(() => { if (!signal.aborted) setSource(null); });
    return () => controller.abort();
  }, [projectId, page.path, query, revision]);
  if (source === undefined) return <span className="pvc-shot__empty">加载中…</span>;
  if (source === null) return <span className="pvc-shot__empty">暂无预览</span>;
  return (
    <div className="pvc-shot">
      <iframe title={page.path} sandbox="allow-scripts" srcDoc={source} tabIndex={-1} />
    </div>
  );
}

function kindLabel(kind: CanvasNodeKind): string {
  if (kind === 'project') return '项目';
  if (kind === 'group') return '分类';
  if (kind === 'board') return '白板';
  if (kind === 'flow') return '流程步骤';
  return '页面';
}

export function PreviewCanvas({
  projectId,
  projectName,
  pages,
  onOpenPage,
  onClose,
}: {
  projectId: string;
  projectName: string;
  pages: PreviewPage[];
  onOpenPage: (pagePath: string, ruleId?: string) => void;
  onClose: () => void;
}) {
  const [mode, setMode] = useState<CanvasMode>('mindmap');
  const [view, setView] = useState({ x: 0, y: 0, scale: 1 });
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panning, setPanning] = useState(false);
  const viewportRef = useRef<HTMLDivElement>(null);
  const panRef = useRef<{ pointerId: number; startX: number; startY: number; originX: number; originY: number } | null>(null);
  const query = useMemo(() => workspaceQuery(), []);
  const graph = useMemo(() => buildCanvasLayout(pages, projectName, mode), [pages, projectName, mode]);
  const byId = useMemo(() => new Map(graph.nodes.map((node) => [node.id, node])), [graph]);
  const pageByPath = useMemo(() => new Map(pages.map((page) => [page.path, page])), [pages]);
  const selected = selectedId ? byId.get(selectedId) : undefined;
  const selectedPage = selected?.pagePath ? pageByPath.get(selected.pagePath) : undefined;

  const fit = useCallback(() => {
    const el = viewportRef.current;
    const width = el?.clientWidth || 1000;
    const height = el?.clientHeight || 680;
    const pad = 64;
    const bounds = graph.bounds;
    const scale = Math.min(1.1, Math.max(0.35, Math.min(
      (width - pad * 2) / Math.max(bounds.width, 1),
      (height - pad * 2) / Math.max(bounds.height, 1),
    )));
    setView({
      scale,
      x: (width - bounds.width * scale) / 2 - bounds.x * scale,
      y: (height - bounds.height * scale) / 2 - bounds.y * scale,
    });
  }, [graph.bounds]);

  useEffect(() => {
    fit();
    setSelectedId(null);
  }, [fit]);

  useLayoutEffect(() => {
    const el = viewportRef.current;
    if (!el) return undefined;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = el.getBoundingClientRect();
        const px = event.clientX - rect.left;
        const py = event.clientY - rect.top;
        setView((current) => {
          const scale = Math.min(2.4, Math.max(0.3, current.scale * Math.exp(-event.deltaY * 0.0015)));
          const worldX = (px - current.x) / current.scale;
          const worldY = (py - current.y) / current.scale;
          return { scale, x: px - worldX * scale, y: py - worldY * scale };
        });
      } else {
        setView((current) => ({ ...current, x: current.x - event.deltaX, y: current.y - event.deltaY }));
      }
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const zoomBy = (factor: number) => {
    const el = viewportRef.current;
    const cx = (el?.clientWidth ?? 1000) / 2;
    const cy = (el?.clientHeight ?? 680) / 2;
    setView((current) => {
      const scale = Math.min(2.4, Math.max(0.3, current.scale * factor));
      const ratio = scale / current.scale;
      return { scale, x: cx - (cx - current.x) * ratio, y: cy - (cy - current.y) * ratio };
    });
  };

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    if ((event.target as HTMLElement).closest('.pvc-node, .pvc-toolbar, .pvc-inspector')) return;
    setSelectedId(null);
    event.currentTarget.setPointerCapture(event.pointerId);
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: view.x,
      originY: view.y,
    };
    setPanning(true);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const pan = panRef.current;
    if (!pan || pan.pointerId !== event.pointerId) return;
    setView((current) => ({
      ...current,
      x: pan.originX + event.clientX - pan.startX,
      y: pan.originY + event.clientY - pan.startY,
    }));
  };

  const endPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (panRef.current?.pointerId !== event.pointerId) return;
    panRef.current = null;
    setPanning(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const openNode = (node: CanvasNode) => {
    if (node.pagePath) onOpenPage(node.pagePath);
  };

  return (
    <section className={`pvc-shell${panning ? ' is-panning' : ''}`} aria-label="原型画布">
      <header className="pvc-toolbar">
        <button type="button" className="pvc-tool-btn" onClick={onClose} aria-label="返回预览">
          <ArrowLeft size={15} />
          <span>返回预览</span>
        </button>
        <strong className="pvc-toolbar__title" title={projectName}>{projectName} · 原型画布</strong>
        <div className="pvc-segment" role="group" aria-label="画布视图">
          <button type="button" className={mode === 'mindmap' ? 'is-active' : ''} aria-pressed={mode === 'mindmap'} onClick={() => setMode('mindmap')}>
            <Workflow size={14} />思维导图
          </button>
          <button type="button" className={mode === 'snapshot' ? 'is-active' : ''} aria-pressed={mode === 'snapshot'} onClick={() => setMode('snapshot')}>
            <ImageIcon size={14} />页面快照
          </button>
        </div>
        <span className="pvc-toolbar__spacer" />
        <button type="button" className="pvc-tool-btn pvc-icon-btn" onClick={() => zoomBy(1 / 1.15)} aria-label="缩小" title="缩小 Ctrl+-">
          <ZoomOut size={15} />
        </button>
        <button type="button" className="pvc-zoom-value" onClick={() => setView((current) => ({ ...current, scale: 1 }))} title="恢复 100%">
          {Math.round(view.scale * 100)}%
        </button>
        <button type="button" className="pvc-tool-btn pvc-icon-btn" onClick={() => zoomBy(1.15)} aria-label="放大" title="放大 Ctrl++">
          <ZoomIn size={15} />
        </button>
        <button type="button" className="pvc-tool-btn" onClick={fit} aria-label="适应画布" title="适应画布">
          <Maximize2 size={14} />
          <span>适应画布</span>
        </button>
      </header>
      <div
        ref={viewportRef}
        className={`pvc-viewport${panning ? ' is-panning' : ''}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div
          className="pvc-world"
          style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})` }}
        >
          <svg className="pvc-edges" aria-hidden="true">
            {graph.edges.map((edge) => {
              const from = byId.get(edge.from);
              const to = byId.get(edge.to);
              if (!from || !to) return null;
              return (
                <path
                  key={edge.id}
                  d={edgePath(from, to)}
                  className={edge.kind === 'flow' ? 'pvc-edge pvc-edge--flow' : 'pvc-edge pvc-edge--hierarchy'}
                />
              );
            })}
          </svg>
          {graph.nodes.map((node) => {
            const page = node.pagePath ? pageByPath.get(node.pagePath) : undefined;
            const isSnapshot = mode === 'snapshot' && (node.kind === 'page' || node.kind === 'board');
            const KindIcon = node.kind === 'project' ? Layers : node.kind === 'board' ? ImageIcon : node.kind === 'flow' ? Workflow : FileText;
            return (
              <button
                key={node.id}
                type="button"
                className={`pvc-node pvc-node--${node.kind}${selectedId === node.id ? ' is-selected' : ''}${isSnapshot ? ' is-snapshot' : ''}`}
                style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
                data-node-id={node.id}
                aria-pressed={selectedId === node.id}
                onClick={(event) => {
                  event.stopPropagation();
                  setSelectedId(node.id);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  openNode(node);
                }}
              >
                <span className="pvc-node__head">
                  <span className="pvc-node__type">
                    <KindIcon size={12} />
                    {kindLabel(node.kind)}
                  </span>
                  <strong className="pvc-node__title" title={node.title}>{node.title}</strong>
                  {!!node.ruleCount && <span className="pvc-node__badge">{node.ruleCount}</span>}
                </span>
                {isSnapshot && page ? (
                  isBoard(page) ? (
                    <span className="pvc-shot pvc-shot--sketch">
                      {page.sketchText?.trim() ? (
                        <SketchPreview projectId={projectId} file={{ kind: 'sketch', name: page.path, mtime: 0 }} sketchText={page.sketchText} />
                      ) : <span className="pvc-shot__empty">白板暂无内容</span>}
                    </span>
                  ) : (
                    <CanvasPageFrame projectId={projectId} page={page} query={query} />
                  )
                ) : node.subtitle ? (
                  <span className="pvc-node__subtitle" title={node.subtitle}>{node.subtitle}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        <div className="pvc-legend" aria-hidden="true">
          <span><i className="pvc-dot pvc-dot--page" />页面/项目</span>
          <span><i className="pvc-dot pvc-dot--board" />白板</span>
          <span><i className="pvc-dot pvc-dot--flow" />PRD 流程</span>
          <span>滚轮平移 · Ctrl+滚轮缩放 · 双击节点打开</span>
        </div>
        {selected && (
          <aside className="pvc-inspector" aria-label="画布节点详情">
            <header>
              <div>
                <span>{kindLabel(selected.kind)}</span>
                <strong title={selected.title}>{selected.title}</strong>
              </div>
              <button type="button" className="pvc-tool-btn pvc-icon-btn" aria-label="关闭详情" onClick={() => setSelectedId(null)}>
                <Icon name="close" size={14} />
              </button>
            </header>
            {selected.pagePath && (
              <div className="pvc-field">
                <label>文件路径</label>
                <p>{selected.pagePath}</p>
              </div>
            )}
            {selectedPage?.prd && (
              <div className="pvc-field">
                <label>PRD 概览</label>
                <p>{selectedPage.prd.rules.length} 条需求 · {selectedPage.prd.nodes.length} 个流程步骤</p>
              </div>
            )}
            {selectedPage?.prd?.rules.length ? (
              <div className="pvc-field">
                <label>需求规则</label>
                <ul className="pvc-rule-list">
                  {selectedPage.prd.rules.map((rule) => (
                    <li key={rule.id}>
                      <span>#{rule.number}</span>{rule.title || '未命名需求'}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {selectedPage?.prd?.nodes.length ? (
              <div className="pvc-field">
                <label>流程步骤</label>
                <ol className="pvc-flow-list">
                  {selectedPage.prd.nodes.map((step) => <li key={step.id}>{step.label || '未命名步骤'}</li>)}
                </ol>
              </div>
            ) : null}
            {selected.pagePath && (
              <div className="pvc-inspector__actions">
                <button type="button" className="pvc-primary" onClick={() => onOpenPage(selected.pagePath!)}>
                  在预览中打开
                </button>
              </div>
            )}
          </aside>
        )}
      </div>
    </section>
  );
}
