import { getOpenDesignHost } from '@open-design/host';
import type { AppTheme } from '../types';

const ACCENT_VARS = [
  '--accent',
  '--accent-strong',
  '--accent-soft',
  '--accent-tint',
  '--accent-hover',
] as const;

export const DEFAULT_ACCENT_COLOR = '#353535';
/** Dark-theme twin of the default accent — mirrors tokens.css's dark --accent. */
export const DARK_DEFAULT_ACCENT_COLOR = '#ededed';
export const ACCENT_SWATCHES = [
  DEFAULT_ACCENT_COLOR,
  '#202020',
  '#848484',
  '#87ea5c',
  '#0d5400',
  '#1A74FF',
  '#FFBA12',
  '#FF7528',
  '#F04142',
] as const;

export function normalizeAccentColor(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toLowerCase() : null;
}

export function resolveAccentColor(value: unknown): string {
  return normalizeAccentColor(value) ?? DEFAULT_ACCENT_COLOR;
}

/** The default accent follows the theme: near-black in light, near-white in dark. */
export function resolveAccentForTheme(value: unknown, theme?: AppTheme | null): string {
  const normalized = resolveAccentColor(value);
  return resolveAppTheme(theme) === 'dark' && normalized === DEFAULT_ACCENT_COLOR
    ? DARK_DEFAULT_ACCENT_COLOR
    : normalized;
}

function accentVars(accentColor: string): Record<(typeof ACCENT_VARS)[number], string> {
  return {
    '--accent': accentColor,
    // Keep these mix ratios in sync with the pre-hydration script in app/layout.tsx.
    '--accent-strong': `color-mix(in srgb, ${accentColor} 82%, var(--text-strong))`,
    '--accent-soft': `color-mix(in srgb, ${accentColor} 12%, var(--bg-subtle))`,
    '--accent-tint': `color-mix(in srgb, ${accentColor} 6%, var(--bg-panel))`,
    '--accent-hover': `color-mix(in srgb, ${accentColor} 86%, var(--text-strong))`,
  };
}

export const DEFAULT_APP_THEME = 'light' as const;

/**
 * Light and dark are the shipped themes; legacy "system" falls back to light.
 * `data-theme` is always stamped explicitly so CSS never falls through to the
 * OS media query on its own.
 */
export function resolveAppTheme(persisted?: AppTheme | null): AppTheme {
  return persisted === 'dark' ? 'dark' : DEFAULT_APP_THEME;
}

export function applyAppearanceToDocument({
  accentColor,
  theme,
}: {
  accentColor?: string;
  theme?: AppTheme | null;
}): void {
  const root = document.documentElement;
  const resolved = resolveAppTheme(theme);
  root.setAttribute('data-theme', resolved);
  // Desktop shell: keep the native window appearance (the macOS vibrancy
  // glass material) in step with the app theme.
  getOpenDesignHost()?.appearance?.setTheme(resolved);

  const normalized = resolveAccentColor(accentColor);
  const vars = accentVars(resolveAccentForTheme(normalized, resolved));
  for (const name of ACCENT_VARS) {
    root.style.setProperty(name, vars[name]);
  }
}
