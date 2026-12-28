import { describe, expect, it } from 'vitest';

import { STUDIO_PRESETS, studioPresetPrompt } from '../src/studio';
import { ONEPRD_JSON_FENCE, renderOneprdRequirementDirective } from '../src/prompts/oneprd-contract';

describe('renderOneprdRequirementDirective', () => {
  it('keeps explore discovery-only and lets clarify return the requirement record', () => {
    const explore = renderOneprdRequirementDirective(undefined, { mode: 'generate', approach: 'explore' });
    const clarify = renderOneprdRequirementDirective(undefined, { mode: 'generate', approach: 'clarify' });
    const direct = renderOneprdRequirementDirective(undefined, { mode: 'generate', approach: 'direct' });
    expect(explore).toContain('<question-form');
    expect(explore).toContain('discovery only');
    expect(explore).toContain('2–3 distinct solutions');
    expect(explore).not.toContain('oneprd-json');
    expect(clarify).toContain('<question-form');
    expect(clarify).toContain('1–3 questions');
    expect(clarify).toContain('oneprd-json');
    expect(clarify).not.toContain('discovery only');
    expect(explore).not.toBe(clarify);
    expect(direct).not.toContain('discovery only');
    expect(direct).toContain('oneprd-json');
    const text = renderOneprdRequirementDirective(undefined, { mode: 'generate', outputs: ['events'] });
    expect(text).toContain('"events"');
    expect(text).not.toContain('"plan"');
  });

  it('asks for the flowchart format and keeps chat output inside the built-in canvas or a Mermaid document', () => {
    for (const approach of ['clarify', 'direct'] as const) {
      const text = renderOneprdRequirementDirective(undefined, { mode: 'generate', approach });
      expect(text).toContain('built-in Draw.io');
      expect(text).toContain('Mermaid Markdown');
      expect(text).toContain('allowCustom:true');
      expect(text).toContain('standalone .drawio');
      expect(text).toContain('online Draw.io');
      expect(text).toContain('oneprd-json');
      expect(text).toContain('nodes');
      expect(text).toContain('edges');
      expect(text).toContain('```mermaid');
    }
  });

  it('routes unresolved decisions through a grill-me questionnaire in every approach', () => {
    for (const approach of ['explore', 'clarify', 'direct'] as const) {
      const text = renderOneprdRequirementDirective(undefined, { mode: 'generate', approach });
      expect(text).toContain('grill-me');
      expect(text).toContain('<question-form id="grill-me"');
      expect(text).toContain('"allowCustom": true');
      expect(text).toContain('"customLabel"');
      expect(text).toContain('questionnaire popup');
      expect(text).toContain('always installed with the app');
      expect(text).toContain('Treat a custom answer as equally authoritative');
      expect(text).toContain('stop the turn immediately');
      expect(text).toContain('design-tree');
      expect(text).toContain('current frontier');
      expect(text).toContain('[form answers — grill-me]');
    }
  });

  it('applies the same confirmation gate to single-chapter rewrites', () => {
    const text = renderOneprdRequirementDirective(undefined, {
      mode: 'generate',
      section: 'plan',
      path: 'index.html',
    });
    expect(text).toContain('grill-me');
    expect(text).toContain('"allowCustom": true');
    expect(text).toContain('oneprd-json');
  });

  it('names the fence and the pages payload', () => {
    const text = renderOneprdRequirementDirective();
    expect(ONEPRD_JSON_FENCE).toBe('oneprd-json');
    expect(text).toContain('```oneprd-json');
    expect(text).toContain('"pages"');
    expect(text).toContain('"pending"');
  });

  it('defines the fixed six-column page requirements table', () => {
    const text = renderOneprdRequirementDirective();
    expect(text).toContain('oneprd-doc2.json');
    for (const header of ['页面目标', '交互说明', '业务规则', '异常处理', '验收标准', '其他']) {
      expect(text).toContain(header);
    }
    expect(text).toContain('one table row');
    expect(text).toContain('data-page');
    expect(text).toContain('data-anchor');
    expect(text).toContain('data-number');
  });

  it('teaches the field names of rules, nodes and edges', () => {
    const text = renderOneprdRequirementDirective();
    for (const field of ['"id"', '"number"', '"title"', '"detail"', '"acceptance"', '"status"', '"anchor"']) {
      expect(text).toContain(field);
    }
    expect(text).toContain('"ruleIds"');
    expect(text).toContain('"from"');
    expect(text).toContain('"to"');
    expect(text).toContain('"label"');
  });

  it('keeps every rule anchor a unique data-aiprd value of that page', () => {
    const text = renderOneprdRequirementDirective();
    expect(text).toContain('data-aiprd');
    expect(text).toMatch(/unique/u);
    expect(text).toMatch(/one element per value|exactly one element/u);
  });

  it('carries the shared design-system rules for each preset', () => {
    for (const { id } of STUDIO_PRESETS) {
      expect(renderOneprdRequirementDirective(id)).toContain(studioPresetPrompt(id));
    }
  });

  it('ignores a preset the shared design system does not know', () => {
    const text = renderOneprdRequirementDirective('ztocc-none');
    expect(text).not.toContain('ztocc-none');
    expect(text).not.toContain('Design preset');
  });
});
