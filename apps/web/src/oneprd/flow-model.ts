// 流程图与规则新建的纯函数：Studio 目录即将下线，oneprd 自带一份。
import { PRD_LABELS, STUDIO_LIMITS } from '@open-design/contracts/studio';
import type { ProjectPrd, StudioRule } from '@open-design/contracts/studio';

export const NODE_SIZE = { width: 176, height: 60 } as const;
export const ANCHOR_MAX = STUDIO_LIMITS.id;
/** 边标签与所在通道的间距约定：两个文件共用，保证标签行不压节点。 */
export const LABEL_HEIGHT = 18;
export const LABEL_ROW = 22;
export const LABEL_PAD = 6;
const LAYER_GAP = 36;
const GAP_X = 72;
const PAD = 24;

export type FlowNode = ProjectPrd['nodes'][number];
export type FlowEdge = ProjectPrd['edges'][number];
export type NodeKind = 'start' | 'end' | 'normal';
export type PositionedNode = FlowNode & { x: number; y: number; layer: number; kind: NodeKind };
/** corridor＝这条边分到的层间通道编号，组件按它给标签留行。 */
export type PositionedEdge = FlowEdge & { corridor: number | null; source: FlowEdge };

export function anchorFits(anchor: string): boolean {
  return anchor.length > 0 && anchor.length <= ANCHOR_MAX;
}

export function nextRuleNumber(rules: readonly StudioRule[]): number {
  return rules.reduce((max, rule) => Math.max(max, rule.number), 0) + 1;
}

export function createRule(rules: readonly StudioRule[], anchor: string): StudioRule {
  const number = nextRuleNumber(rules);
  const ids = new Set(rules.map((rule) => rule.id));
  let id = `r${number}`;
  for (let i = 2; ids.has(id); i += 1) id = `r${number}-${i}`;
  return { id, number, title: '', detail: '', acceptance: '', status: 'draft', anchor };
}

// 最长路径分层：Kahn 拓扑后 depth = max(depth[from] + 1)。反向边和环不参与分层但仍照原样画，
// 起点只看「有出边、无入边」的节点，孤立节点和环里的节点统一落到最后一层。
export function graphLayout(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
): { nodes: PositionedNode[]; edges: PositionedEdge[] } {
  const ids = new Set(nodes.map((node) => node.id));
  const valid = edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to);
  const outgoing = new Map<string, string[]>();
  const indegree = new Map<string, number>();
  for (const edge of valid) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }
  const depth = new Map<string, number>();
  const remaining = new Map(indegree);
  const queue = nodes
    .filter((node) => !indegree.get(node.id) && (outgoing.get(node.id)?.length ?? 0) > 0)
    .map((node) => node.id);
  for (const id of queue) depth.set(id, 0);
  for (let i = 0; i < queue.length; i += 1) {
    const id = queue[i];
    if (id === undefined) continue;
    const base = depth.get(id) ?? 0;
    for (const next of outgoing.get(id) ?? []) {
      depth.set(next, Math.max(depth.get(next) ?? 0, base + 1));
      const left = (remaining.get(next) ?? 1) - 1;
      remaining.set(next, left);
      if (left === 0) queue.push(next);
    }
  }
  let maxDepth = 0;
  for (const value of depth.values()) maxDepth = Math.max(maxDepth, value);
  const tail = depth.size ? maxDepth + 1 : 0;
  // 每条带标签的边挑一个它跨过的层间通道，选负载最轻、其次离中段最近的那个；
  // 通道按分到的标签数加高，一个标签占一行，标签就不会叠在一起或压到节点。
  const load = new Array<number>(Math.max(maxDepth, 0)).fill(0);
  const corridorOf = new Map<number, number>();
  valid.forEach((edge, index) => {
    if (!edge.label) return;
    const from = depth.get(edge.from);
    const to = depth.get(edge.to);
    if (from === undefined || to === undefined) return;
    const low = Math.min(from, to);
    const high = Math.max(from, to);
    const candidates: number[] = [];
    for (let budget = low; budget < high && budget < maxDepth; budget += 1) candidates.push(budget);
    if (candidates.length === 0 && maxDepth > 0) candidates.push(Math.min(low, maxDepth - 1));
    if (!candidates.length) return;
    const middle = low === high ? low : (low + high - 1) / 2;
    const chosen = candidates.reduce((best, current) =>
      load[current]! < load[best]! ||
      (load[current] === load[best] && Math.abs(current - middle) < Math.abs(best - middle))
        ? current
        : best,
    );
    load[chosen] = load[chosen]! + 1;
    corridorOf.set(index, chosen);
  });
  const gaps = load.map((count) => Math.max(LAYER_GAP, LABEL_PAD * 2 + count * LABEL_ROW));
  const rowY: number[] = [];
  for (let level = 0, y = PAD; level <= tail; level += 1) {
    rowY[level] = y;
    y += NODE_SIZE.height + (gaps[level] ?? LAYER_GAP);
  }
  const levels = new Map<number, string[]>();
  for (const node of nodes) {
    const level = depth.get(node.id) ?? tail;
    levels.set(level, [...(levels.get(level) ?? []), node.id]);
  }
  let span = 0;
  for (const list of levels.values()) {
    span = Math.max(span, list.length * NODE_SIZE.width + Math.max(0, list.length - 1) * GAP_X);
  }
  const placed: PositionedNode[] = nodes.map((node) => {
    const level = depth.get(node.id) ?? tail;
    const list = levels.get(level) ?? [];
    const index = list.indexOf(node.id);
    const rowWidth = list.length * NODE_SIZE.width + Math.max(0, list.length - 1) * GAP_X;
    const incoming = indegree.get(node.id) ?? 0;
    const outgoingCount = outgoing.get(node.id)?.length ?? 0;
    const kind: NodeKind =
      incoming === 0 && outgoingCount === 0
        ? 'normal'
        : incoming === 0
          ? 'start'
          : outgoingCount === 0
            ? 'end'
            : 'normal';
    return {
      ...node,
      x: PAD + (span - rowWidth) / 2 + index * (NODE_SIZE.width + GAP_X),
      y: rowY[level] ?? PAD,
      layer: level,
      kind,
    };
  });
  return { nodes: placed, edges: valid.map((edge, index) => ({ ...edge, source: edge, corridor: corridorOf.get(index) ?? null })) };
}

// 只把规则文字交给模型，HTML 源码不进去。
export function ruleLinks(next: ProjectPrd, id: string, previous?: ProjectPrd | null) {
  const links = new Set<string>();
  for (const page of previous ? [previous, next] : [next]) {
    const anchor = page.rules.find((rule) => rule.id === id)?.anchor;
    if (anchor) links.add('@' + anchor.replace(/^@/, ''));
    for (const node of page.nodes) {
      if (node.ruleIds.includes(id)) links.add('→ ' + node.label);
    }
    for (const key of ['testCases', 'events'] as const) {
      for (const line of page[key]?.split('\n') ?? []) {
        if (line.includes('[' + id + ']')) links.add(PRD_LABELS[key] + ' · ' + line.trim());
      }
    }
  }
  return [...links];
}

export function buildSyncPrompt(next: ProjectPrd, ruleIds: readonly string[], previous?: ProjectPrd | null): string {
  const lines = ['把原型同步到最新需求，只改动下列规则涉及的范围，其他已确认内容保持不变。',
    '同步更新相关标注、PRD 章节、流程、测试集和已选交付物。保留规则 ID，清除已删除规则的关联，仅将关联清单用于定位。'];
  for (const id of ruleIds) {
    const rule = next.rules.find((item) => item.id === id);
    const old = previous?.rules.find((item) => item.id === id);
    lines.push(rule
      ? '- 规则' + rule.number + '「' + rule.title + '」[' + id + '] ' + rule.detail + '（验收：' + rule.acceptance + '，锚点：' + (rule.anchor || '仅文档') + '）'
      : '- 删除规则 [' + id + '] ' + old?.title);
    lines.push(...ruleLinks(next, id, previous));
  }
  return lines.join('\n');
}

export function changedRuleIds(previous: ProjectPrd | null, next: ProjectPrd): string[] {
  const before = new Map((previous?.rules ?? []).map((rule) => [rule.id, rule]));
  const changed = next.rules.filter((rule) => {
    const old = before.get(rule.id);
    before.delete(rule.id);
    return !old || old.title !== rule.title || old.anchor !== rule.anchor || old.detail !== rule.detail || old.acceptance !== rule.acceptance;
  });
  return [...changed.map((rule) => rule.id), ...before.keys()];
}
