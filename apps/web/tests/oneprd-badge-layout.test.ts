// 角标布局：唯一可见才画，四向避碰，视口外不画；可见性按 count 判定。
import { describe, expect, it } from 'vitest';
import type { StudioRule } from '@open-design/contracts/studio';

import { badgeLayout, ruleVisibility } from '../src/oneprd/editor-model';
import type { OneprdRect } from '../src/oneprd/bridge';

const rule = (over: Partial<StudioRule> & Pick<StudioRule, 'id' | 'number'>): StudioRule => ({
  title: '',
  detail: '',
  acceptance: '',
  status: 'draft',
  anchor: '',
  ...over,
});

const rect = (over: Partial<OneprdRect> & Pick<OneprdRect, 'anchor'>): OneprdRect => ({
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  count: 1,
  visible: true,
  ...over,
});

describe('ruleVisibility', () => {
  it('空锚点是文档规则，没回报前不判定缺失', () => {
    expect(ruleVisibility(rule({ id: 'r0', number: 0 }), [])).toBe('document');
    expect(ruleVisibility(rule({ id: 'r1', number: 1, anchor: 'a1' }), null)).toBe('ok');
  });

  it('count 为 0 一律算缺失，@ 选择器也一样', () => {
    const rects = [rect({ anchor: 'a1', count: 0, visible: false }), rect({ anchor: '@#main', count: 0, visible: false })];
    expect(ruleVisibility(rule({ id: 'r1', number: 1, anchor: 'a1' }), rects)).toBe('missing');
    expect(ruleVisibility(rule({ id: 'r2', number: 2, anchor: '@#main' }), rects)).toBe('missing');
  });

  it('count 大于 1 有歧义，count 为 1 但不可见算隐藏', () => {
    const rects = [rect({ anchor: 'a1', count: 2 }), rect({ anchor: 'a2', visible: false })];
    expect(ruleVisibility(rule({ id: 'r1', number: 1, anchor: 'a1' }), rects)).toBe('duplicate');
    expect(ruleVisibility(rule({ id: 'r2', number: 2, anchor: 'a2' }), rects)).toBe('hidden');
  });

  it('唯一可见算正常；别处还没渲染的锚点、@ 锚点留待手绑', () => {
    expect(ruleVisibility(rule({ id: 'r1', number: 1, anchor: 'a1' }), [rect({ anchor: 'a1' })])).toBe('ok');
    expect(ruleVisibility(rule({ id: 'r2', number: 2, anchor: 'a2' }), [])).toBe('deferred');
    expect(ruleVisibility(rule({ id: 'r3', number: 3, anchor: '@#main' }), [])).toBe('manual');
  });

  it('count 为 0 且源码里还留着锚点算未渲染，不算缺失', () => {
    const rects = [rect({ anchor: 'a3', count: 0, visible: false, deferred: true })];
    expect(ruleVisibility(rule({ id: 'r3', number: 3, anchor: 'a3' }), rects)).toBe('deferred');
  });
});

describe('badgeLayout', () => {
  const cases = [
    rule({ id: 'r1', number: 1, anchor: 'a1' }),
    rule({ id: 'r2', number: 2, anchor: 'a2' }),
    rule({ id: 'r3', number: 3, anchor: 'a3' }),
    rule({ id: 'r4', number: 4, anchor: '' }),
  ];

  it('只给唯一可见的锚点画角标，位置在元素右上看间 8px', () => {
    const rects = [
      rect({ anchor: 'a1', x: 100, y: 100, width: 50, height: 20 }),
      rect({ anchor: 'a2', count: 2 }),
      rect({ anchor: 'a3', visible: false }),
    ];
    expect(badgeLayout(cases, rects)).toEqual([{ ruleId: 'r1', number: 1, x: 158, y: 92 }]);
  });

  it('没测出尺寸等价于不设边界，显式 Infinity 结果一致', () => {
    const rects = [rect({ anchor: 'a1', x: 100, y: 100, width: 50, height: 20 })];
    const open = badgeLayout(cases, rects);
    expect(badgeLayout(cases, rects, { width: Infinity, height: Infinity })).toEqual(open);
  });

  it('滚动出视口的元素不画角标', () => {
    const rects = [
      rect({ anchor: 'a1', x: 300, y: 10, width: 20, height: 20 }),
      rect({ anchor: 'a2', x: 10, y: -40, width: 20, height: 20 }),
    ];
    expect(badgeLayout(cases, rects, { width: 200, height: 150 })).toEqual([]);
  });

  it('右侧越界时按右/左/上/下顺延到可用方向', () => {
    const rects = [
      rect({ anchor: 'a1', x: 170, y: 20, width: 20, height: 10 }),
      rect({ anchor: 'a2', x: 10, y: 5, width: 30, height: 10 }),
    ];
    expect(badgeLayout(cases, rects, { width: 200, height: 150 })).toEqual([
      { ruleId: 'r1', number: 1, x: 140, y: 12 },
      { ruleId: 'r2', number: 2, x: 10, y: 23 },
    ]);
  });

  it('同一落点被占后换方向，再叠 24px，始终按编号升序', () => {
    const rules = [
      rule({ id: 'r2', number: 2, anchor: 'a2' }),
      rule({ id: 'r1', number: 1, anchor: 'a1' }),
      rule({ id: 'r3', number: 3, anchor: 'a3' }),
      rule({ id: 'r4', number: 4, anchor: 'a4' }),
      rule({ id: 'r5', number: 5, anchor: 'a5' }),
    ];
    const rect = (anchor: string) => ({ anchor, x: 100, y: 100, width: 50, height: 20, count: 1, visible: true });
    const rects = ['a1', 'a2', 'a3', 'a4', 'a5'].map(rect);
    expect(badgeLayout(rules, rects)).toEqual([
      { ruleId: 'r1', number: 1, x: 158, y: 92 },
      { ruleId: 'r2', number: 2, x: 70, y: 92 },
      { ruleId: 'r3', number: 3, x: 100, y: 70 },
      { ruleId: 'r4', number: 4, x: 100, y: 128 },
      { ruleId: 'r5', number: 5, x: 100, y: 152 },
    ]);
  });
});
