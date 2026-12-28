// The shared "PRD 预览" page embeds the prebuilt app viewer + the project data.
// User content may only travel inside the escaped JSON block, and the viewer
// scripts must not be able to close their own <script> element.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { viewerShareDocument } from '../src/studio/preview-share.js';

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
});
