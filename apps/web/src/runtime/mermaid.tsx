import { useEffect, useId, useState, type ReactNode } from 'react';
import type { MermaidConfig } from 'mermaid';

export const MERMAID_LANGUAGE = 'mermaid';
export const MARKDOWN_MERMAID_ATTR = 'data-markdown-mermaid';
export const MERMAID_DIAGRAM_CLASS = 'markdown-mermaid-diagram';

const MERMAID_STATE_ATTR = 'data-markdown-mermaid-state';
const MERMAID_CONFIG: MermaidConfig = {
  startOnLoad: false,
  securityLevel: 'strict',
  suppressErrorRendering: true,
};

type MermaidApi = (typeof import('mermaid'))['default'];

let mermaidPromise: Promise<MermaidApi> | null = null;
let mermaidIdSequence = 0;

export function isMermaidLanguage(language: string | null | undefined): boolean {
  return (language ?? '').trim().toLowerCase() === MERMAID_LANGUAGE;
}

function loadMermaid(): Promise<MermaidApi> {
  if (!mermaidPromise) {
    mermaidPromise = import('mermaid')
      .then(({ default: mermaid }) => {
        mermaid.initialize(MERMAID_CONFIG);
        return mermaid;
      })
      .catch((error: unknown) => {
        mermaidPromise = null;
        throw error;
      });
  }
  return mermaidPromise;
}

export async function renderMermaidSvg(source: string, id: string): Promise<string | null> {
  if (!source.trim()) return null;
  try {
    const mermaid = await loadMermaid();
    if (typeof mermaid.parse === 'function') {
      const parsed = await mermaid.parse(source, { suppressErrors: true });
      if (parsed === false) return null;
    }
    const { svg } = await mermaid.render(id, source);
    const normalized = svg?.trim() ?? '';
    return /^<svg[\s>]/i.test(normalized) ? normalized : null;
  } catch {
    return null;
  }
}

function nextMermaidId(prefix: string): string {
  mermaidIdSequence += 1;
  return `od-mermaid-${prefix}-${mermaidIdSequence}`;
}

export function MermaidBlock({ source, fallback }: { source: string; fallback: ReactNode }) {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [elementId] = useState(() => `${nextMermaidId('react')}-${reactId || 'block'}`);
  const [rendered, setRendered] = useState<{ source: string; svg: string } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRendered(null);
    if (!source.trim()) return undefined;
    void renderMermaidSvg(source, elementId).then((svg) => {
      if (!cancelled && svg) setRendered({ source, svg });
    });
    return () => {
      cancelled = true;
    };
  }, [source, elementId]);

  const svg = rendered?.source === source ? rendered.svg : null;
  if (!svg) return <>{fallback}</>;
  return (
    <div className="md-code-block md-mermaid-block" data-mermaid-rendered="true">
      <div className="md-code-header">
        <span className="md-code-lang">{MERMAID_LANGUAGE}</span>
      </div>
      <div
        className="md-code-body md-mermaid-diagram"
        // Mermaid securityLevel "strict" sanitizes the generated SVG with DOMPurify.
        dangerouslySetInnerHTML={{ __html: svg }}
      />
    </div>
  );
}

// The preview article can be re-rendered while mermaid is still loading, which
// replaces the captured <pre> with an equivalent node; re-find it by position.
function resolvePlaceholder(
  root: HTMLElement,
  placeholder: HTMLElement,
  index: number,
  source: string,
): HTMLElement | null {
  if (root.contains(placeholder)) return placeholder;
  const current = root.querySelectorAll<HTMLElement>(`pre[${MARKDOWN_MERMAID_ATTR}="true"]`)[index];
  return current && (current.textContent ?? '') === source ? current : null;
}

export function hydrateMarkdownMermaidBlocks(root: HTMLElement): () => void {
  if (typeof document === 'undefined') return () => {};
  const placeholders = Array.from(
    root.querySelectorAll<HTMLElement>(`pre[${MARKDOWN_MERMAID_ATTR}="true"]`),
  );
  let cancelled = false;
  placeholders.forEach((placeholder, index) => {
    if (placeholder.getAttribute(MERMAID_STATE_ATTR) === 'rendered') return;
    const source = placeholder.textContent ?? '';
    void renderMermaidSvg(source, nextMermaidId('static')).then((svg) => {
      if (cancelled) return;
      const target = resolvePlaceholder(root, placeholder, index, source);
      if (!target || target.getAttribute(MERMAID_STATE_ATTR) === 'rendered') return;
      if (!svg) {
        target.setAttribute(MERMAID_STATE_ATTR, 'fallback');
        return;
      }
      const diagram = document.createElement('div');
      diagram.className = MERMAID_DIAGRAM_CLASS;
      diagram.innerHTML = svg;
      target.parentNode?.insertBefore(diagram, target);
      target.hidden = true;
      target.setAttribute(MERMAID_STATE_ATTR, 'rendered');
    });
  });
  return () => {
    cancelled = true;
  };
}
