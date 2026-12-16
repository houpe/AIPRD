// The shared "PRD 预览" page is a static twin of the in-app preview: page
// tree, prototype and requirements must switch without the app, and no page
// content may reach the document as markup.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import type { ProjectPrd } from '@open-design/contracts/studio';
import { previewDocument } from '../src/studio/preview-document.js';

// Daemon tests compile without the DOM lib, so the page is touched through a minimal shape.
type El = {
  textContent: string | null;
  className: string;
  hidden: boolean;
  srcdoc?: string;
  click(): void;
  getAttribute(name: string): string | null;
  hasAttribute(name: string): boolean;
  classList: { contains(name: string): boolean };
};
type Doc = { querySelector(selector: string): unknown; querySelectorAll(selector: string): Iterable<unknown> };

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options: { url: string; runScripts: 'dangerously' }) => {
    window: { document: Doc };
  };
};

const one = (doc: Doc, selector: string): El | null => doc.querySelector(selector) as El | null;
const all = (doc: Doc, selector: string): El[] => Array.from(doc.querySelectorAll(selector)) as El[];

const prd = (title: string, anchor: string): ProjectPrd => ({
  title,
  background: '背景 <script>alert(1)</script>',
  goal: '目标',
  ideal: '',
  testCases: '',
  risks: '',
  rules: [
    { id: 'r1', number: 1, title: '规则一', detail: '**加粗** 与 `code`', acceptance: '验收 A', status: 'confirmed', anchor },
    { id: 'r2', number: 2, title: '规则二', detail: '', acceptance: '', status: 'draft', anchor: '' },
  ],
  nodes: [{ id: 'n1', label: '首页', ruleIds: ['r1'] }],
  edges: [{ from: 'n1', to: 'n1', label: '' }],
  pending: false,
} as ProjectPrd);

const open = (hash = '') => {
  const html = previewDocument({
    projectName: '问卷 <系统>',
    pages: [
      { path: 'a.html', title: 'A 页', version: 1, html: '<html><body><p data-aiprd="btn">a-marker</p></body></html>', prd: prd('A', 'btn') },
      { path: 'b.html', title: 'B 页', html: '<html><body>b-marker</body></html>', prd: null },
    ],
    projectDoc: '<h1>基础信息</h1><p>doc-marker</p>',
    css: '.pv-x{color:red}</style><script>alert(2)</script>',
    initialPath: 'a.html',
  });
  const dom = new JSDOM(html, { url: `https://share.example/${hash}`, runScripts: 'dangerously' });
  return { html, doc: dom.window.document };
};

describe('onePRD shared preview document', () => {
  it('keeps page content and project text out of the markup', () => {
    const { html } = open();
    // The JSON block is the only place prototype/project HTML travels, escaped.
    expect(html).toContain('<h1 class="pv-project">问卷 &lt;系统&gt;</h1>');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).not.toContain('<script>alert(2)</script>');
    // Client CSS cannot close the style element.
    expect(html).toContain('.pv-x{color:red}<\\/style>');
    expect(html).not.toContain('</style><script>alert(2)');
  });

  it('switches pages and shows the requirements like the in-app preview', () => {
    const { doc } = open();
    const buttons = all(doc, '#pv-pages .pv-nav-item');
    expect(buttons.map((button) => button.textContent?.trim())).toEqual(['A 页2', 'B 页']);
    expect(one(doc, '.pv-project')?.textContent).toBe('问卷 <系统>');
    expect(one(doc, '.pv-title')?.textContent).toBe('A 页');
    const meta = one(doc, '.pv-meta')?.textContent ?? '';
    expect(meta).toContain('v1');
    expect(meta).toContain('2 条需求');
    expect(meta).toContain('1 条已确认');
    // Markdown becomes elements, never markup; chapter prose stays plain text.
    expect(one(doc, '.oneprd-markdown strong')?.textContent).toBe('加粗');
    expect(one(doc, '.oneprd-markdown code')?.textContent).toBe('code');
    expect(one(doc, '.pv-prose')?.textContent).toContain('<script>alert(1)</script>');
    expect(one(doc, '.pv-rules .pv-rule')).not.toBeNull();
    expect(one(doc, '.pv-flow__step')?.textContent).toContain('首页');
    const frame = one(doc, '#pv-frame')!;
    expect(frame.srcdoc).toContain('a-marker');
    expect(frame.srcdoc).toContain('parent.postMessage');

    buttons[1]!.click();
    expect(one(doc, '.pv-title')?.textContent).toBe('B 页');
    expect(frame.srcdoc).toContain('b-marker');
    expect(one(doc, '.pv-empty')?.textContent).toContain('这个页面还没有保存的 PRD 信息');
    expect(buttons[1]!.getAttribute('aria-current')).toBe('page');
    expect(buttons[0]!.hasAttribute('aria-current')).toBe(false);
  });

  it('opens the project doc in place of the prototype', () => {
    const { doc } = open('#doc=project');
    expect(one(doc, '#pv-main')?.classList.contains('pv-main--project')).toBe(true);
    expect(one(doc, '#pv-center')?.hasAttribute('hidden')).toBe(true);
    const paper = one(doc, '.pv-share-paper')!;
    // The project doc is user-authored HTML: it only ever renders in a script-less sandbox.
    expect(paper.getAttribute('sandbox')).toBe('');
    expect(paper.srcdoc).toContain('doc-marker');
    expect(one(doc, '.pv-meta')?.textContent).toContain('1 个页面');
  });
});
