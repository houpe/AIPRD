// Builds the standalone viewer embedded into shared "PRD 预览" pages.
// Output: apps/web/public/oneprd-share/viewer.js + viewer.css.
//
// `pnpm --filter @open-design/web build` runs this first, so every packaged app
// ships a viewer built from the same source as its in-app preview. Between
// 2026-12-17 and 2026-12-29 the committed viewer was not regenerated after
// seven commits changed the preview components, and shared pages silently
// lacked what the app already had. Commit the regenerated files with the
// source change that produced them.
import { build } from 'esbuild';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readFileSync, writeFileSync } from 'node:fs';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '../public/oneprd-share');

// The shared page always renders in Chinese with plain text code blocks and no
// whiteboards: drop the 17 other dictionaries, all localized catalogues, the
// shiki highlighter (wasm) and the excalidraw + mermaid engine graph so the
// bundle stays a few MB instead of ~28MB.
const LOCALE_EXPORTS = {
  ar: 'ar', de: 'de', 'es-ES': 'esES', fa: 'fa', fr: 'fr', hu: 'hu', id: 'id', it: 'it',
  ja: 'ja', ko: 'ko', pl: 'pl', 'pt-BR': 'ptBR', ru: 'ru', th: 'th', tr: 'tr', uk: 'uk', 'zh-TW': 'zhTW',
};

const shims = {
  name: 'oneprd-share-shims',
  setup(plugin) {
    // esbuild hands over the import path as written (`./locales/ar`), so match
    // on the importer's location as well as the specifier.
    plugin.onResolve({ filter: /^(?:\.\/|.*\/i18n\/)locales\/([^/]+)$/ }, (args) => {
      const match = /locales\/([^/]+)$/.exec(args.path);
      const locale = match?.[1] ?? '';
      if (!locale || locale === 'en' || locale === 'zh-CN' || !args.importer.includes('/i18n/')) return null;
      return { path: `locale:${locale}`, namespace: 'share-shim' };
    });
    plugin.onResolve({ filter: /(?:^|\.\/|\/i18n\/)content(\.\w+)?$/ }, (args) => {
      const bare = args.path.replace(/^\.\//, '');
      if (bare !== 'content' && !bare.startsWith('content.') && !args.path.endsWith('/i18n/content')) return null;
      if (bare !== 'content' && !args.path.includes('/i18n/content') && !args.importer.includes('/i18n/')) return null;
      return { path: 'content', namespace: 'share-shim' };
    });
    plugin.onResolve({ filter: /^(\.\/shiki|.*\/runtime\/shiki(\.\w+)?)$/ }, (args) => {
      if (args.path.startsWith('.') && !args.importer.includes('/runtime/')) return null;
      return { path: 'shiki', namespace: 'share-shim' };
    });
    plugin.onResolve({ filter: /^@excalidraw\// }, () => ({ path: 'excalidraw', namespace: 'share-shim' }));
    // The diagram engine is loaded on demand, but a single-file bundle has no
    // chunks to load: it would be inlined whole, 2.1 MB of mermaid plus its
    // layout libraries and KaTeX, into every shared page. `MermaidBlock` keeps
    // a diagram's source on screen when rendering comes back empty, so that is
    // what a shared page shows for a diagram.
    plugin.onResolve({ filter: /^mermaid$/ }, () => ({ path: 'mermaid', namespace: 'share-shim' }));
    plugin.onLoad({ filter: /.*/, namespace: 'share-shim' }, (args) => {
      if (args.path === 'mermaid') {
        return {
          contents: 'export default { initialize() {}, parse: async () => false, render: async () => { throw new Error("Diagrams are not rendered in shared pages"); } };',
          loader: 'js',
        };
      }
      if (args.path.startsWith('locale:')) {
        const locale = args.path.slice('locale:'.length);
        return { contents: `export const ${LOCALE_EXPORTS[locale] ?? 'locale'} = {};`, loader: 'js' };
      }
      if (args.path === 'content') {
        return {
          contents: [
            'export const isLocalizedContentLoaded = () => true;',
            'export const loadLocalizedContent = async () => {};',
            'export const hasLocalizedContent = () => false;',
            'export const localizeSkillName = (_l, s) => s?.name;',
            'export const localizeSkillDescription = (_l, s) => s?.description;',
            'export const localizeSkillPrompt = () => undefined;',
            'export const localizeDesignSystemSummary = (_l, d) => d?.summary;',
            'export const localizeDesignSystemCategory = (_l, c) => c;',
            'export const localizePluginInputLabel = (_l, k) => k;',
          ].join('\n'),
          loader: 'js',
        };
      }
      if (args.path === 'shiki') {
        return { contents: 'export const highlightCode = async () => "";', loader: 'js' };
      }
      return {
        contents: [
          'export const exportToSvg = async () => { throw new Error("白板预览在分享页不可用"); };',
          'export const restore = () => ({ elements: [], appState: {}, files: {} });',
          'export default {};',
        ].join('\n'),
        loader: 'js',
      };
    });
  },
};

await build({
  entryPoints: [path.join(here, 'main.tsx')],
  outfile: path.join(outDir, 'viewer.js'),
  bundle: true,
  format: 'iife',
  platform: 'browser',
  target: ['chrome110', 'safari16'],
  minify: true,
  jsx: 'automatic',
  legalComments: 'none',
  // A shared page has no `process` object: every `process.env.*` the preview
  // components read must be inlined here, or the viewer throws the first time
  // such a branch runs. Next inlines NEXT_PUBLIC_ONEDESIGN_SERVICE for the app;
  // this committed viewer is shipped by every build, the browser-service one
  // included, so it is never itself a service build.
  define: {
    'process.env.NODE_ENV': '"production"',
    'process.env.NEXT_PUBLIC_ONEDESIGN_SERVICE': '"0"',
  },
  // The design-export penpot library is a dynamic import the preview never calls.
  external: ['@penpot/library'],
  loader: {
    '.woff2': 'dataurl',
    '.woff': 'dataurl',
    '.ttf': 'dataurl',
    '.otf': 'dataurl',
    '.svg': 'dataurl',
    '.png': 'dataurl',
    '.jpg': 'dataurl',
    '.gif': 'dataurl',
    '.webp': 'dataurl',
  },
  // Absolute public paths (/fonts/..., /brand-icon.svg) are not files next to
  // the CSS; leave them out instead of failing the build.
  plugins: [shims, {
    name: 'external-public-root-urls',
    setup(plugin) {
      plugin.onResolve({ filter: /^\/(fonts|brand-icon)/ }, (args) => ({ path: args.path, external: true }));
    },
  }],
  logLevel: 'warning',
});
// Absolute /fonts/... @font-face rules can never load in the shared page (it
// has no /fonts route and CSP allows only data: fonts); drop them.
const cssFile = path.join(outDir, 'viewer.css');
const css = readFileSync(cssFile, 'utf8').replace(/@font-face\s*\{[^}]*url\(\s*["']?\/fonts\/[^}]*\}/g, '');
writeFileSync(cssFile, css);
console.log('share viewer built ->', outDir);
