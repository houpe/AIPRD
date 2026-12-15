// 清单/角标的纯函数：可见性判定、角标布局、草稿增删改。
import type { ProjectPrd, StudioRule } from '@open-design/contracts/studio';
import { anchorFits, createRule } from './flow-model';
import type { OneprdRect } from './bridge';

export type RuleVisibility = 'ok' | 'hidden' | 'duplicate' | 'missing' | 'deferred' | 'document' | 'manual';

export type RuleBadge = { ruleId: string; number: number; x: number; y: number };

const BADGE_SIZE = 22;
const BADGE_GAP = 8;
const BADGE_STACK = 24;

export function emptyPrd(title: string): ProjectPrd {
  return {
    title,
    background: '',
    goal: '',
    ideal: '',
    testCases: '',
    risks: '',
    rules: [],
    nodes: [],
    edges: [],
    pending: false,
  };
}

/**
 * 每个规则当前能不能画角标。还没收到预览回报时按 unknown('ok') 处理，
 * 不要拿「没收到」当「缺失」吓人。
 */
export function ruleVisibility(rule: StudioRule, rects: OneprdRect[] | null): RuleVisibility {
  const anchor = rule.anchor.trim();
  if (!anchor) return 'document';
  if (rects === null) return 'ok';
  const hit = rects.find((rect) => rect.anchor === anchor);
  // 本帧没回报不等于丢失（可能还在等下一帧 probe）。
  if (!hit) return anchor.startsWith('@') ? 'manual' : 'deferred';
  // count 0：源码里还留着锚点时它只是未渲染（弹窗/条件分支），否则才是真缺失。
  if (hit.count === 0) return hit.deferred ? 'deferred' : 'missing';
  if (hit.count > 1) return 'duplicate';
  if (!hit.visible) return 'hidden';
  return 'ok';
}

/**
 * 只有唯一且可见的锚点才配角标；角标优先落在元素右上，避开容器边和彼此。
 * size 是舞台尺寸，宿主没测出时传 Infinity，等价于不设边界。
 */
export function badgeLayout(
  rules: readonly StudioRule[],
  rects: OneprdRect[] | null,
  size: { width: number; height: number } = { width: Infinity, height: Infinity },
): RuleBadge[] {
  if (!rects) return [];
  const badges: RuleBadge[] = [];
  const taken = new Set<string>();
  const maxX = Math.max(0, size.width - BADGE_SIZE);
  const maxY = Math.max(0, size.height - BADGE_SIZE);
  for (const rule of [...rules].sort((a, b) => a.number - b.number)) {
    const anchor = rule.anchor.trim();
    if (!anchor) continue;
    const hit = rects.find((rect) => rect.anchor === anchor);
    if (!hit || hit.count !== 1 || !hit.visible || hit.width <= 0 || hit.height <= 0) continue;
    // 滚出视口的元素不画，免得角标钉在容器边上指错。
    if (
      hit.x + hit.width <= 0 ||
      hit.y + hit.height <= 0 ||
      hit.x >= size.width ||
      hit.y >= size.height
    ) {
      continue;
    }
    const inside = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx <= maxX && cy <= maxY;
    const spots = (
      [
        [hit.x + hit.width + BADGE_GAP, hit.y - BADGE_GAP],
        [hit.x - BADGE_SIZE - BADGE_GAP, hit.y - BADGE_GAP],
        [hit.x, hit.y - BADGE_SIZE - BADGE_GAP],
        [hit.x, hit.y + hit.height + BADGE_GAP],
      ] as [number, number][]
    ).filter(([cx, cy]) => inside(cx, cy));
    const first = spots[0];
    let x = first ? first[0] : Math.min(Math.max(hit.x, 0), maxX);
    let y = first ? first[1] : Math.min(Math.max(hit.y, 0), maxY);
    // 撞点先换方向，四个方向都占就往下叠。
    for (let i = 0; i < 12 && taken.has(`${x}:${y}`); i += 1) {
      const spot = spots[i + 1];
      if (spot) {
        x = spot[0];
        y = spot[1];
        continue;
      }
      const down = y + BADGE_STACK;
      y = down <= maxY ? down : Math.max(y - BADGE_STACK, 0);
    }
    taken.add(`${x}:${y}`);
    badges.push({ ruleId: rule.id, number: rule.number, x, y });
  }
  return badges;
}

const ruleShape = (rule: StudioRule) => [
  rule.id,
  rule.number,
  rule.title,
  rule.detail,
  rule.acceptance,
  rule.status,
  rule.anchor,
];

// 只比对用户能改的部分；pending/runId 是运行态。suggestions 也算：不然忽略建议后存不下去、重载又回来。
function prdShape(prd: ProjectPrd): string {
  return JSON.stringify({
    title: prd.title,
    background: prd.background,
    goal: prd.goal,
    ideal: prd.ideal ?? '',
    testCases: prd.testCases ?? '',
    risks: prd.risks ?? '',
    rules: prd.rules.map(ruleShape),
    nodes: prd.nodes.map((node) => [node.id, node.label, node.ruleIds]),
    edges: prd.edges.map((edge) => [edge.from, edge.to, edge.label]),
    suggestions: (prd.suggestions ?? []).map(ruleShape),
  });
}

export function prdDirty(draft: ProjectPrd | null, saved: ProjectPrd | null): boolean {
  if (!draft || !saved) return draft !== saved;
  return prdShape(draft) !== prdShape(saved);
}

/** 换锚点；非法或已被别的规则占用的锚点原样退回，等调用方提示。 */
export function rebindRule(prd: ProjectPrd, ruleId: string, anchor: string): ProjectPrd {
  if (!anchorFits(anchor)) return prd;
  if (prd.rules.some((rule) => rule.id !== ruleId && rule.anchor === anchor)) return prd;
  const target = prd.rules.find((rule) => rule.id === ruleId);
  if (!target || target.anchor === anchor) return prd;
  return {
    ...prd,
    rules: prd.rules.map((rule) => (rule.id === ruleId ? { ...rule, anchor } : rule)),
  };
}

export function addRuleAt(prd: ProjectPrd, anchor: string): { prd: ProjectPrd; rule: StudioRule | null } {
  if (!anchorFits(anchor)) return { prd, rule: null };
  const taken = prd.rules.find((rule) => rule.anchor === anchor);
  if (taken) return { prd, rule: null };
  const rule = createRule(prd.rules, anchor);
  return { prd: { ...prd, rules: [...prd.rules, rule] }, rule };
}

/** 删规则时同时摘掉流程节点里的引用，返回被解除的节点数量。 */
export function removeRule(prd: ProjectPrd, ruleId: string): { prd: ProjectPrd; unlinked: number } {
  let unlinked = 0;
  const nodes = prd.nodes.map((node) => {
    if (!node.ruleIds.includes(ruleId)) return node;
    unlinked += 1;
    return { ...node, ruleIds: node.ruleIds.filter((id) => id !== ruleId) };
  });
  return {
    prd: { ...prd, rules: prd.rules.filter((rule) => rule.id !== ruleId), nodes },
    unlinked,
  };
}
