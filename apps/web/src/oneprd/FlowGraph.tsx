// 流程图（类 draw.io 画布）：默认 1:1 可平移缩放；节点可拖动、双击改名，
// 从节点底部圆点拖到另一节点连线，双击连线或标签改条件。
import { useEffect, useId, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement, type ReactNode } from 'react';

import { useI18n } from '../i18n';
import type { Locale } from '../i18n/types';
import { oneprdEditorText } from './editor-i18n';
import { graphLayout, LABEL_HEIGHT, LABEL_PAD, LABEL_ROW, NODE_SIZE, type FlowEdge, type FlowNode, type PositionedEdge, type PositionedNode } from './flow-model';
import styles from './FlowGraph.module.css';

export interface FlowGraphProps {
  nodes: readonly FlowNode[];
  edges: readonly FlowEdge[];
  activeNode: string | null;
  activeEdge?: FlowEdge | null;
  actions?: ReactNode;
  onSelectEdge?: (edge: FlowEdge) => void;
  onEditEdge?: (edge: FlowEdge, label: string) => void;
  onAddNode?: (connected: boolean) => FlowNode;
  onMove?: (id: string, point: Point) => void;
  onReset?: () => void;
  onOpenNode?: (nodeId: string) => void;
  onSelectNode: (nodeId: string) => void;
  onRenameNode?: (nodeId: string, label: string) => void;
  onRenameEdge?: (from: string, to: string, label: string) => void;
  onAddEdge?: (from: string, to: string) => void;
  /** 文档内嵌的紧凑只读视图：不渲染工具栏和引导条。 */
  compact?: boolean;
  /** 不显示节点下方的「文档/关联规则」说明。 */
  hideMeta?: boolean;
  locale?: Locale;
}

const PAD = 24;
const SIDE_GAP = 30;
const LANE_GAP = 16;
const MIN_SCALE = 0.3;
const MAX_SCALE = 2;
const DRAG_THRESHOLD = 4;

interface Point {
  x: number;
  y: number;
}

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface LabelBox extends Box {
  text: string;
}

interface EdgeShape {
  key: string;
  edge: PositionedEdge;
  points: [Point, Point, Point, Point];
  label: LabelBox | null;
}

interface GraphGeometry {
  nodes: PositionedNode[];
  shapes: EdgeShape[];
  width: number;
  height: number;
  shift: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += ch.charCodeAt(0) > 0xff ? 12 : 6.7;
  return Math.ceil(width) + 16;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function tally(edges: readonly FlowEdge[], pick: (edge: FlowEdge) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const edge of edges) counts.set(pick(edge), (counts.get(pick(edge)) ?? 0) + 1);
  return counts;
}

// 同一个源的出边在底边上均分、同一个目标的入边在顶边上均分，多条箭头不再扎堆同一处。
// 边标签先落 graphLayout 分好的层间通道里，通道内一行一个；用户拖过节点后再做一次避让。
function shapeEdges(
  nodes: readonly PositionedNode[],
  edges: readonly PositionedEdge[],
  rows: readonly number[],
): EdgeShape[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const corridorTop = (corridor: number) => (rows[corridor] ?? rows[rows.length - 1] ?? 0) + NODE_SIZE.height;
  const laneSeen = new Map<number, number>();
  const sideSeen = new Map<'left' | 'right', number>();
  const outTotal = tally(edges, (edge) => edge.from);
  const inTotal = tally(edges, (edge) => edge.to);
  const outSeen = new Map<string, number>();
  const inSeen = new Map<string, number>();
  const { width, height } = NODE_SIZE;
  const shapes: EdgeShape[] = [];
  edges.forEach((edge, index) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return;
    const outIndex = outSeen.get(edge.from) ?? 0;
    outSeen.set(edge.from, outIndex + 1);
    const inIndex = inSeen.get(edge.to) ?? 0;
    inSeen.set(edge.to, inIndex + 1);
    let points: [Point, Point, Point, Point];
    if (to.y > from.y + height && to.layer - from.layer > 1) {
      // 跨层边不能直穿中间节点：从源侧边出、目标侧边进，向外鼓一条弧。
      const right = (outIndex + inIndex) % 2 === 0;
      const side = right ? 'right' : 'left';
      const lane = sideSeen.get(side) ?? 0;
      sideSeen.set(side, lane + 1);
      const bulge = (SIDE_GAP + lane * LANE_GAP) * (right ? 1 : -1);
      const start = { x: right ? from.x + width : from.x, y: from.y + (height * (outIndex + 1)) / ((outTotal.get(edge.from) ?? 1) + 1) };
      const end = { x: right ? to.x + width : to.x, y: to.y + (height * (inIndex + 1)) / ((inTotal.get(edge.to) ?? 1) + 1) };
      const dy = (end.y - start.y) / 3;
      points = [start, { x: start.x + bulge, y: start.y + dy }, { x: end.x + bulge, y: end.y - dy }, end];
    } else if (to.y > from.y + height) {
      const start = { x: from.x + (width * (outIndex + 1)) / ((outTotal.get(edge.from) ?? 1) + 1), y: from.y + height };
      const end = { x: to.x + (width * (inIndex + 1)) / ((inTotal.get(edge.to) ?? 1) + 1), y: to.y };
      const drop = (end.y - start.y) / 2;
      points = [start, { x: start.x, y: start.y + drop }, { x: end.x, y: end.y - drop }, end];
    } else {
      // 同层、反向或用户拖到同一高度：走侧边弧线，lane 把几条边错开，不贴节点底边穿过。
      const right = to.x + to.y >= from.x + from.y;
      const lane = (outIndex + inIndex) % 3;
      const bulge = (SIDE_GAP + lane * LANE_GAP) * (right ? 1 : -1);
      const start = { x: right ? from.x + width : from.x, y: from.y + (height * (outIndex + 1)) / ((outTotal.get(edge.from) ?? 1) + 1) };
      const end = { x: right ? to.x + width : to.x, y: to.y + (height * (inIndex + 1)) / ((inTotal.get(edge.to) ?? 1) + 1) };
      points = [start, { x: start.x + bulge, y: start.y }, { x: end.x + bulge, y: end.y }, end];
    }
    let label: LabelBox | null = null;
    if (edge.label) {
      const boxWidth = textWidth(edge.label);
      const middleX = (points[0].x + 3 * points[1].x + 3 * points[2].x + points[3].x) / 8;
      let top: number;
      if (!from.offset && !to.offset && typeof edge.corridor === 'number') {
        const lane = laneSeen.get(edge.corridor) ?? 0;
        laneSeen.set(edge.corridor, lane + 1);
        top = corridorTop(edge.corridor) + LABEL_PAD + lane * LABEL_ROW;
      } else {
        top = (points[0].y + 3 * points[1].y + 3 * points[2].y + points[3].y) / 8 - LABEL_HEIGHT / 2;
      }
      label = { x: middleX - boxWidth / 2, y: top, width: boxWidth, height: LABEL_HEIGHT, text: edge.label };
    }
    shapes.push({ key: `${edge.from}-${edge.to}-${index}`, edge, points, label });
  });
  return shapes;
}

function buildGraph(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
  offsets: Readonly<Record<string, Point>>,
): GraphGeometry {
  const laid = graphLayout(nodes, edges);
  // 自动布局的标签使用预留通道，手动移动后跟随曲线中点。
  const rows = [...new Set(laid.nodes.map((node) => node.y))].sort((a, b) => a - b);
  const placed = laid.nodes.map((node) => {
    const offset = Object.hasOwn(offsets, node.id) ? offsets[node.id] : node.offset;
    return offset ? { ...node, offset, x: node.x + offset.x, y: node.y + offset.y } : node;
  });
  const shapes = shapeEdges(placed, laid.edges, rows);
  // 手动拖动后标签可能落到节点或别的标签上，逐行上下挪开。
  const nodeBoxes: Box[] = placed.map((node) => ({ x: node.x, y: node.y, width: NODE_SIZE.width, height: NODE_SIZE.height }));
  const settled: LabelBox[] = [];
  for (const shape of shapes) {
    const label = shape.label;
    if (!label) continue;
    let chosen = label;
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const shift = Math.ceil(attempt / 2) * LABEL_ROW * (attempt % 2 === 0 ? 1 : -1);
      const candidate = { ...label, y: label.y + shift };
      if (!settled.some((other) => overlaps(candidate, other)) && !nodeBoxes.some((box) => overlaps(candidate, box))) {
        chosen = candidate;
        break;
      }
    }
    shape.label = chosen;
    settled.push(chosen);
  }
  const labels = shapes.map((shape) => shape.label).filter((label): label is LabelBox => label !== null);
  const minX = Math.min(
    PAD,
    ...placed.map((node) => node.x),
    ...labels.map((label) => label.x),
    ...shapes.flatMap((shape) => shape.points.map((point) => point.x)),
  );
  const minY = Math.min(
    PAD,
    ...placed.map((node) => node.y),
    ...labels.map((label) => label.y),
    ...shapes.flatMap((shape) => shape.points.map((point) => point.y)),
  );
  const dx = minX < PAD ? PAD - minX : 0;
  const dy = minY < PAD ? PAD - minY : 0;
  if (dx > 0 || dy > 0) {
    for (const node of placed) {
      node.x += dx;
      node.y += dy;
    }
    for (const shape of shapes) for (const point of shape.points) {
      point.x += dx;
      point.y += dy;
    }
    for (const label of labels) {
      label.x += dx;
      label.y += dy;
    }
  }
  const width = Math.max(
    PAD * 2,
    ...placed.map((node) => node.x + NODE_SIZE.width + PAD),
    ...labels.map((label) => label.x + label.width + PAD),
    ...shapes.flatMap((shape) => shape.points.map((point) => point.x + PAD)),
  );
  const height = Math.max(
    180,
    ...placed.map((node) => node.y + NODE_SIZE.height + PAD),
    ...labels.map((label) => label.y + label.height + PAD),
    ...shapes.flatMap((shape) => shape.points.map((point) => point.y + PAD)),
  );
  return { nodes: placed, shapes, width, height, shift: dx };
}

function curveMiddle(points: [Point, Point, Point, Point]): Point {
  const [p0, p1, p2, p3] = points;
  return {
    x: (p0.x + 3 * p1.x + 3 * p2.x + p3.x) / 8,
    y: (p0.y + 3 * p1.y + 3 * p2.y + p3.y) / 8,
  };
}

export function FlowGraph({
  nodes,
  edges,
  activeNode,
  activeEdge,
  actions,
  onSelectEdge,
  onEditEdge,
  onAddNode,
  onMove,
  onReset,
  onOpenNode,
  onSelectNode,
  onRenameNode,
  onRenameEdge,
  onAddEdge,
  compact,
  hideMeta,
  locale,
}: FlowGraphProps): ReactElement {
  const i18n = useI18n();
  const text = oneprdEditorText(locale ?? i18n.locale);
  const [offsets, setOffsets] = useState<Record<string, Point>>({});
  const geometry = useMemo(() => buildGraph(nodes, edges, offsets), [nodes, edges, offsets]);
  const autoNodes = useMemo(() => graphLayout(nodes, edges).nodes, [nodes, edges]);
  const [manualScale, setManualScale] = useState(1);
  const [fitted, setFitted] = useState(false);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const autoFitRef = useRef(false);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [linkingFrom, setLinkingFrom] = useState<string | null>(null);
  const [linkPoint, setLinkPoint] = useState<Point | null>(null);
  const [editNode, setEditNode] = useState<{ id: string; value: string } | null>(null);
  const [editEdge, setEditEdge] = useState<{ edge: FlowEdge; value: string; x: number; y: number; width: number } | null>(null);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; base: Point; offset?: Point } | null>(null);
  const suppressClickRef = useRef<string | null>(null);
  const arrowId = `flow-arrow-${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const measure = () => setViewport({ width: element.clientWidth, height: element.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // 默认 1:1；容器装不下时首屏自动适应，保证整条流程可见，用户仍可手动缩放。
  const fitScale =
    viewport.width > 0
      ? clamp(
          Math.min(viewport.width / geometry.width, viewport.height > 0 ? viewport.height / geometry.height : 1),
          MIN_SCALE,
          1,
        )
      : 1;
  useEffect(() => {
    if (autoFitRef.current || viewport.width === 0) return;
    autoFitRef.current = true;
    if (geometry.width > viewport.width || geometry.height > viewport.height) setFitted(true);
  }, [geometry, viewport]);
  const scale = fitted ? fitScale : manualScale;
  // 按自动布局预留两侧空间，拖动过程中画布原点固定。
  const span = Math.max(0, ...autoNodes.map(node => node.x + NODE_SIZE.width + PAD));
  const inset = Math.max(0, (viewport.width / scale - span) / 2);
  const left = Math.max(0, inset - geometry.shift) * scale;
  const zoom = (next: number) => {
    setFitted(false);
    setManualScale(clamp(next, MIN_SCALE, MAX_SCALE));
  };

  useEffect(() => {
    if (!draggingId) return;
    const move = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.id !== draggingId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.offset && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      if (!drag.offset) {
        setManualScale(scale);
        setFitted(false);
      }
      const origin = autoNodes.find((node) => node.id === drag.id);
      const minX = origin ? PAD - origin.x - inset : 0;
      const minY = origin ? PAD - origin.y : 0;
      const offset = { x: Math.max(minX, drag.base.x + dx / scale), y: Math.max(minY, drag.base.y + dy / scale) };
      drag.offset = offset;
      setOffsets(previous => ({ ...previous, [drag.id]: offset }));
    };
    const up = (event: PointerEvent) => {
      const drag = dragRef.current;
      if (event.type === 'pointercancel') {
        setOffsets({});
      } else if (drag?.offset) {
        suppressClickRef.current = drag.id;
        if (onMove) {
          onMove(drag.id, drag.offset);
          setOffsets({});
        }
      }
      dragRef.current = null;
      setDraggingId(null);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
  }, [draggingId, scale, autoNodes, onMove, inset]);

  const toCanvas = (clientX: number, clientY: number): Point => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX / scale, y: clientY / scale };
    return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
  };

  useEffect(() => {
    if (!linkingFrom) return;
    const move = (event: PointerEvent) => setLinkPoint(toCanvas(event.clientX, event.clientY));
    const up = (event: PointerEvent) => {
      setLinkingFrom(null);
      setLinkPoint(null);
      if (event.type === 'pointercancel') return;
      const point = toCanvas(event.clientX, event.clientY);
      const target = geometry.nodes.find(
        (node) =>
          node.id !== linkingFrom &&
          point.x >= node.x &&
          point.x <= node.x + NODE_SIZE.width &&
          point.y >= node.y &&
          point.y <= node.y + NODE_SIZE.height,
      );
      if (target) onAddEdge?.(linkingFrom, target.id);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- toCanvas 跟随 scale 变化，scale 已在依赖里
  }, [linkingFrom, geometry, scale, onAddEdge]);

  useEffect(() => {
    const element = viewportRef.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const next = clamp(scale * (event.deltaY < 0 ? 1.1 : 1 / 1.1), MIN_SCALE, MAX_SCALE);
      const rect = element.getBoundingClientRect();
      const offsetX = event.clientX - rect.left;
      const offsetY = event.clientY - rect.top;
      const contentX = (element.scrollLeft + offsetX) / scale;
      const contentY = (element.scrollTop + offsetY) / scale;
      setFitted(false);
      setManualScale(next);
      const apply = () => {
        element.scrollLeft = contentX * next - offsetX;
        element.scrollTop = contentY * next - offsetY;
      };
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(apply);
      else setTimeout(apply, 0);
    };
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [scale]);

  const startPan = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== undefined) return;
    const target = event.target as Element;
    if (target.closest('[data-node],[data-edge],[data-edge-label],[data-handle],button,input,select,textarea')) return;
    const element = viewportRef.current;
    if (!element) return;
    const startX = event.clientX;
    const startY = event.clientY;
    const left = element.scrollLeft;
    const top = element.scrollTop;
    const move = (moveEvent: PointerEvent) => {
      element.scrollLeft = left - (moveEvent.clientX - startX);
      element.scrollTop = top - (moveEvent.clientY - startY);
    };
    const up = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  };

  const startNodeDrag = (event: ReactPointerEvent<HTMLButtonElement>, node: PositionedNode) => {
    if (event.button !== 0 && event.button !== undefined) return;
    suppressClickRef.current = null;
    dragRef.current = {
      id: node.id,
      startX: event.clientX,
      startY: event.clientY,
      base: Object.hasOwn(offsets, node.id) ? offsets[node.id]! : node.offset ?? { x: 0, y: 0 },
    };
    setDraggingId(node.id);
  };

  const startLink = (event: ReactPointerEvent<HTMLButtonElement>, node: PositionedNode) => {
    if (event.button !== 0 && event.button !== undefined) return;
    event.stopPropagation();
    event.preventDefault();
    setLinkingFrom(node.id);
    setLinkPoint({ x: node.x + NODE_SIZE.width / 2, y: node.y + NODE_SIZE.height });
  };

  const openEdgeEdit = (shape: EdgeShape) => {
    if (!onRenameEdge && !onEditEdge) return;
    const middle = curveMiddle(shape.points);
    const box = shape.label;
    const width = Math.max(box?.width ?? 90, 90);
    setEditEdge({
      edge: shape.edge.source,
      value: shape.edge.label,
      x: box ? box.x : middle.x - width / 2,
      y: box ? box.y : middle.y - LABEL_HEIGHT / 2,
      width,
    });
  };

  const commitNodeEdit = () => {
    if (!editNode) return;
    const value = editNode.value.trim();
    const node = geometry.nodes.find((item) => item.id === editNode.id);
    if (value && node && value !== node.label) onRenameNode?.(editNode.id, value);
    setEditNode(null);
  };

  const commitEdgeEdit = () => {
    if (!editEdge) return;
    const { edge, value } = editEdge;
    if (edges.includes(edge) && value !== edge.label) {
      if (onEditEdge) onEditEdge(edge, value);
      else onRenameEdge?.(edge.from, edge.to, value);
    }
    setEditEdge(null);
  };

  const createNode = (connected: boolean) => {
    const node = onAddNode?.(connected);
    if (node) setEditNode({ id: node.id, value: node.label });
  };

  const kindClass = { start: styles.nodeStart, end: styles.nodeEnd, normal: styles.nodeNormal };
  const editingNodeBox = editNode ? geometry.nodes.find((node) => node.id === editNode.id) : null;
  const linkingNode = linkingFrom ? geometry.nodes.find((node) => node.id === linkingFrom) : null;

  return (
    <div className={`${styles.root}${compact ? ` ${styles.compact}` : ''}`} data-scale={scale.toFixed(3)} data-fit={fitted ? 'true' : 'false'}>
      {!compact && <div className={styles.toolbar}>
        {onAddNode ? (
          <div className={styles.controls}>
            <button type="button" className="oneprd-button" onClick={() => createNode(false)}>{text.nodeAdd}</button>
            {(activeNode || activeEdge) && (
              <button type="button" className="oneprd-button oneprd-button--primary" onClick={() => createNode(true)}>
                {activeEdge ? text.edgeInsert : text.nodeNext}
              </button>
            )}
            {actions}
          </div>
        ) : <span className={styles.hint}>{onOpenNode ? text.flowOpen : onRenameNode ? text.flowHint : text.readOnly}</span>}
        <div className={styles.controls}>
          <button
            type="button"
            className={styles.zoomButton}
            disabled={!Object.keys(offsets).length && !(onReset && nodes.some(node => node.offset))}
            onClick={() => {
              setOffsets({});
              onReset?.();
              setFitted(true);
            }}
          >
            {text.layoutReset}
          </button>
          <div className={styles.zoom} role="group" aria-label={text.tabFlow}>
            <button type="button" className={styles.zoomButton} aria-label={text.zoomOut} onClick={() => zoom(scale / 1.2)}>
              −
            </button>
            <button type="button" className={styles.zoomButton} aria-label={text.zoomIn} onClick={() => zoom(scale * 1.2)}>
              +
            </button>
            <button type="button" className={styles.zoomButton} aria-label={text.fitView} aria-pressed={fitted} onClick={() => setFitted(true)}>
              {text.fitView}
            </button>
            <span className={styles.zoomValue}>{Math.round(scale * 100)}%</span>
          </div>
        </div>
      </div>}
      {!compact && onAddNode && <div className={styles.guide}>{text.flowHint}</div>}
      <div className={styles.viewport} tabIndex={-1} ref={viewportRef} onPointerDown={startPan}>
        <div className={styles.spacer} style={{ width: left + geometry.width * scale, height: geometry.height * scale }}>
          <div
            className={styles.canvas}
            data-canvas
            ref={canvasRef}
            style={{ left, width: geometry.width, height: geometry.height, transform: `scale(${scale})` }}
          >
            <svg className={styles.edges} width={geometry.width} height={geometry.height} role="group" aria-label={text.tabFlow}>
              <defs>
                <marker id={arrowId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path className={styles.arrow} d="M0,0 L8,4 L0,8 Z" />
                </marker>
              </defs>
              {geometry.shapes.map((shape) => {
                const active = activeEdge === shape.edge.source || activeNode === shape.edge.from || activeNode === shape.edge.to;
                const [p0, p1, p2, p3] = shape.points;
                const path = 'M' + p0.x + ',' + p0.y + ' C' + p1.x + ',' + p1.y + ' ' + p2.x + ',' + p2.y + ' ' + p3.x + ',' + p3.y;
                return (
                  <g key={shape.key} data-edge={shape.edge.from + '-' + shape.edge.to} data-active={active}
                    onClick={() => onSelectEdge?.(shape.edge.source)} onDoubleClick={() => openEdgeEdit(shape)}>
                    {onSelectEdge && <path d={path} className={styles.hit} />}
                    <path className={active ? styles.edgeActive : styles.edge} d={path} fill="none" markerEnd={'url(#' + arrowId + ')'}>
                      <title>{shape.edge.from} → {shape.edge.to} {shape.edge.label}</title>
                    </path>
                  </g>
                );
              })}
              {linkingNode && linkPoint ? (
                <line
                  className={styles.linkGhost}
                  x1={linkingNode.x + NODE_SIZE.width / 2}
                  y1={linkingNode.y + NODE_SIZE.height}
                  x2={linkPoint.x}
                  y2={linkPoint.y}
                />
              ) : null}
              {/* 标签统一后画：不透明底色盖住所有经过的线，线不会压在字上。 */}
              {geometry.shapes.map((shape) =>
                shape.label ? (
                  <g
                    key={`label-${shape.key}`}
                    className={styles.labelGroup}
                    data-edge-label
                    data-selected={activeEdge === shape.edge.source}
                    onClick={() => onSelectEdge?.(shape.edge.source)}
                    onDoubleClick={(event) => {
                      event.stopPropagation();
                      openEdgeEdit(shape);
                    }}
                  >
                    <rect
                      className={styles.labelBox}
                      x={shape.label.x}
                      y={shape.label.y}
                      width={shape.label.width}
                      height={shape.label.height}
                      rx={4}
                    />
                    <text
                      className={styles.labelText}
                      x={shape.label.x + shape.label.width / 2}
                      y={shape.label.y + shape.label.height / 2}
                      textAnchor="middle"
                      dominantBaseline="central"
                    >
                      {shape.label.text}
                    </text>
                  </g>
                ) : null,
              )}
            </svg>
            {geometry.nodes.map((node) => {
              const active = node.id === activeNode;
              return (
                <button
                  key={node.id}
                  type="button"
                  data-node={node.id}
                  data-kind={node.kind}
                  data-active={active ? 'true' : 'false'}
                  className={`${styles.node} ${kindClass[node.kind]}${active ? ` ${styles.nodeActive}` : ''}${draggingId === node.id ? ` ${styles.nodeDragging}` : ''}`}
                  style={{ left: node.x, top: node.y, width: NODE_SIZE.width, height: NODE_SIZE.height }}
                  aria-pressed={active}
                  onClick={() => {
                    if (suppressClickRef.current === node.id) {
                      suppressClickRef.current = null;
                      return;
                    }
                    onSelectNode(node.id);
                  }}
                  onPointerDown={(event) => startNodeDrag(event, node)}
                  onDoubleClick={(event) => {
                    event.stopPropagation();
                    if (onOpenNode) onOpenNode(node.id);
                    else if (onRenameNode) setEditNode({ id: node.id, value: node.label });
                  }}
                >
                  <strong>{node.label || text.nodeName}</strong>
                  {!hideMeta && <span>{node.ruleIds.length > 0 ? `${node.ruleIds.length} ${text.linkedRules}` : text.document}</span>}
                </button>
              );
            })}
            {onAddEdge && geometry.nodes.map((node) => (
              <button
                key={`handle-${node.id}`}
                type="button"
                className={styles.handle}
                data-handle={node.id}
                aria-label={text.edgeAdd}
                style={{ left: node.x + NODE_SIZE.width / 2 - 7, top: node.y + NODE_SIZE.height - 7 }}
                onPointerDown={(event) => startLink(event, node)}
              />
            ))}
            {editNode && editingNodeBox ? (
              <input
                className={styles.nodeInput}
                aria-label={text.nodeName}
                autoFocus
                onFocus={event => event.currentTarget.select()}
                value={editNode.value}
                style={{ left: editingNodeBox.x, top: editingNodeBox.y, width: NODE_SIZE.width, height: NODE_SIZE.height }}
                onChange={(event) => setEditNode({ id: editNode.id, value: event.target.value })}
                onBlur={commitNodeEdit}
                onPointerDown={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Enter') {
                    viewportRef.current?.focus({ preventScroll: true });
                  } else if (event.key === 'Escape') setEditNode(null);
                }}
              />
            ) : null}
            {editEdge ? (
              <input
                className={styles.labelInput}
                aria-label={text.edgeCondition}
                autoFocus
                onFocus={event => event.currentTarget.select()}
                value={editEdge.value}
                style={{ left: editEdge.x, top: editEdge.y, width: editEdge.width, height: LABEL_HEIGHT + 6 }}
                onChange={(event) => setEditEdge({ ...editEdge, value: event.target.value })}
                onBlur={commitEdgeEdit}
                onPointerDown={(event) => event.stopPropagation()}
                onKeyDown={(event) => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === 'Enter') commitEdgeEdit();
                  else if (event.key === 'Escape') setEditEdge(null);
                }}
              />
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
