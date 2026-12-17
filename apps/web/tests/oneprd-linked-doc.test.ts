// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import { migrateLegacyHtml, readLinkedDocs } from '../src/oneprd/LinkedDoc';

afterEach(() => {
  vi.unstubAllGlobals();
});

function stubJson(body: unknown, status = 200) {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })) as unknown as typeof fetch);
}

const withControl = '<h1>购物流程</h1><p><button data-page="主页.html" data-anchor="@#loginBtn">登录</button></p>';
const withoutControl = '<h1>测试</h1><h2>背景与目</h2>';

it('reads a legacy document that has no articlePages', async () => {
  stubJson({ articles: [withControl, withoutControl] });
  const articles = await readLinkedDocs('/raw');
  expect(articles.map(item => item.page)).toEqual(['主页.html', '']);
  expect(articles[0]?.title).toBe('购物流程');
});

it('reads the oldest single-html document', async () => {
  stubJson({ html: withControl });
  const articles = await readLinkedDocs('/raw');
  expect(articles).toHaveLength(1);
  expect(articles[0]?.page).toBe('主页.html');
});

it('migrates legacy articles without controls into the six-column table', async () => {
  stubJson({ articles: [withoutControl], articlePages: [''] });
  const [article] = await readLinkedDocs('/raw');
  const root = new DOMParser().parseFromString(article?.html ?? '', 'text/html');
  expect(root.querySelector('h1')?.textContent).toBe('测试');
  expect([...root.querySelectorAll('thead th')].map(cell => cell.textContent?.trim()))
    .toEqual(['页面目标', '交互说明', '业务规则', '异常处理', '验收标准', '其他']);
  expect(root.querySelector<HTMLTableRowElement>('tbody tr')?.cells).toHaveLength(6);
  expect(article?.html).toContain('背景与目');
});

it('keeps an edited table intact instead of nesting it during legacy migration', () => {
  const edited = '<h1>首页</h1><table><tbody><tr><th>页面目标</th><th>交互说明</th></tr>'
    + '<tr><td><button data-page="首页.html" data-anchor="@#search">搜索</button></td><td>说明</td></tr></tbody></table>';
  const result = migrateLegacyHtml(edited, '首页.html');
  const root = new DOMParser().parseFromString(result.html, 'text/html');
  expect(result.migrated).toBe(false);
  expect(root.querySelectorAll('table')).toHaveLength(1);
  expect(root.querySelector('button')?.getAttribute('data-number')).toBe('1');
});

it('keeps one article per page in the current format', async () => {
  stubJson({ articles: [withControl, withControl], articlePages: ['主页.html', '主页.html'] });
  const articles = await readLinkedDocs('/raw');
  expect(articles).toHaveLength(1);
});

it('returns nothing when the document does not exist', async () => {
  stubJson({}, 404);
  expect(await readLinkedDocs('/raw')).toEqual([]);
});

it('still fails on a document that is not readable', async () => {
  stubJson({ articles: [42] });
  await expect(readLinkedDocs('/raw')).rejects.toThrow();
});
