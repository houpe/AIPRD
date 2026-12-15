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
