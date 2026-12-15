// 脏判定必须覆盖 suggestions（否则忽略建议后既存不了、重载又回来）；重绑要挡住非法/占用锚点。
import { describe, expect, it } from 'vitest';
import type { ProjectPrd, StudioRule } from '@open-design/contracts/studio';

import { emptyPrd, prdDirty, rebindRule } from '../src/oneprd/editor-model';

const rule = (over: Partial<StudioRule> & Pick<StudioRule, 'id' | 'number' | 'anchor'>): StudioRule => ({
  title: '',
  detail: '',
  acceptance: '',
  status: 'draft',
  ...over,
});

const prd = (rules: StudioRule[], extra: Partial<ProjectPrd> = {}): ProjectPrd => ({
  ...emptyPrd('demo'),
  rules,
  ...extra,
});

describe('prdDirty', () => {
  it('只忽略建议也要算脏，否则存不下去、重载又冒出来', () => {
    const saved = prd([rule({ id: 'r1', number: 1, anchor: 'a1' })], {
      suggestions: [rule({ id: 'r9', number: 9, anchor: 'a1' })],
    });
    const draft = prd([rule({ id: 'r1', number: 1, anchor: 'a1' })]);
    expect(prdDirty(draft, saved)).toBe(true);
    expect(prdDirty(saved, draft)).toBe(true);
    expect(prdDirty(draft, draft)).toBe(false);
  });

  it('建议内容被改也算脏', () => {
    const saved = prd([], { suggestions: [rule({ id: 'r9', number: 9, anchor: '', title: '旧' })] });
    const draft = prd([], { suggestions: [rule({ id: 'r9', number: 9, anchor: '', title: '新' })] });
    expect(prdDirty(draft, saved)).toBe(true);
  });

  it('pending 与 runId 是运行态，变化不算脏', () => {
    const rules = [rule({ id: 'r1', number: 1, anchor: 'a1' })];
    const saved = prd(rules, { pending: true, runId: 'run-1' });
    const draft = prd(rules, { pending: false });
    expect(prdDirty(draft, saved)).toBe(false);
  });
});

describe('rebindRule', () => {
  const saved = prd([
    rule({ id: 'r1', number: 1, anchor: 'a1' }),
    rule({ id: 'r2', number: 2, anchor: 'a2' }),
  ]);

  it('超过 120 字符或空锚点直接拒绝，原样返回', () => {
    expect(rebindRule(saved, 'r1', 'a'.repeat(121))).toBe(saved);
    expect(rebindRule(saved, 'r1', '')).toBe(saved);
  });

  it('同一锚点支持多条独立规则', () => {
    expect(rebindRule(saved, 'r1', 'a2').rules.map(rule => rule.anchor)).toEqual(['a2', 'a2']);
    const same = rebindRule(saved, 'r1', 'a1');
    expect(same.rules[0]?.anchor).toBe('a1');
  });

  it('换到没人占用的锚点只改这一条', () => {
    const next = rebindRule(saved, 'r1', 'a3');
    expect(next.rules.map((item) => [item.id, item.anchor])).toEqual([
      ['r1', 'a3'],
      ['r2', 'a2'],
    ]);
  });
});
