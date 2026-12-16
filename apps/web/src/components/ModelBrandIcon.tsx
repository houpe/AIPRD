import type { CSSProperties } from 'react';
import { modelProviderIconSrc } from './modelProviderIcon';

// Single-color marks whose SVG paint is black / baked dark / `currentColor`.
// Loaded through `<img>` they vanish on dark surfaces; masking them lets
// `background-color: currentColor` follow the surrounding theme ink.
const MONO_ICON_SRCS = new Set([
  '/model-icons/openai.svg',
  '/model-icons/x.svg',
  '/agent-icons/glm.svg',
  '/agent-icons/mimo.svg',
  '/agent-icons/opencode.svg',
]);

interface Props {
  modelId: string | null | undefined;
  size?: number;
  className?: string;
}

export function ModelBrandIcon({ modelId, size = 16, className }: Props) {
  const src = modelProviderIconSrc(modelId);
  if (!src) return null;
  const cls = `model-brand-icon${className ? ` ${className}` : ''}`;
  if (MONO_ICON_SRCS.has(src)) {
    const style: CSSProperties = {
      width: size,
      height: size,
      WebkitMaskImage: `url("${src}")`,
      maskImage: `url("${src}")`,
    };
    return (
      <span
        className={`${cls} model-brand-icon--mono`}
        style={style}
        data-icon-src={src}
        aria-hidden="true"
      />
    );
  }
  return (
    <img
      className={cls}
      src={src}
      alt=""
      width={size}
      height={size}
      data-icon-src={src}
      aria-hidden="true"
      draggable={false}
    />
  );
}
