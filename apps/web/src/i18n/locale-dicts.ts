import type { Dict, Locale } from './types';
import { en } from './locales/en';
import { zhCN } from './locales/zh-CN';

// Only the fallback and the primary CJK locale stay in the initial bundle.
// The other 17 dictionaries are ~400KB each; eagerly importing them added
// ~19MB to the dev layout chunk and made first paint/parse take seconds.
const DICTS: Partial<Record<Locale, Dict>> = { en, 'zh-CN': zhCN };

const LOADERS: Record<Locale, () => Promise<Dict>> = {
  'en': async () => en,
  'zh-CN': async () => zhCN,
  'ar': async () => (await import('./locales/ar')).ar,
  'de': async () => (await import('./locales/de')).de,
  'es-ES': async () => (await import('./locales/es-ES')).esES,
  'fa': async () => (await import('./locales/fa')).fa,
  'fr': async () => (await import('./locales/fr')).fr,
  'hu': async () => (await import('./locales/hu')).hu,
  'id': async () => (await import('./locales/id')).id,
  'it': async () => (await import('./locales/it')).it,
  'ja': async () => (await import('./locales/ja')).ja,
  'ko': async () => (await import('./locales/ko')).ko,
  'pl': async () => (await import('./locales/pl')).pl,
  'pt-BR': async () => (await import('./locales/pt-BR')).ptBR,
  'ru': async () => (await import('./locales/ru')).ru,
  'th': async () => (await import('./locales/th')).th,
  'tr': async () => (await import('./locales/tr')).tr,
  'uk': async () => (await import('./locales/uk')).uk,
  'zh-TW': async () => (await import('./locales/zh-TW')).zhTW,
};

const pending = new Map<Locale, Promise<Dict>>();

export function hasLoadedDict(locale: Locale): boolean {
  return DICTS[locale] != null;
}

export function getLoadedDict(locale: Locale): Dict {
  return DICTS[locale] ?? en;
}

export function registerLocaleDict(locale: Locale, dict: Dict): void {
  DICTS[locale] = dict;
}

export function loadLocaleDict(locale: Locale): Promise<Dict> {
  const existing = DICTS[locale];
  if (existing) return Promise.resolve(existing);
  const inFlight = pending.get(locale);
  if (inFlight) return inFlight;
  const task = LOADERS[locale]().then((dict) => {
    DICTS[locale] = dict;
    pending.delete(locale);
    return dict;
  }).catch((err) => {
    pending.delete(locale);
    throw err;
  });
  pending.set(locale, task);
  return task;
}
