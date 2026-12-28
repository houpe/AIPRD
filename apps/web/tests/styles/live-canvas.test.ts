import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';

const css = postcss.parse(readFileSync(new URL('../../src/oneprd/LiveCanvas.css', import.meta.url), 'utf8'));

describe('live canvas compact boards', () => {
  it('applies compact rules only to board toolbar controls', () => {
    const selectors = new Map<string, string[]>();
    css.walkAtRules('container', rule => {
      const rules: string[] = [];
      rule.walkRules(child => { rules.push(child.selector); });
      selectors.set(rule.params, rules);
    });
    expect(selectors.get('(max-width: 160px)')).toEqual(['.live-board > header button span']);
    expect(selectors.get('(max-width: 130px)')).toEqual(['.live-board > header button:first-of-type']);
    expect(selectors.get('(max-width: 80px)')).toEqual(['.live-board > header button:last-child']);
  });
});
