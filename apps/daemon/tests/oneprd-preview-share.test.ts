// The shared "PRD 预览" page embeds the prebuilt app viewer + the project data.
// User content may only travel inside the escaped JSON block, and the viewer
// scripts must not be able to close their own <script> element.
import { describe, expect, it } from 'vitest';
import { viewerShareDocument } from '../src/studio/preview-share.js';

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
});
