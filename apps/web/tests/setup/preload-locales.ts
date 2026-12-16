import { preloadTestLocales } from '../helpers/preload-locales';

// Tests render non-default locales synchronously; preload the lazily split
// production dictionaries so assertions do not race the dynamic import.
preloadTestLocales();
