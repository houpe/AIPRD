// 流程图与规则新建的纯函数：Studio 目录即将下线，oneprd 自带一份。
import { STUDIO_LIMITS } from '@open-design/contracts/studio';
import type { ProjectPrd, StudioRule } from '@open-design/contracts/studio';

export const NODE_SIZE = { width: 176, height: 60 } as const;
export const ANCHOR_MAX = STUDIO_LIMITS.id;
const LAYER_GAP = 36;
const GAP_X = 72;
const PAD = 24;

export type FlowNode = { id: string; label: string; ruleIds: string[] };
export type FlowEdge = { from: string; to: string; label: string };
export type PositionedNode = FlowNode & { x: number; y: number };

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

// 自顶向下分层布局：根在最上，环和孤立节点落到最后一行，层内居中。
export function graphLayout(
  nodes: readonly FlowNode[],
  edges: readonly FlowEdge[],
): { nodes: PositionedNode[]; edges: FlowEdge[] } {
  const ids = new Set(nodes.map((node) => node.id));
  const valid = edges.filter((edge) => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to);
  const depth = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const edge of valid) {
    outgoing.set(edge.from, [...(outgoing.get(edge.from) ?? []), edge.to]);
    incoming.set(edge.to, (incoming.get(edge.to) ?? 0) + 1);
  }
  const queue = nodes
    .filter((node) => !incoming.get(node.id) && (outgoing.get(node.id)?.length ?? 0) > 0)
    .map((node) => node.id);
  const seeded = queue.length > 0 ? queue : nodes.slice(0, 1).map((node) => node.id);
  for (const id of seeded) depth.set(id, 0);
  for (let i = 0; i < seeded.length; i += 1) {
    const id = seeded[i];
    if (id === undefined) continue;
    const base = depth.get(id) ?? 0;
    for (const next of outgoing.get(id) ?? []) {
      if (depth.has(next)) continue;
      depth.set(next, base + 1);
      seeded.push(next);
    }
  }
  let maxDepth = 0;
  for (const value of depth.values()) maxDepth = Math.max(maxDepth, value);
  const levels = new Map<number, string[]>();
  for (const node of nodes) {
    const level = depth.get(node.id) ?? maxDepth + 1;
    levels.set(level, [...(levels.get(level) ?? []), node.id]);
  }
  let span = 0;
  for (const list of levels.values()) {
    span = Math.max(span, list.length * NODE_SIZE.width + Math.max(0, list.length - 1) * GAP_X);
  }
  const placed: PositionedNode[] = nodes.map((node) => {
    const level = depth.get(node.id) ?? maxDepth + 1;
    const list = levels.get(level) ?? [];
    const index = list.indexOf(node.id);
    const rowWidth = list.length * NODE_SIZE.width + Math.max(0, list.length - 1) * GAP_X;
    return {
      ...node,
      x: PAD + (span - rowWidth) / 2 + index * (NODE_SIZE.width + GAP_X),
      y: PAD + level * (NODE_SIZE.height + LAYER_GAP),
    };
  });
  return { nodes: placed, edges: valid };
}

// 只把规则文字交给模型，HTML 源码不进去。
export function buildSyncPrompt(next: { rules: readonly StudioRule[] }, ruleIds: readonly string[]): string {
  const lines = next.rules
    .filter((rule) => ruleIds.includes(rule.id))
    .map(
      (rule) =>
        `- 规则${rule.number}「${rule.title}」：${rule.detail}${rule.acceptance ? `（验收：${rule.acceptance}）` : ''}`,
    );
  return ['把原型同步到最新需求，只改动下列规则涉及的范围，其他已确认内容保持不变。', ...lines].join('\n');
}

// 本次改了哪些规则：按正文和验收条件对比，新增的规则也算变更。
export function changedRuleIds(previous: ProjectPrd | null, next: ProjectPrd): string[] {
  const before = new Map((previous?.rules ?? []).map((rule) => [rule.id, rule]));
  return next.rules
    .filter((rule) => {
      const old = before.get(rule.id);
      return !old || old.detail !== rule.detail || old.acceptance !== rule.acceptance;
    })
    .map((rule) => rule.id);
}
