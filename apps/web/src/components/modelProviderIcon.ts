// Brand mark for a model id. Accepts both BYOK-style `provider/model` ids
// (e.g. `anthropic/claude-sonnet-4-5`), routed gateway ids
// (`magpie/zhipu/glm-5.4`, `opencode/deepseek-v4.1-flash-free`) and bare
// catalog ids (`claude-fable-5`, `deepseek-v4-flash`). The leading segment
// wins when it names a known vendor; otherwise the rest of the path is
// scanned for the real model vendor. Unknown vendors return null and callers
// fall back to a neutral/agent mark instead of inventing artwork.

const VENDOR_ICONS: Record<string, string> = {
  claude: '/agent-icons/claude.svg',
  openai: '/model-icons/openai.svg',
  gemini: '/model-icons/google-gemini.svg',
  grok: '/model-icons/x.svg',
  deepseek: '/agent-icons/deepseek.svg',
  glm: '/agent-icons/glm.svg',
  qwen: '/agent-icons/qwen.svg',
  kimi: '/agent-icons/kimi.svg',
  mimo: '/agent-icons/mimo.svg',
  minimax: '/model-icons/minimax.svg',
  meta: '/model-icons/meta.png',
  doubao: '/model-icons/bytedance.svg',
  openrouter: '/model-icons/openrouter.svg',
};

function tokens(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function vendorKeyFromTokens(parts: string[]): string | null {
  for (const token of parts) {
    if (token.includes('anthropic') || token.includes('claude')) return 'claude';
    if (
      token.includes('openai') ||
      token.includes('chatgpt') ||
      token.includes('gpt') ||
      /^o[134]$/.test(token)
    )
      return 'openai';
    if (token.includes('google') || token.includes('gemini') || token.includes('gemma'))
      return 'gemini';
    if (token.includes('xai') || token.includes('grok')) return 'grok';
    if (token.includes('deepseek')) return 'deepseek';
    if (token.includes('glm') || token.includes('zhipu') || token === 'zai') return 'glm';
    if (token.includes('qwen') || token.includes('qwq')) return 'qwen';
    if (token.includes('kimi') || token.includes('moonshot')) return 'kimi';
    if (token.includes('mimo')) return 'mimo';
    if (token.includes('minimax')) return 'minimax';
    if (token.includes('muse') || token.includes('meta') || token.includes('llama'))
      return 'meta';
    if (token.includes('doubao') || token.includes('bytedance')) return 'doubao';
    if (token.includes('openrouter')) return 'openrouter';
  }
  return null;
}

/** Canonical vendor key for a model id, or null when no vendor is known. */
export function modelProviderKey(modelId: string | null | undefined): string | null {
  if (!modelId) return null;
  const trimmed = modelId.trim();
  if (!trimmed || trimmed === 'default') return null;
  const slash = trimmed.indexOf('/');
  if (slash > 0) {
    const prefixKey = vendorKeyFromTokens(tokens(trimmed.slice(0, slash)));
    if (prefixKey) return prefixKey;
    return vendorKeyFromTokens(tokens(trimmed.slice(slash + 1)));
  }
  return vendorKeyFromTokens(tokens(trimmed));
}

export function modelProviderIconSrc(
  modelId: string | null | undefined,
): string | null {
  if (!modelId) return null;
  const key = modelProviderKey(modelId);
  if (key) return VENDOR_ICONS[key] ?? null;
  // Routing gateways whose model ids carry no vendor of their own still get
  // their provider's own mark instead of an arbitrary letter.
  const lower = modelId.trim().toLowerCase();
  if (lower.startsWith('opencode/')) return '/agent-icons/opencode.svg';
  if (lower.startsWith('magpie/')) return '/model-icons/magpie.png';
  if (lower.startsWith('vela/')) return '/agent-icons/amr.svg';
  return null;
}
