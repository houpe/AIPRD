// 流程图：节点是绝对定位按钮，边是 cubic Bézier；标签带不透明底色并做确定性的去重叠。
import { useEffect, useId, useMemo, useRef, useState, type ReactElement } from 'react';

import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';
import { graphLayout, LABEL_HEIGHT, LABEL_PAD, LABEL_ROW, NODE_SIZE, type FlowEdge, type FlowNode, type PositionedNode } from './flow-model';
import styles from './FlowGraph.module.css';

export interface FlowGraphProps {
  nodes: readonly FlowNode[];
  edges: readonly FlowEdge[];
  activeNode: string | null;
  onSelectNode: (nodeId: string) => void;
}

const PAD = 24;
const SIDE_GAP = 30;
const LANE_GAP = 16;
const MIN_SCALE = 0.5;
const MAX_SCALE = 1.6;

interface Point {
  x: number;
  y: number;
}

interface LabelBox {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}

interface EdgeShape {
  key: string;
  edge: FlowEdge & { corridor?: number | null };
  points: [Point, Point, Point, Point];
  label: LabelBox | null;
}

interface GraphGeometry {
  nodes: PositionedNode[];
  shapes: EdgeShape[];
  width: number;
  height: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function textWidth(text: string): number {
  let width = 0;
  for (const ch of text) width += ch.charCodeAt(0) > 0xff ? 11 : 6.2;
  return Math.ceil(width) + 14;
}

function tally(edges: readonly FlowEdge[], pick: (edge: FlowEdge) => string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const edge of edges) counts.set(pick(edge), (counts.get(pick(edge)) ?? 0) + 1);
  return counts;
}

// 同一个源的出边在底边上均分、同一个目标的入边在顶边上均分，多条箭头不再扎堆同一处。
// 边标签不跟着曲线中点乱放：落在 graphLayout 分好的层间通道里，通道内一行一个。
function shapeEdges(
  nodes: readonly PositionedNode[],
  edges: readonly (FlowEdge & { corridor?: number | null })[],
): EdgeShape[] {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const rows = [...new Set(nodes.map((node) => node.y))].sort((a, b) => a - b);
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
    if (to.y > from.y && to.layer - from.layer > 1) {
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
    } else if (to.y > from.y) {
      const start = { x: from.x + (width * (outIndex + 1)) / ((outTotal.get(edge.from) ?? 1) + 1), y: from.y + height };
      const end = { x: to.x + (width * (inIndex + 1)) / ((inTotal.get(edge.to) ?? 1) + 1), y: to.y };
      const drop = (end.y - start.y) / 2;
      points = [start, { x: start.x, y: start.y + drop }, { x: end.x, y: end.y - drop }, end];
    } else {
      // 同层或反向：走侧边弧线，lane 把几条边错开，不贴节点底边穿过。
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
      if (typeof edge.corridor === 'number') {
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

function buildGraph(nodes: readonly FlowNode[], edges: readonly FlowEdge[]): GraphGeometry {
  const laid = graphLayout(nodes, edges);
  const placed = laid.nodes;
  const shapes = shapeEdges(placed, laid.edges);
  // 通道内的标签可能被曲线推到画布左边，整体右移让它们进画布。
  const labels = shapes.map((shape) => shape.label).filter((label): label is LabelBox => label !== null);
  const minX = Math.min(
    PAD,
    ...placed.map((node) => node.x),
    ...labels.map((label) => label.x),
    ...shapes.flatMap((shape) => shape.points.map((point) => point.x)),
  );
  const dx = minX < PAD ? PAD - minX : 0;
  if (dx > 0) {
    for (const node of placed) node.x += dx;
    for (const shape of shapes) for (const point of shape.points) point.x += dx;
    for (const label of labels) label.x += dx;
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
  return { nodes: placed, shapes, width, height };
}

export function FlowGraph({ nodes, edges, activeNode, onSelectNode }: FlowGraphProps): ReactElement {
  const text = oneprdEditorText(useI18n().locale);
  const geometry = useMemo(() => buildGraph(nodes, edges), [nodes, edges]);
  const [manual, setManual] = useState(1);
  const [fitted, setFitted] = useState(true);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });
  const viewportRef = useRef<HTMLDivElement | null>(null);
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

  // 默认「适应」：量到容器就按容器放宽，没量到（如 jsdom）就按 1 画，绝不横向溢出。
  const fitScale =
    viewport.width > 0
      ? clamp(
          Math.min(viewport.width / geometry.width, viewport.height > 0 ? viewport.height / geometry.height : 1),
          MIN_SCALE,
          1,
        )
      : 1;
  const scale = fitted ? fitScale : manual;
  const zoom = (next: number) => {
    setFitted(false);
    setManual(clamp(next, MIN_SCALE, MAX_SCALE));
  };
  const kindClass = { start: styles.nodeStart, end: styles.nodeEnd, normal: styles.nodeNormal };

  return (
    <div className={styles.root} data-scale={scale.toFixed(3)} data-fit={fitted ? 'true' : 'false'}>
      <div className={styles.toolbar}>
        <div className={styles.zoom} role="group" aria-label={text.tabFlow}>
          <button type="button" className={styles.zoomButton} aria-label={text.zoomOut} onClick={() => zoom(scale / 1.2)}>
            −
          </button>
          <button type="button" className={styles.zoomButton} aria-label={text.zoomIn} onClick={() => zoom(scale * 1.2)}>
            +
          </button>
          <button type="button" className={styles.zoomButton} aria-label={text.fitView} onClick={() => setFitted(true)}>
            {text.fitView}
          </button>
        </div>
      </div>
      <div className={styles.viewport} ref={viewportRef}>
        <div className={styles.spacer} style={{ width: geometry.width * scale, height: geometry.height * scale }}>
          <div
            className={styles.canvas}
            data-canvas
            style={{ width: geometry.width, height: geometry.height, transform: `scale(${scale})` }}
          >
            <svg className={styles.edges} width={geometry.width} height={geometry.height} role="group" aria-label={text.tabFlow}>
              <defs>
                <marker id={arrowId} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
                  <path className={styles.arrow} d="M0,0 L8,4 L0,8 Z" />
                </marker>
              </defs>
              {geometry.shapes.map((shape) => {
                const active = activeNode === shape.edge.from || activeNode === shape.edge.to;
                const [p0, p1, p2, p3] = shape.points;
                return (
                  <g key={shape.key} data-edge={`${shape.edge.from}-${shape.edge.to}`} data-active={active ? 'true' : 'false'}>
                    <path
                      className={`${styles.edge}${active ? ` ${styles.edgeActive}` : ''}`}
                      d={`M${p0.x},${p0.y} C${p1.x},${p1.y} ${p2.x},${p2.y} ${p3.x},${p3.y}`}
                      markerEnd={`url(#${arrowId})`}
                    >
                      <title>{`${shape.edge.from} → ${shape.edge.to}${shape.edge.label ? `：${shape.edge.label}` : ''}`}</title>
                    </path>
                  </g>
                );
              })}
              {/* 标签统一后画：不透明底色盖住所有经过的线，线不会压在字上。 */}
              {geometry.shapes.map((shape) =>
                shape.label ? (
                  <g key={`label-${shape.key}`} data-edge-label>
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
                  className={`${styles.node} ${kindClass[node.kind]}${active ? ` ${styles.nodeActive}` : ''}`}
                  style={{ left: node.x, top: node.y, width: NODE_SIZE.width, height: NODE_SIZE.height }}
                  aria-pressed={active}
                  onClick={() => onSelectNode(node.id)}
                >
                  <strong>{node.label || text.nodeName}</strong>
                  <span>{node.ruleIds.length > 0 ? `${node.ruleIds.length} ${text.linkedRules}` : text.document}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
