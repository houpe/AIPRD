// The shared "PRD 预览" page embeds the prebuilt app viewer + the project data.
// User content may only travel inside the escaped JSON block, and the viewer
// scripts must not be able to close their own <script> element.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { dedupeSharedRaw, viewerShareDocument } from '../src/studio/preview-share.js';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options: {
    url: string;
    runScripts: 'dangerously';
    beforeParse(window: Record<string, unknown>): void;
  }) => { window: { fetch(url: string): Promise<Response> } };
};

const sample = () => viewerShareDocument({
  projectId: 'p1',
  projectName: '问卷 <系统>',
  payload: {
    project: { id: 'p1', name: '问卷 <系统>' },
    pages: [{ path: 'a.html', title: 'A 页', prd: null }],
  },
  raw: { 'a.html': '<html><body><p data-aiprd="x">a-marker</p></body></html>' },
  projectDoc: '{"html":"<h1>基础信息</h1>"}',
  viewerJs: 'window.__viewer = "<!-- </script><script>alert(1)</script>";',
  viewerCss: '.pv-shell{color:red}</style><script>alert(2)</script>',
  initialPath: 'a.html',
});

describe('onePRD viewer share document', () => {
  it('keeps page data, prototype html and project doc inside the escaped JSON block', () => {
    const html = sample();
    expect(html).toContain('<title>问卷 &lt;系统&gt; · PRD 预览</title>');
    expect(html).toContain('<div id="oneprd-share-root"></div>');
    expect(html).toContain('<html lang="zh-CN" data-theme="light">');
    // Raw prototype markup never appears as markup; it is \u003c-escaped JSON.
    expect(html).not.toContain('<p data-aiprd="x">');
    expect(html).toContain('\\u003cp data-aiprd=\\"x\\"');
    expect(html).not.toContain('<h1>基础信息</h1>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<script>alert(2)</script>');
    // Inline viewer assets are neutralised before embedding.
    expect(html).toContain('window.__viewer = "\\x3C!-- <\\/script><script>alert(1)<\\/script>";');
    expect(html).toContain('.pv-shell{color:red}<\\/style><script>alert(2)<\\/script>');
  });

  it('installs the fetch shim and share params before the viewer runs', () => {
    const html = sample();
    const boot = html.indexOf('window.__ONEPRD_SHARE_PARAMS__');
    const viewer = html.indexOf('window.__viewer =');
    expect(boot).toBeGreaterThan(-1);
    expect(boot).toBeLessThan(viewer);
    expect(html).toContain('oneprd\\/pages$/.test(path)');
    expect(html).toContain("history.replaceState = function () {}");
    expect(html.indexOf('id="oneprd-share-data"')).toBeLessThan(boot);
  });

  it('serves embedded markdown from the share shim at the encoded path', async () => {
    const html = viewerShareDocument({
      projectId: 'p1',
      projectName: '问卷',
      payload: {
        project: { id: 'p1', name: '问卷' },
        pages: [{ path: 'a.html', title: 'A 页', prd: null }],
        markdownFiles: [{ path: 'notes/计划.md', title: '计划' }],
      },
      raw: { 'notes/计划.md': '# 计划\n\n正文内容' },
      projectDoc: null,
      viewerJs: 'window.__viewer = 1;',
      viewerCss: '.pv-shell{}',
      initialPath: 'a.html',
    });
    const dom = new JSDOM(html, {
      url: 'https://share.invalid/',
      runScripts: 'dangerously',
      beforeParse(window) { window.Response = Response; },
    });
    const response = await dom.window.fetch('/api/projects/p1/raw/notes/%E8%AE%A1%E5%88%92.md');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    expect(await response.text()).toBe('# 计划\n\n正文内容');
  });

  // A project's pages repeat big inline blocks: a spec-data script, a shared
  // stylesheet, a framework bundle that differs between pages only in a short
  // middle. A 28-page project came to 19.7 MB that way.
  const padding = (seed: string, size: number) => (seed + 'x').repeat(Math.ceil(size / (seed.length + 1))).slice(0, size);
  const page = (name: string, blocks: string[]) => `<!doctype html><html><head><title>${name}</title></head><body><h1>${name}</h1>${blocks.join('')}</body></html>`;
  const specData = `<script type="application/json" id="spec-data">${padding('{"规则":1}', 12_000)}</script>`;
  const sharedStyle = `<style>${padding('.card{color:red}', 62_000)}</style>`;
  const bundle = (name: string) => `<script>${padding('function boot(){', 150_000)}window.__page=${JSON.stringify(name)};${padding('init();', 90_000)}</script>`;
  const repeated = () => Object.fromEntries(['P0.html', 'P1.html', 'P2.html'].map((name) => [name, page(name, [specData, sharedStyle, bundle(name)])]));
  const embedded = (html: string) => JSON.parse(html.match(/<script type="application\/json" id="oneprd-share-data">([\s\S]*?)<\/script>/u)![1]!) as {
    raw: Record<string, string>;
    sharedBlocks?: string[];
    sharedScripts?: Array<{ pre: string; suf: string; mids: Record<string, string> }>;
  };
  const servedPage = async (html: string, name: string) => {
    const dom = new JSDOM(html, {
      url: 'https://share.invalid/',
      runScripts: 'dangerously',
      beforeParse(window) { window.Response = Response; },
    });
    const response = await dom.window.fetch(`/api/projects/p1/raw/${name}`);
    return { status: response.status, text: await response.text() };
  };
  const shareOf = (raw: Record<string, string>) => viewerShareDocument({
    projectId: 'p1',
    projectName: '重复',
    payload: {
      project: { id: 'p1', name: '重复' },
      pages: Object.keys(raw).map((path) => ({ path, title: path, prd: null })),
    },
    raw,
    projectDoc: null,
    viewerJs: 'window.__viewer = 1;',
    viewerCss: '.pv-shell{}',
  });

  it('stores what the pages repeat once and gives every page back exactly as it was', async () => {
    const raw = repeated();
    const html = shareOf(raw);
    expect(html.length).toBeLessThan(Object.values(raw).join('').length * 0.4);
    const data = embedded(html);
    expect(data.sharedBlocks).toHaveLength(2);
    expect(data.sharedScripts).toHaveLength(1);
    expect(Object.keys(data.sharedScripts![0]!.mids).sort()).toEqual(['P0.html', 'P1.html', 'P2.html']);
    // The page itself no longer carries the blocks, only their placeholders.
    expect(data.raw['P1.html']).not.toContain('spec-data');
    expect(data.raw['P1.html']).not.toContain('<style>');
    expect(data.raw['P1.html']).toContain('\uE0000\uE001\uE0001\uE001\uE1000\uE101');
    for (const name of Object.keys(raw)) {
      const served = await servedPage(html, name);
      expect(served.status).toBe(200);
      expect(served.text).toBe(raw[name]);
    }
  });

  it('leaves a project with nothing worth sharing as it was, without the sharing fields', () => {
    const raw = {
      'a.html': page('a', [`<style>${padding('.a{}', 9_000)}</style>`]),
      'b.html': page('b', [`<style>${padding('.a{}', 9_000)}</style>`, `<script>${padding('var a=1;', 50_000)}</script>`]),
      'c.html': page('c', [`<script>${padding('var b=2;', 50_000)}${padding('var c=3;', 50_000)}</script>`]),
    };
    expect(dedupeSharedRaw(raw)).toEqual({ raw });
    expect(embedded(shareOf(raw))).not.toHaveProperty('sharedBlocks');
  });

  it('does not take a page that already holds a placeholder marker for one that can use them', () => {
    const raw = repeated();
    raw['P2.html'] = raw['P2.html']!.replace('</body>', '<p>\uE000和\uE100</p></body>');
    expect(dedupeSharedRaw(raw)).toEqual({ raw });
  });

  it('keeps scripts that merely start and end alike apart', () => {
    const script = (middle: string) => `<script>${padding('head;', 10_000)}${middle}${padding('tail;', 10_000)}</script>`;
    const raw = { 'a.html': page('a', [script(padding('alpha', 30_000))]), 'b.html': page('b', [script(padding('beta', 30_000))]) };
    expect(dedupeSharedRaw(raw)).toEqual({ raw });
  });

  it('only HTML pages take part', () => {
    const raw = {
      'a.html': page('a', [sharedStyle]),
      'notes/说明.md': `# 说明\n${sharedStyle}`,
      'draft.htm': page('draft', [sharedStyle]),
    };
    const shared = dedupeSharedRaw(raw);
    expect(shared.sharedBlocks).toHaveLength(1);
    expect(shared.raw['a.html']).toBe(page('a', ['\uE0000\uE001']));
    expect(shared.raw['draft.htm']).toBe(page('draft', ['\uE0000\uE001']));
    // Markdown is served as text and never goes through the expansion.
    expect(shared.raw['notes/说明.md']).toBe(raw['notes/说明.md']);
  });
});
