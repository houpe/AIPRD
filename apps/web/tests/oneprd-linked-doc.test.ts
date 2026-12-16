// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';

import { readLinkedDocs } from '../src/oneprd/LinkedDoc';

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
