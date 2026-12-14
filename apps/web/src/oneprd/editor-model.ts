// 清单/角标的纯函数：可见性判定、角标布局、草稿增删改。
import type { ProjectPrd, StudioRule } from '@open-design/contracts/studio';
import { anchorFits, createRule } from '../studio/canvas-model';
import type { OneprdRect } from './bridge';

export type RuleVisibility = 'ok' | 'hidden' | 'duplicate' | 'missing' | 'document' | 'manual';

export type RuleBadge = { ruleId: string; number: number; x: number; y: number };

export function emptyPrd(title: string): ProjectPrd {
  return {
    title,
    background: '',
    goal: '',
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
  if (!hit) return anchor.startsWith('@') ? 'manual' : 'missing';
  if (hit.count > 1) return 'duplicate';
  if (!hit.visible) return 'hidden';
  return 'ok';
}

/** 只有唯一且可见的锚点才配角标；同锚多元素宁可不出，免得指错。 */
export function badgeLayout(rules: readonly StudioRule[], rects: OneprdRect[] | null): RuleBadge[] {
  if (!rects) return [];
  const badges: RuleBadge[] = [];
  for (const rule of rules) {
    const anchor = rule.anchor.trim();
    if (!anchor) continue;
    const hit = rects.find((rect) => rect.anchor === anchor);
    if (!hit || hit.count !== 1 || !hit.visible) continue;
    badges.push({ ruleId: rule.id, number: rule.number, x: hit.x + hit.width - 11, y: hit.y - 11 });
  }
  return badges;
}

// 只比对用户能改的部分；pending/runId/suggestions 是运行态，不该算脏。
function prdShape(prd: ProjectPrd): string {
  return JSON.stringify({
    title: prd.title,
    background: prd.background,
    goal: prd.goal,
    rules: prd.rules.map((rule) => [
      rule.id, rule.number, rule.title, rule.detail, rule.acceptance, rule.status, rule.anchor,
    ]),
    nodes: prd.nodes.map((node) => [node.id, node.label, node.ruleIds]),
    edges: prd.edges.map((edge) => [edge.from, edge.to, edge.label]),
  });
}

export function prdDirty(draft: ProjectPrd | null, saved: ProjectPrd | null): boolean {
  if (!draft || !saved) return draft !== saved;
  return prdShape(draft) !== prdShape(saved);
}

export function rebindRule(prd: ProjectPrd, ruleId: string, anchor: string): ProjectPrd {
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
