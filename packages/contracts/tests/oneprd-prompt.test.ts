import { describe, expect, it } from 'vitest';

import { STUDIO_PRESETS, studioPresetPrompt } from '../src/studio';
import { ONEPRD_JSON_FENCE, renderOneprdRequirementDirective } from '../src/prompts/oneprd-contract';

describe('renderOneprdRequirementDirective', () => {
  it('separates discovery from delivery and requests only selected extra chapters', () => {
    for (const approach of ['explore', 'clarify'] as const) {
      const text = renderOneprdRequirementDirective(undefined, { mode: 'generate', approach });
      expect(text).toContain('<question-form');
      expect(text).not.toContain('oneprd-json');
    }
    const text = renderOneprdRequirementDirective(undefined, { mode: 'generate', outputs: ['events'] });
    expect(text).toContain('"events"');
    expect(text).not.toContain('"plan"');
  });

  it('names the fence and the pages payload', () => {
    const text = renderOneprdRequirementDirective();
    expect(ONEPRD_JSON_FENCE).toBe('oneprd-json');
    expect(text).toContain('```oneprd-json');
    expect(text).toContain('"pages"');
    expect(text).toContain('"pending"');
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
