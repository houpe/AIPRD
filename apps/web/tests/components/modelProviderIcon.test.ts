import { describe, expect, it } from 'vitest';

import { modelProviderIconSrc } from '../../src/components/modelProviderIcon';

describe('modelProviderIconSrc', () => {
  it('maps AMR-style provider/model ids to their bundled brand mark', () => {
    expect(modelProviderIconSrc('anthropic/claude-sonnet-4-5')).toBe('/agent-icons/claude.svg');
    expect(modelProviderIconSrc('openai/gpt-5')).toBe('/model-icons/openai.svg');
    expect(modelProviderIconSrc('google/gemini-2.5-pro')).toBe('/model-icons/google-gemini.svg');
    expect(modelProviderIconSrc('xai/grok-4')).toBe('/model-icons/x.svg');
    expect(modelProviderIconSrc('deepseek/deepseek-chat')).toBe('/agent-icons/deepseek.svg');
    expect(modelProviderIconSrc('qwen/qwen3-max')).toBe('/agent-icons/qwen.svg');
    expect(modelProviderIconSrc('openrouter/anthropic/claude-sonnet-4-5')).toBe(
      '/model-icons/openrouter.svg',
    );
  });

  it('matches on provider-name substrings so aliased prefixes still resolve', () => {
    // Some catalogs prefix with the vendor's brand name rather than the bare
    // provider slug (e.g. a "claude" or "gpt" prefix instead of "anthropic"/"openai").
    expect(modelProviderIconSrc('claude/claude-opus-4-5')).toBe('/agent-icons/claude.svg');
    expect(modelProviderIconSrc('gpt/gpt-4.1')).toBe('/model-icons/openai.svg');
    expect(modelProviderIconSrc('gemini/gemini-2.5-flash')).toBe('/model-icons/google-gemini.svg');
    expect(modelProviderIconSrc('grok/grok-4')).toBe('/model-icons/x.svg');
  });

  it('returns null for ids with no provider prefix', () => {
    // The CLI-config default and other bare model ids carry no `provider/`
    // segment — callers must fall back to a neutral/agent mark themselves.
    expect(modelProviderIconSrc('default')).toBeNull();
    expect(modelProviderIconSrc('sonnet')).toBeNull();
    expect(modelProviderIconSrc('custom-codex-model')).toBeNull();
  });

  it('returns null for an unrecognized provider prefix', () => {
    expect(modelProviderIconSrc('mistral/mistral-large')).toBeNull();
  });

  it('resolves the real vendor through routed gateway ids', () => {
    expect(modelProviderIconSrc('magpie/auto/glm-5.4')).toBe('/agent-icons/glm.svg');
    expect(modelProviderIconSrc('magpie/zhipu/glm-5.3-flash')).toBe('/agent-icons/glm.svg');
    expect(modelProviderIconSrc('magpie/auto/gpt-6.3-astra')).toBe('/model-icons/openai.svg');
    expect(modelProviderIconSrc('magpie/ztocc-gpt/gpt-6.3-astra')).toBe('/model-icons/openai.svg');
    expect(modelProviderIconSrc('magpie/auto/gemini-4-neon')).toBe('/model-icons/google-gemini.svg');
    expect(modelProviderIconSrc('magpie/auto/kimi-k3.1-pro')).toBe('/agent-icons/kimi.svg');
    expect(modelProviderIconSrc('magpie/auto/claude-sonnet-5')).toBe('/agent-icons/claude.svg');
    expect(modelProviderIconSrc('opencode/deepseek-v4.1-flash-free')).toBe('/agent-icons/deepseek.svg');
    expect(modelProviderIconSrc('magpie/tencent-cloud/minimax-m4')).toBe('/model-icons/minimax.svg');
    expect(modelProviderIconSrc('opencode/muse-ember-1.1-free')).toBe('/model-icons/meta.png');
  });

  it('falls back to the gateway brand mark when a routed model has no vendor', () => {
    expect(modelProviderIconSrc('magpie/auto/hy4flash-free')).toBe('/model-icons/magpie.png');
    expect(modelProviderIconSrc('opencode/big-pickle')).toBe('/agent-icons/opencode.svg');
  });

  it('returns null for empty or missing input', () => {
    expect(modelProviderIconSrc(null)).toBeNull();
    expect(modelProviderIconSrc(undefined)).toBeNull();
    expect(modelProviderIconSrc('')).toBeNull();
  });
});
