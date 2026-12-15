import type { Dict, Locale } from '../../src/i18n/types';
import { registerLocaleDict } from '../../src/i18n/locale-dicts';
import { ar } from '../../src/i18n/locales/ar';
import { de } from '../../src/i18n/locales/de';
import { esES } from '../../src/i18n/locales/es-ES';
import { fa } from '../../src/i18n/locales/fa';
import { fr } from '../../src/i18n/locales/fr';
import { hu } from '../../src/i18n/locales/hu';
import { id } from '../../src/i18n/locales/id';
import { it } from '../../src/i18n/locales/it';
import { ja } from '../../src/i18n/locales/ja';
import { ko } from '../../src/i18n/locales/ko';
import { pl } from '../../src/i18n/locales/pl';
import { ptBR } from '../../src/i18n/locales/pt-BR';
import { ru } from '../../src/i18n/locales/ru';
import { th } from '../../src/i18n/locales/th';
import { tr } from '../../src/i18n/locales/tr';
import { uk } from '../../src/i18n/locales/uk';
import { zhTW } from '../../src/i18n/locales/zh-TW';

const TEST_LOCALES = {
  ar, de, 'es-ES': esES, fa, fr, hu, id, it, ja, ko, pl,
  'pt-BR': ptBR, ru, th, tr, uk, 'zh-TW': zhTW,
} satisfies Record<Exclude<Locale, 'en' | 'zh-CN'>, Dict>;

/** Registers the lazily loaded production dictionaries for tests that render non-default locales synchronously. */
export function preloadTestLocales(): void {
  for (const [locale, dict] of Object.entries(TEST_LOCALES)) {
    registerLocaleDict(locale as Locale, dict);
  }
}
