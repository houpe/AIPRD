const HOME_COMPOSER_PROMPT_KEY = 'open-design:home-composer:prompt';

// `EntryShell` keeps `HomeView` permanently mounted and toggles it with CSS
// visibility instead of unmounting it on every Home/Community/... view
// switch. A later `seedHomeComposerPrompt` call (from e.g. Community's
// "使用提示词"/Prompt button) therefore dispatches a live event so the mounted
// HomeView can pick up the seed directly; the draft key stays as the
// true-cold-mount fallback.
export const HOME_COMPOSER_SEED_EVENT = 'open-design:home-composer:seed';

export function writeHomeComposerDraft(key: string, value: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // Storage unavailable (private mode / quota exceeded) — degrade silently to
    // in-memory-only state; the composer still works for this session.
  }
}

/**
 * Seed the Home composer's prompt — used when another surface hands the user
 * into Home with a starting prompt (e.g. Community's "使用提示词"/Prompt
 * button). Writes the draft key (covers a true cold mount) AND dispatches a
 * live event (covers the common case where `HomeView` is already mounted and
 * just gets toggled visible).
 */
export function seedHomeComposerPrompt(
  prompt: string,
  target: 'page' | 'dock' = 'page',
): void {
  if (target === 'page') writeHomeComposerDraft(HOME_COMPOSER_PROMPT_KEY, prompt);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(HOME_COMPOSER_SEED_EVENT, { detail: { prompt, target } }),
    );
  }
}

export { HOME_COMPOSER_PROMPT_KEY };
