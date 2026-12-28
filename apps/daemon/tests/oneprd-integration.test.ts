import { randomUUID } from 'node:crypto';
import JSZip from 'jszip';
import { expect, it } from 'vitest';
import type { CreateProjectFileVersionResponse, ProjectFileVersionsResponse } from '@open-design/contracts';
import { startServer, type StartServerResult } from '../src/server.js';

it('exports a selected HTML and PRD pair only from its own project', async () => {
  const { url, server } = await startServer({ port: 0, returnServer: true }) as StartServerResult;
  const root = `${url}/api/projects`;
  const [first, second] = [randomUUID(), randomUUID()] as const;
  const name = 'index.html';
  const post = (path: string, body: object) => fetch(`${root}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    expect((await fetch(`${url}/api/studio/designs`)).status).toBe(404);
    for (const id of [first, second]) {
      expect((await post('', { id, name: 'PRD integration' })).status).toBe(200);
      expect((await post(`/${id}/files`, { name, content: `<h1>original-${id}</h1>` })).status).toBe(200);
    }
    const versions = `/${first}/files/${name}/versions`;
    const { prdBase } = await (await fetch(root + versions)).json() as ProjectFileVersionsResponse;
    expect(prdBase).toBeDefined();
    const saved = await post(versions, {
      prdBase,
      oneprd: { title: 'Request', background: 'Requests', goal: 'Review', ideal: '', testCases: '', risks: '', pending: false, rules: [], nodes: [], edges: [] },
    });
    expect(saved.status).toBe(200);
    const { version } = await saved.json() as CreateProjectFileVersionResponse;
    expect((await post(`/${first}/files`, { name, content: '<h1>newer</h1>', versionSource: 'manual' })).status).toBe(200);
    const page = { path: name, versionId: version.id };
    const download = await post(`/${first}/oneprd/export`, page);
    expect(download.status).toBe(200);
    const zip = await JSZip.loadAsync(await download.arrayBuffer());
    expect(await zip.file('prototype.html')!.async('string')).toContain(`original-${first}`);
    expect(await zip.file('PRD.md')!.async('string')).toContain('Review');
    expect((await post(`/${second}/oneprd/export`, page)).status).toBe(404);
  } finally {
    for (const id of [first, second]) await fetch(`${root}/${id}`, { method: 'DELETE' });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});


it('lists project pages with their latest saved onePRD for the standalone preview', async () => {
  const { url, server } = await startServer({ port: 0, returnServer: true }) as StartServerResult;
  const root = `${url}/api/projects`;
  const id = randomUUID();
  const post = (path: string, body: object) => fetch(`${root}${path}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  try {
    expect((await post('', { id, name: 'PRD 演示' })).status).toBe(200);
    for (const name of ['b.html', 'a.html']) {
      expect((await post(`/${id}/files`, { name, content: `<h1>${name}</h1>` })).status).toBe(200);
    }
    const sketchText = JSON.stringify({ version: 1, items: [{ kind: 'pen', points: [{ x: 1, y: 2 }], color: '#000', size: 2 }] });
    expect((await post(`/${id}/files`, { name: 'sketches/flow.sketch.json', content: sketchText })).status).toBe(200);
    expect((await post(`/${id}/files`, { name: 'document.md', content: '# 新文档\n\n正文' })).status).toBe(200);
    expect((await post(`/${id}/files`, { name: 'notes/计划.md', content: '# 计划' })).status).toBe(200);
    const versions = `/${id}/files/a.html/versions`;
    const { prdBase } = await (await fetch(root + versions)).json() as ProjectFileVersionsResponse;
    const nodes = [{ id: 'n1', label: '申请', ruleIds: [], offset: { x: 98, y: 14 } }];
    const saved = await post(versions, {
      prdBase,
      oneprd: { title: 'A 页 PRD', background: '背景', goal: '目标', ideal: '', testCases: '', risks: '', pending: false, rules: [], nodes, edges: [] },
    });
    expect(saved.status).toBe(200);
    const response = await fetch(`${url}/api/projects/${id}/oneprd/pages`);
    expect(response.status).toBe(200);
    const body = await response.json() as {
      project: { id: string; name: string };
      pages: Array<{ path: string; title: string; kind?: string; prd: { title: string } | null; sketchText?: string }>;
      markdownFiles?: Array<{ path: string; title: string }>;
    };
    expect(body.pages[0]?.prd).toMatchObject({ nodes });
    expect(body.project).toEqual({ id, name: 'PRD 演示' });
    expect(body.pages.map((page) => [page.path, page.title, page.prd?.title ?? null])).toEqual([
      ['a.html', 'A 页 PRD', 'A 页 PRD'],
      ['b.html', 'b', null],
      ['sketches/flow.sketch.json', 'flow', null],
    ]);
    expect(body.pages[2]).toMatchObject({ kind: 'sketch', sketchText });
    expect(body.markdownFiles).toEqual([
      { path: 'document.md', title: 'document' },
      { path: 'notes/计划.md', title: '计划' },
    ]);
  } finally {
    await fetch(`${root}/${id}`, { method: 'DELETE' });
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
