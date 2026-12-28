// Frozen delivery: a delivery stores the version contents it was frozen from,
// so renaming or deleting the project's files afterwards cannot change what a
// reviewer sees. Freezing also never falls back to a newer version.
import express from 'express';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync, renameSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import type { ProjectPrd } from '@open-design/contracts/studio';
import type { PrdRoutesContext } from '../src/routes/project/oneprd.js';
import { registerPrdRoutes } from '../src/routes/project/oneprd.js';
import { createProjectFileVersion } from '../src/project-file-versions.js';
import { writeAxureShareConfig } from '../src/integrations/axureshare.js';

const { JSDOM } = createRequire(import.meta.url)('jsdom') as {
  JSDOM: new (html: string, options: { url: string; runScripts: 'dangerously' }) => {
    window: { document: { querySelector(selector: 'iframe'): { srcdoc: string } | null }; close(): void };
  };
};

const PROJECT_ID = 'oneprd-fixture';
const IMPORTED_ID = 'imported-fixture';
const HTML_A_V1 =
  '<!doctype html><html><body><h1>a-v1-marker</h1><img src="logo.svg"><p data-aiprd="anchor-a">表单</p></body></html>';
const HTML_A_NEW = '<!doctype html><html><body><h1>a-new-marker</h1></body></html>';
const HTML_B_V1 = '<!doctype html><html><body><h1>b-v1-marker</h1></body></html>';
const HTML_B_V2 = '<!doctype html><html><body><h1>b-v2-marker</h1></body></html>';
const LOGO = '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8"/></svg>';

function prdFor(title: string, ruleTitle: string): ProjectPrd {
  return {
    title,
    background: '背景',
    goal: '目标',
    ideal: '',
    testCases: '',
    risks: '',
    rules: [
      {
        id: `${title}-r1`,
        number: 1,
        title: ruleTitle,
        detail: '详情',
        acceptance: '验收',
        status: 'confirmed',
        anchor: '',
      },
    ],
    nodes: [{ id: 'n1', label: '首页', ruleIds: [`${title}-r1`] }],
    edges: [],
    pending: false,
  };
}

describe('onePRD frozen delivery', () => {
  let projectsRoot: string;
  let server: ReturnType<express.Express['listen']>;
  let baseUrl: string;
  let aV1 = '';
  let bV2 = '';
  let importedDir = '';
  let viewerDir = '';
  let activeViewerDir: string | undefined;
  const importedMeta = () => ({
    kind: 'prototype', baseDir: importedDir, importedFrom: 'folder', entryFile: 'c.html',
  });
  const published: { destination: string; html: string }[] = [];
  const navigationReads: string[] = [];
  let publishFailure: Error | null = null;
  const allow = { read: true, write: true };

  const ctx = (): PrdRoutesContext => ({
    projectsRoot,
    dataDir: path.join(projectsRoot, '.data'),
    get viewerDir() { return activeViewerDir; },
    getProject: async (projectId) => {
      if (projectId === PROJECT_ID) return { metadata: undefined };
      if (projectId === IMPORTED_ID) return { name: '导入项目', metadata: importedMeta() };
      return null;
    },
    resolveProjectDir: (projectId) => path.join(projectsRoot, projectId),
    authorizeRead: async (_req, res) => {
      if (allow.read) return true;
      res.status(403).json({ error: 'FORBIDDEN' });
      return false;
    },
    // Frozen review pages are opened by browser navigation, so their workspace
    // identity arrives as a query instead of headers.
    authorizeReadNavigation: async (req) => {
      navigationReads.push(req.path);
      return true;
    },
    authorizeWrite: async (_req, res) => {
      if (allow.write) return true;
      res.status(403).json({ error: 'FORBIDDEN' });
      return false;
    },
    sendApiError: (res, status, code, message) => {
      res.status(status).json({ error: code, message });
    },
    publish: async (destination, html) => {
      if (publishFailure) throw publishFailure;
      published.push({ destination, html });
      return 'https://cdn.example.com/review.html';
    },
  });

  const call = async (method: string, url: string, body?: unknown) => {
    const init: RequestInit = { method };
    if (body !== undefined) {
      init.headers = { 'content-type': 'application/json' };
      init.body = JSON.stringify(body);
    }
    return fetch(`${baseUrl}${url}`, init);
  };

  beforeAll(async () => {
    projectsRoot = path.join(mkdtempSync(path.join(tmpdir(), 'od-oneprd-')), 'projects');
    const projectDir = path.join(projectsRoot, PROJECT_ID);
    await mkdir(projectDir, { recursive: true });
    await writeFile(path.join(projectDir, 'a.html'), HTML_A_V1);
    await writeFile(path.join(projectDir, 'b.html'), HTML_B_V2);
    await writeFile(path.join(projectDir, 'logo.svg'), LOGO);
    await writeFile(
      path.join(projectDir, 'oneprd-doc2.json'),
      JSON.stringify({ articles: ['<h1>功能说明</h1><p>doc2-marker</p>'], articlePages: ['a.html'] }),
    );
    await writeFile(
      path.join(projectDir, 'oneprd-project.json'),
      JSON.stringify({ html: '<h1>基础信息</h1><p>project-doc-marker</p>' }),
    );
    await writeFile(path.join(projectDir, 'document.md'), '# 新文档\n\nprd-markdown-marker');

    const digest = (text: string) => createHash('sha256').update(text).digest('hex');
    const versionA = await createProjectFileVersion(
      projectsRoot,
      PROJECT_ID,
      'a.html',
      HTML_A_V1,
      { oneprd: prdFor('A 页', '规则A'), prdBase: { versionId: null, digest: digest(HTML_A_V1) } },
    );
    aV1 = versionA.id;
    const versionB1 = await createProjectFileVersion(projectsRoot, PROJECT_ID, 'b.html', HTML_B_V1, {
      oneprd: prdFor('B 页', '规则B-旧'),
      prdBase: { versionId: null, digest: digest(HTML_B_V1) },
    });
    const versionB2 = await createProjectFileVersion(
      projectsRoot,
      PROJECT_ID,
      'b.html',
      HTML_B_V2,
      {
        oneprd: prdFor('B 页', '规则B'),
        prdBase: { versionId: versionB1.id, digest: digest(HTML_B_V1) },
      },
    );
    bV2 = versionB2.id;

    // 导入文件夹项目：数据（.file-versions）在 baseDir 内，不在 projectsRoot/<id>。
    importedDir = path.join(path.dirname(projectsRoot), 'imported-folder');
    await mkdir(importedDir, { recursive: true });
    const htmlCv1 = '<!doctype html><html><body><h1>c-v1-marker</h1></body></html>';
    await writeFile(path.join(importedDir, 'c.html'), htmlCv1);
    await createProjectFileVersion(
      projectsRoot,
      IMPORTED_ID,
      'c.html',
      htmlCv1,
      { oneprd: prdFor('C 页', '规则C'), prdBase: { versionId: null, digest: digest(htmlCv1) } },
      importedMeta(),
    );
    await writeFile(path.join(importedDir, 'c.html'), '<!doctype html><html><body><h1>c-working-marker</h1></body></html>');
    await writeFile(
      path.join(importedDir, 'oneprd-doc2.json'),
      JSON.stringify({ articles: ['<h1>功能说明</h1><p>doc2-marker</p>'], articlePages: ['c.html'] }),
    );
    await writeFile(
      path.join(importedDir, 'oneprd-project.json'),
      JSON.stringify({ html: '<h1>基础信息</h1><p>project-doc-marker</p>' }),
    );
    await writeFile(path.join(importedDir, 'document.md'), '# 导入文档\n\nimport-markdown-marker');

    viewerDir = path.join(path.dirname(projectsRoot), 'viewer');
    await mkdir(viewerDir, { recursive: true });
    await writeFile(path.join(viewerDir, 'viewer.js'), 'window.__viewerMarker=1;');
    await writeFile(path.join(viewerDir, 'viewer.css'), '.pv-shell{}');

    const app = express();
    app.use(express.json());
    registerPrdRoutes(app, ctx());
    server = app.listen(0);
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(path.dirname(projectsRoot), { recursive: true, force: true });
  });

  it('freezes the chosen versions in order and keeps the review page after files change', async () => {
    const frozen = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/deliveries`, {
      name: '迭代一',
      issues: ['费率口径待确认'],
      pages: [
        { path: 'b.html', versionId: bV2 },
        { path: 'a.html', versionId: aV1 },
      ],
    });
    expect(frozen.status).toBe(200);
    const delivery = (await frozen.json()) as {
      id: string;
      pageCount: number;
      pages: { path: string; versionId: string; title: string; bundle?: unknown }[];
    };
    // The freeze response is the summary shape the list returns — frozen
    // bundles stay on disk instead of being re-sent to the browser.
    expect(delivery.pageCount).toBe(2);
    expect(delivery.pages.map((page) => page.path)).toEqual(['b.html', 'a.html']);
    expect(delivery.pages.map((page) => page.versionId)).toEqual([bV2, aV1]);
    expect(delivery.pages.every((page) => page.bundle === undefined)).toBe(true);
    expect(delivery.pages[0]!.title).toBeTruthy();

    const review = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/deliveries/${delivery.id}/review.html`);
    expect(review.status).toBe(200);
    // Opened as a navigation: authorized through the query-scoped reader.
    expect(navigationReads.some((read) => read.endsWith('/review.html'))).toBe(true);
    const first = await review.text();
    expect(first).toContain('b-v2-marker');
    expect(first).toContain('a-v1-marker');
    expect(first).toContain('规则B');
    expect(first).toContain('规则A');
    expect(first).toContain('费率口径待确认');
    for (const [hash, marker] of [['#page=2', 'a-v1-marker'], ['#page=99', 'b-v2-marker']] as const) {
      const dom = new JSDOM(first, { url: `${baseUrl}/${hash}`, runScripts: 'dangerously' });
      try {
        expect(dom.window.document.querySelector('iframe')?.srcdoc).toContain(marker);
      } finally {
        dom.window.close();
      }
    }

    const projectDir = path.join(projectsRoot, PROJECT_ID);
    await writeFile(path.join(projectDir, 'a.html'), HTML_A_NEW);
    await writeFile(path.join(projectDir, 'b.html'), HTML_A_NEW);
    await writeFile(path.join(projectDir, 'logo.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
    renameSync(path.join(projectDir, 'b.html'), path.join(projectDir, 'b-renamed.html'));

    const again = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/deliveries/${delivery.id}/review.html`);
    expect(await again.text()).toBe(first);

    const list = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/deliveries`);
    const listed = (await list.json()) as { deliveries: { id: string; pageCount: number }[] };
    expect(listed.deliveries).toHaveLength(1);
    expect(listed.deliveries[0]!.pageCount).toBe(2);
  });

  it('refuses to freeze when any chosen version cannot be read', async () => {
    const response = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/deliveries`, {
      pages: [
        { path: 'a.html', versionId: aV1 },
        { path: 'b.html', versionId: 'version-missing' },
      ],
    });
    expect(response.status).toBe(404);
    const list = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/deliveries`);
    const listed = (await list.json()) as { deliveries: unknown[] };
    expect(listed.deliveries).toHaveLength(1);
  });

  it('exports one frozen page as the six-file ZIP with the version content inlined', async () => {
    const response = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/export`, {
      path: 'a.html',
      versionId: aV1,
    });
    expect(response.status).toBe(200);
    const zip = await JSZip.loadAsync(Buffer.from(await response.arrayBuffer()));
    expect(Object.keys(zip.files).sort()).toEqual([
      'PRD.md',
      'bundle.json',
      'flow.md',
      'handoff.md',
      'prototype.html',
      'review.html',
    ]);
    expect(Object.keys(zip.files)).toHaveLength(6);
    const prototype = await zip.file('prototype.html')!.async('string');
    expect(prototype).toContain('a-v1-marker');
    expect(prototype).toContain('data:image/svg+xml');
    expect(await zip.file('PRD.md')!.async('string')).toContain('规则A');
  });

  it('publishes only with an explicit second confirmation', async () => {
    const created = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/deliveries`, {
      name: '发布用',
      pages: [{ path: 'a.html', versionId: aV1 }],
    });
    const { id } = (await created.json()) as { id: string };

    const unconfirmed = await call(
      'POST',
      `/api/projects/${PROJECT_ID}/oneprd/deliveries/${id}/publish`,
      { destination: 'https://cdn.example.com/review.html' },
    );
    expect(unconfirmed.status).toBe(400);
    expect(((await unconfirmed.json()) as { error: string }).error).toBe('CONFIRM_REQUIRED');
    expect(published).toHaveLength(0);

    const confirmed = await call(
      'POST',
      `/api/projects/${PROJECT_ID}/oneprd/deliveries/${id}/publish`,
      { destination: 'https://cdn.example.com/review.html', confirm: true },
    );
    expect(confirmed.status).toBe(200);
    expect(((await confirmed.json()) as { url: string }).url).toBe(
      'https://cdn.example.com/review.html',
    );
    expect(published).toHaveLength(1);
    expect(published[0]!.html).toContain('a-v1-marker');
  });

  it('serves the offline review page for one saved version without freezing', async () => {
    const query = new URLSearchParams({ path: 'a.html', versionId: aV1 });
    const review = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/review.html?${query}`);
    expect(review.status).toBe(200);
    expect(review.headers.get('content-security-policy')).toContain('sandbox allow-scripts');
    const html = await review.text();
    expect(html).toContain('a-v1-marker');
    expect(html).toContain('规则A');
    expect(html).toContain('data-aiprd');

    const missing = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/review.html?path=a.html`);
    expect(missing.status).toBe(400);

    const gone = await call(
      'GET',
      `/api/projects/${PROJECT_ID}/oneprd/review.html?path=a.html&versionId=version-missing`,
    );
    expect(gone.status).toBe(404);
  });

  it('reports a failed publish without echoing the signed destination', async () => {
    const created = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/deliveries`, {
      name: '失败用',
      pages: [{ path: 'a.html', versionId: aV1 }],
    });
    const { id } = (await created.json()) as { id: string };
    const destination = 'https://cdn.example.com/review.html?X-Signature=SUPER-SECRET';
    publishFailure = new Error(`PUT ${destination} failed: 403`);
    const response = await call(
      'POST',
      `/api/projects/${PROJECT_ID}/oneprd/deliveries/${id}/publish`,
      { destination, confirm: true },
    );
    publishFailure = null;
    expect(response.status).toBe(502);
    const body = (await response.json()) as { error: string; message: string };
    expect(body.error).toBe('PUBLISH_FAILED');
    expect(body.message).not.toContain('SUPER-SECRET');
    expect(body.message).not.toContain('cdn.example.com');
  });

  it('enforces project permissions for reading and freezing', async () => {
    allow.read = false;
    const readDenied = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/deliveries`);
    expect(readDenied.status).toBe(403);
    allow.read = true;

    allow.write = false;
    const writeDenied = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/deliveries`, {
      pages: [{ path: 'a.html', versionId: aV1 }],
    });
    expect(writeDenied.status).toBe(403);
    allow.write = true;

    const unknown = await call('GET', '/api/projects/other-project/oneprd/deliveries');
    expect(unknown.status).toBe(404);
  });

  it('returns the frozen scope as a summary with version numbers, even for old records', async () => {
    const created = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/deliveries`, {
      name: '摘要用',
      issues: ['审批'],
      pages: [
        { path: 'a.html', versionId: aV1 },
        { path: 'b.html', versionId: bV2 },
      ],
    });
    const delivery = (await created.json()) as {
      id: string;
      pages: { path: string; version?: number }[];
    };
    expect(delivery.pages.map((page) => page.version)).toEqual([1, 2]);

    // The number is persisted at freeze time, so it survives a later rename.
    const store = path.join(projectsRoot, PROJECT_ID, '.oneprd', 'deliveries.json');
    const raw = JSON.parse(await readFile(store, 'utf8')) as {
      deliveries: { id: string; pages: { version?: number }[] }[];
    };
    const frozen = raw.deliveries.find((row) => row.id === delivery.id)!;
    expect(frozen.pages.map((page) => page.version)).toEqual([1, 2]);

    const detail = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/deliveries/${delivery.id}`);
    expect(detail.status).toBe(200);
    const body = (await detail.json()) as {
      pageCount?: number;
      issues: string[];
      pages: { path: string; version?: number; bundle?: { html?: string } }[];
    };
    // The detail keeps its old contract: the frozen bundles are still there.
    expect(body.issues).toEqual(['审批']);
    expect(body.pages).toHaveLength(2);
    expect(body.pages.every((page) => typeof page.bundle?.html === 'string')).toBe(true);
    expect(body.pages.map((page) => page.version)).toEqual([1, 2]);

    // A delivery frozen before the version number was stored only knows its id.
    const legacy = JSON.parse(await readFile(store, 'utf8')) as typeof raw;
    for (const row of legacy.deliveries) {
      for (const page of row.pages) delete page.version;
    }
    await writeFile(store, JSON.stringify(legacy));

    const list = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/deliveries`);
    const listed = (await list.json()) as {
      deliveries: {
        id: string;
        issues?: string[];
        pages: { path: string; version?: number; bundle?: unknown }[];
      }[];
    };
    const old = listed.deliveries.find((row) => row.id === delivery.id)!;
    // The list is a summary that still carries the issues and the versions.
    expect(old.issues).toEqual(['审批']);
    expect(old.pages.every((page) => page.bundle === undefined)).toBe(true);
    expect(old.pages.map((page) => page.version)).toEqual([1, 2]);
  });

  it('reports a corrupted delivery store instead of returning an empty list', async () => {
    const store = path.join(projectsRoot, PROJECT_ID, '.oneprd', 'deliveries.json');
    const backup = await readFile(store, 'utf8');
    writeFileSync(store, '{not json');
    const response = await call('GET', `/api/projects/${PROJECT_ID}/oneprd/deliveries`);
    expect(response.status).toBe(500);
    expect(((await response.json()) as { error: string }).error).toBe('DELIVERY_STORE_CORRUPT');
    await writeFile(store, backup);
  });

  it('shares the latest saved version through AxureShare and keeps the directory when none is sent', async () => {
    const received: { auth: string; body: string }[] = [];
    const stub = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        const body = Buffer.concat(chunks).toString('utf8');
        received.push({ auth: String(req.headers.authorization ?? ''), body });
        res.setHeader('content-type', 'application/json');
        if (req.url === '/api/oneprd/share') {
          res.end(JSON.stringify({ short_id: 'stub1', url: 'http://axure.local/v/stub1/', access_code: '1234', created: true }));
        } else if (req.url === '/api/oneprd/shares') {
          res.end(JSON.stringify({ shares: [{ short_id: 'stub1', name: 'B 页' }] }));
        } else {
          res.statusCode = 404;
          res.end('{}');
        }
      });
    });
    await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', () => resolve()));
    const stubBase = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
    try {
      // 未登录：两个入口都要先去登录，而不是把请求发给一个不存在的服务。
      const anonymous = await call('GET', '/api/oneprd/shares');
      expect(anonymous.status).toBe(401);
      expect(((await anonymous.json()) as { error: string }).error).toBe('AXURE_LOGIN_REQUIRED');
      expect((await call('POST', `/api/projects/${PROJECT_ID}/oneprd/share`, { path: 'b.html' })).status).toBe(401);

      await writeAxureShareConfig(path.join(projectsRoot, '.data'), { baseUrl: stubBase, token: 'test-token', username: 'tester' });

      // 不传 project_id：已存在的分享保持原目录，所以表单里不能出现这个字段。
      const shared = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/share`, { path: 'b.html' });
      expect(shared.status).toBe(200);
      expect(((await shared.json()) as { short_id: string }).short_id).toBe('stub1');
      expect(received[0]!.auth).toBe('Bearer test-token');
      expect(received[0]!.body).toContain('name="source_key"');
      expect(received[0]!.body).toMatch(new RegExp(`name="source_key"\\r\\n\\r\\n${PROJECT_ID}\\r\\n`));
      expect(received[0]!.body).not.toContain('name="project_id"');
      // 上传的是最新保存版本（b-v2）连同需求，不是磁盘上被改写过的当前文件。
      // 整个项目一起分享：每个 HTML 页面取最新保存版本连同需求（a.html 的 v1），
      // 不是磁盘上被改写过的当前文件。
      expect(received[0]!.body).toMatch(/"path":"a\.html","title":"[^"]*"(,"version":\d+)?,"html":"[^"]*a-v1-marker/);
      expect(received[0]!.body).toContain('规则A');
      const moved = await call('POST', `/api/projects/${PROJECT_ID}/oneprd/share`, { path: 'b.html', project_id: 7 });
      expect(moved.status).toBe(200);
      expect(received[1]!.body).toMatch(/name="project_id"\r\n\r\n7/);

      const listed = await call('GET', '/api/oneprd/shares');
      expect(((await listed.json()) as { shares: { short_id: string }[] }).shares.map((row) => row.short_id)).toEqual(['stub1']);
    } finally {
      stub.closeAllConnections();
      await new Promise<void>((resolve) => stub.close(() => resolve()));
      rmSync(path.join(projectsRoot, '.data'), { recursive: true, force: true });
    }
  });

  it('shares imported-folder saved versions and page docs with the viewer payload', async () => {
    const received: string[] = [];
    const stub = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        received.push(Buffer.concat(chunks).toString('utf8'));
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ short_id: 'stub2', url: 'http://axure.local/v/stub2/', access_code: '5678', created: true }));
      });
    });
    await new Promise<void>((resolve) => stub.listen(0, '127.0.0.1', () => resolve()));
    activeViewerDir = viewerDir;
    try {
      const stubBase = `http://127.0.0.1:${(stub.address() as AddressInfo).port}`;
      await writeAxureShareConfig(path.join(projectsRoot, '.data'), { baseUrl: stubBase, token: 'test-token', username: 'tester' });
      const shared = await call('POST', `/api/projects/${IMPORTED_ID}/oneprd/share`, { path: 'c.html' });
      expect(shared.status).toBe(200);
      const body = received[0] ?? '';
      // 查看器模式：真实 React 查看器数据块 + 文档。
      expect(body).toContain('oneprd-share-data');
      expect(body).toContain('window.__viewerMarker=1;');
      // 导入文件夹项目的最新保存版本连同需求进入分享，而不是磁盘上的工作文件。
      expect(body).toContain('c-v1-marker');
      expect(body).not.toContain('c-working-marker');
      expect(body).toContain('规则C');
      // 页面功能说明文档与基础信息文档都随分享带走。
      expect(body).toContain('doc2-marker');
      expect(body).toContain('project-doc-marker');
      // 普通 Markdown 文档也随分享进入文档目录和嵌入内容。
      expect(body).toContain('import-markdown-marker');
      expect(body).toContain('"markdownFiles"');
    } finally {
      activeViewerDir = undefined;
      stub.closeAllConnections();
      await new Promise<void>((resolve) => stub.close(() => resolve()));
      rmSync(path.join(projectsRoot, '.data'), { recursive: true, force: true });
    }
  });
});
