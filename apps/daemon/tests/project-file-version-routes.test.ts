import type http from 'node:http';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { getProjectFileVersionRootStats } from '../src/project-file-versions.js';
import { projectFileWriteTestHooks } from '../src/projects.js';
import { snapshotAiHtmlVersionsForRun } from '../src/run-html-version-snapshots.js';
import { startServer } from '../src/server.js';

describe('project file version routes', () => {
  let server: http.Server;
  let baseUrl: string;
  const projectsToClean: string[] = [];

  beforeAll(async () => {
    const started = (await startServer({ port: 0, returnServer: true })) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
  });

  afterAll(async () => {
    for (const id of projectsToClean.splice(0)) {
      await fetch(`${baseUrl}/api/projects/${id}`, { method: 'DELETE' }).catch(() => {});
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  async function createProject(): Promise<string> {
    const id = `file-versions-${randomUUID()}`;
    const response = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, name: 'File version route project' }),
    });
    expect(response.status).toBe(200);
    projectsToClean.push(id);
    return id;
  }

  async function writeProjectFile(projectId: string, name: string, content: string): Promise<void> {
    const response = await fetch(`${baseUrl}/api/projects/${projectId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, content }),
    });
    expect(response.status).toBe(200);
  }

  function projectsRoot(): string {
    const dataDir = process.env.OD_DATA_DIR;
    if (!dataDir) throw new Error('OD_DATA_DIR is required for daemon route tests');
    return path.join(dataDir, 'projects');
  }

  async function blockVersionRoot(projectId: string): Promise<void> {
    const projectDir = path.join(projectsRoot(), projectId);
    await fs.mkdir(projectDir, { recursive: true });
    await fs.writeFile(path.join(projectDir, '.file-versions'), 'blocked');
  }

  it('lists and restores HTML history after the working file is deleted', async () => {
    const projectId = await createProject();
    await writeProjectFile(projectId, 'brand.html', '<html><body>recover me</body></html>');

    const createResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Known good checkpoint', source: 'manual' }),
    });
    expect(createResponse.status).toBe(200);
    const created = (await createResponse.json()) as { version: { id: string; size: number } };

    const deleteResponse = await fetch(`${baseUrl}/api/projects/${projectId}/raw/brand.html`, {
      method: 'DELETE',
    });
    expect(deleteResponse.status).toBe(200);

    const listResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`);
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as {
      file: { name: string; size: number; kind: string; mime: string };
      versions: Array<{ id: string; current: boolean; label: string }>;
    };
    expect(listed.file).toMatchObject({
      name: 'brand.html',
      size: created.version.size,
      kind: 'html',
      mime: 'text/html; charset=utf-8',
    });
    expect(listed.versions.length).toBeGreaterThanOrEqual(1);
    const listedCheckpoint = listed.versions.find((version) => version.id === created.version.id);
    expect(listedCheckpoint).toMatchObject({
      id: created.version.id,
      current: true,
      label: 'Known good checkpoint',
    });

    const restoreResponse = await fetch(
      `${baseUrl}/api/projects/${projectId}/files/brand.html/versions/${created.version.id}/restore`,
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
    );
    expect(restoreResponse.status).toBe(200);

    const rawResponse = await fetch(`${baseUrl}/api/projects/${projectId}/raw/brand.html`);
    expect(rawResponse.status).toBe(200);
    expect(await rawResponse.text()).toBe('<html><body>recover me</body></html>');
  });

  it('does not mix deleted HTML history into a recreated file at the same path', async () => {
    const projectId = await createProject();
    await writeProjectFile(projectId, 'brand.html', '<html><body>old file</body></html>');

    const oldResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Deleted file checkpoint', source: 'manual' }),
    });
    expect(oldResponse.status).toBe(200);

    const deleteResponse = await fetch(`${baseUrl}/api/projects/${projectId}/raw/brand.html`, {
      method: 'DELETE',
    });
    expect(deleteResponse.status).toBe(200);

    await writeProjectFile(projectId, 'brand.html', '<html><body>new file</body></html>');
    const newResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Recreated file checkpoint', source: 'manual' }),
    });
    expect(newResponse.status).toBe(200);

    const listResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`);
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as {
      versions: Array<{ label: string; current: boolean }>;
    };
    expect(listed.versions.some((version) => version.label === 'Deleted file checkpoint')).toBe(false);
    expect(listed.versions.some((version) => version.label === 'Recreated file checkpoint')).toBe(true);
    expect(listed.versions.filter((version) => version.current)).toHaveLength(1);
  });

  it('creates an initial version when listing an existing HTML file with no history', async () => {
    const projectId = await createProject();
    await fs.mkdir(path.join(projectsRoot(), projectId), { recursive: true });
    await fs.writeFile(
      path.join(projectsRoot(), projectId, 'legacy.html'),
      '<html><body>initial legacy file</body></html>',
    );

    const initialListResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/legacy.html/versions`);
    expect(initialListResponse.status).toBe(200);
    const initialList = (await initialListResponse.json()) as {
      versions: Array<{ id: string; version: number; source: string; current: boolean }>;
    };
    expect(initialList.versions).toHaveLength(1);
    expect(initialList.versions[0]).toMatchObject({
      version: 1,
      source: 'manual',
      current: true,
    });

    await writeProjectFile(projectId, 'legacy.html', '<html><body>edited legacy file</body></html>');
    const editedListResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/legacy.html/versions`);
    expect(editedListResponse.status).toBe(200);
    const editedList = (await editedListResponse.json()) as {
      versions: Array<{ id: string; version: number; current: boolean }>;
    };
    expect(editedList.versions).toHaveLength(2);
    expect(editedList.versions.filter((version) => version.current)).toHaveLength(1);
  });

  it('preserves AI-generated HTML history after a manual edit', async () => {
    const projectId = await createProject();
    const projectRoot = path.join(projectsRoot(), projectId);
    const htmlPath = path.join(projectRoot, 'proposal.html');
    await fs.mkdir(projectRoot, { recursive: true });

    await fs.writeFile(htmlPath, '<html><body>generated proposal</body></html>');
    await snapshotAiHtmlVersionsForRun({
      projectsRoot: projectsRoot(),
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Generate a proposal',
      promptSource: 'message',
    });
    await fs.writeFile(htmlPath, '<html><body>polished proposal</body></html>');
    await snapshotAiHtmlVersionsForRun({
      projectsRoot: projectsRoot(),
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Polish the proposal',
      promptSource: 'message',
    });

    const manualEditResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'proposal.html',
        content: '<html><body>manually edited proposal</body></html>',
        versionSource: 'manual',
        versionLabel: 'Manual copy edit',
      }),
    });
    expect(manualEditResponse.status).toBe(200);

    const listResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/proposal.html/versions`);
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as {
      versions: Array<{ version: number; source: string; current: boolean }>;
    };
    expect(listed.versions.map((version) => version.source)).toEqual(['ai', 'ai', 'manual']);
    expect(listed.versions.map((version) => version.version)).toEqual([1, 2, 3]);
    expect(listed.versions.filter((version) => version.current)).toHaveLength(1);
  });

  it('inherits Artifact origin only from an explicit parent whose pre-edit bytes still match', async () => {
    const projectId = await createProject();
    const projectRoot = path.join(projectsRoot(), projectId);
    const htmlPath = path.join(projectRoot, 'origin.html');
    const generated = '<html><body>generated</body></html>';
    await fs.mkdir(projectRoot, { recursive: true });
    await fs.writeFile(htmlPath, generated);
    await snapshotAiHtmlVersionsForRun({
      projectsRoot: projectsRoot(),
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Generate origin test',
      promptSource: 'message',
      origin: {
        entrySurface: 'external_mcp',
        externalPluginId: 'open-design',
        pluginWorkflowId: 'workflow-origin',
        runId: 'run-origin',
      },
    });

    const beforeResponse = await fetch(
      `${baseUrl}/api/projects/${projectId}/files/origin.html/versions`,
    );
    expect(beforeResponse.status).toBe(200);
    const before = (await beforeResponse.json()) as {
      versions: Array<{ id: string; current: boolean }>;
    };
    const parent = before.versions.find((version) => version.current);
    expect(parent).toBeDefined();

    const editResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'origin.html',
        content: '<html><body>manually edited</body></html>',
        versionSource: 'manual',
        parentVersionId: parent!.id,
      }),
    });
    expect(editResponse.status).toBe(200);
    await expect(editResponse.json()).resolves.toMatchObject({
      version: {
        parentVersionId: parent!.id,
        origin: {
          entrySurface: 'external_mcp',
          externalPluginId: 'open-design',
          pluginWorkflowId: 'workflow-origin',
          runId: 'run-origin',
        },
      },
    });
  });

  it('drops inherited Artifact origin when explicit parent no longer matches pre-edit bytes', async () => {
    const projectId = await createProject();
    const projectRoot = path.join(projectsRoot(), projectId);
    const htmlPath = path.join(projectRoot, 'drifted.html');
    await fs.mkdir(projectRoot, { recursive: true });
    await fs.writeFile(htmlPath, '<html><body>generated</body></html>');
    await snapshotAiHtmlVersionsForRun({
      projectsRoot: projectsRoot(),
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Generate drift test',
      promptSource: 'message',
      origin: {
        entrySurface: 'external_mcp',
        externalPluginId: 'open-design',
        pluginWorkflowId: 'workflow-drift',
        runId: 'run-drift',
      },
    });
    const beforeResponse = await fetch(
      `${baseUrl}/api/projects/${projectId}/files/drifted.html/versions`,
    );
    const before = (await beforeResponse.json()) as {
      versions: Array<{ id: string; current: boolean }>;
    };
    const parent = before.versions.find((version) => version.current);
    expect(parent).toBeDefined();

    await fs.writeFile(htmlPath, '<html><body>changed outside the editor</body></html>');
    const editResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'drifted.html',
        content: '<html><body>manual replacement</body></html>',
        versionSource: 'manual',
        parentVersionId: parent!.id,
      }),
    });
    expect(editResponse.status).toBe(200);
    const edited = (await editResponse.json()) as {
      version: { parentVersionId?: string; origin?: unknown };
    };
    expect(edited.version.parentVersionId).toBeUndefined();
    expect(edited.version.origin).toBeUndefined();
  });

  it('captures initial HTML versions for batch project uploads', async () => {
    const projectId = await createProject();
    const form = new FormData();
    form.append('files', new Blob(['<html><body>batch uploaded</body></html>'], { type: 'text/html' }), 'batch.html');

    const uploadResponse = await fetch(`${baseUrl}/api/projects/${projectId}/upload`, {
      method: 'POST',
      body: form,
    });
    expect(uploadResponse.status).toBe(200);
    await expect(uploadResponse.json()).resolves.toMatchObject({
      files: [expect.objectContaining({ name: 'batch.html', path: 'batch.html' })],
    });

    const listResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/batch.html/versions`);
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as {
      versions: Array<{ version: number; source: string; current: boolean }>;
    };
    expect(listed.versions).toHaveLength(1);
    expect(listed.versions[0]).toMatchObject({
      version: 1,
      source: 'manual',
      current: true,
    });
  });

  it('returns a typed warning when JSON HTML write succeeds but version capture fails', async () => {
    const projectId = await createProject();
    await blockVersionRoot(projectId);

    const response = await fetch(`${baseUrl}/api/projects/${projectId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'brand.html', content: '<html><body>saved</body></html>' }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      file: { name: string };
      versionWarning?: { code: string; message: string };
    };
    expect(body.file.name).toBe('brand.html');
    expect(body.versionWarning).toMatchObject({
      code: 'PROJECT_FILE_VERSION_CAPTURE_FAILED',
    });

    const rawResponse = await fetch(`${baseUrl}/api/projects/${projectId}/raw/brand.html`);
    expect(rawResponse.status).toBe(200);
    expect(await rawResponse.text()).toBe('<html><body>saved</body></html>');
  });

  it('returns a typed warning when multipart HTML upload succeeds but version capture fails', async () => {
    const projectId = await createProject();
    await blockVersionRoot(projectId);
    const form = new FormData();
    form.append('file', new Blob(['<html><body>uploaded</body></html>'], { type: 'text/html' }), 'upload.html');

    const response = await fetch(`${baseUrl}/api/projects/${projectId}/files`, {
      method: 'POST',
      body: form,
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      file: { name: string };
      versionWarning?: { code: string; message: string };
    };
    expect(body.file.name).toBe('upload.html');
    expect(body.versionWarning).toMatchObject({
      code: 'PROJECT_FILE_VERSION_CAPTURE_FAILED',
    });

    const rawResponse = await fetch(`${baseUrl}/api/projects/${projectId}/raw/upload.html`);
    expect(rawResponse.status).toBe(200);
    expect(await rawResponse.text()).toBe('<html><body>uploaded</body></html>');
  });

  it('returns a typed warning when restore writes the file but cannot append the restore version', async () => {
    const projectId = await createProject();
    await writeProjectFile(projectId, 'brand.html', '<html><body>old</body></html>');
    const createResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ label: 'Old checkpoint', source: 'manual' }),
    });
    expect(createResponse.status).toBe(200);
    const created = (await createResponse.json()) as { version: { id: string } };
    await writeProjectFile(projectId, 'brand.html', '<html><body>new</body></html>');

    const stats = await getProjectFileVersionRootStats(projectsRoot(), projectId, 'brand.html');
    await fs.chmod(stats.root, 0o555);
    try {
      const restoreResponse = await fetch(
        `${baseUrl}/api/projects/${projectId}/files/brand.html/versions/${created.version.id}/restore`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({}) },
      );
      expect(restoreResponse.status).toBe(200);
      const restored = (await restoreResponse.json()) as {
        file: { name: string };
        version: null;
        versionWarning?: { code: string; message: string };
      };
      expect(restored.file.name).toBe('brand.html');
      expect(restored.version).toBeNull();
      expect(restored.versionWarning).toMatchObject({
        code: 'PROJECT_FILE_VERSION_CAPTURE_FAILED',
      });

      const rawResponse = await fetch(`${baseUrl}/api/projects/${projectId}/raw/brand.html`);
      expect(rawResponse.status).toBe(200);
      expect(await rawResponse.text()).toBe('<html><body>old</body></html>');
    } finally {
      await fs.chmod(stats.root, 0o755).catch(() => {});
    }
  });

  it('rejects invalid version source values before mutating HTML files', async () => {
    const projectId = await createProject();
    await writeProjectFile(projectId, 'brand.html', '<html><body>valid</body></html>');

    const explicitResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ source: 'typo' }),
    });
    expect(explicitResponse.status).toBe(400);
    await expect(explicitResponse.json()).resolves.toMatchObject({
      error: { code: 'BAD_REQUEST', message: expect.stringContaining('invalid source') },
    });

    const jsonSaveResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        name: 'bad-save.html',
        content: '<html><body>should not persist</body></html>',
        versionSource: 'typo',
      }),
    });
    expect(jsonSaveResponse.status).toBe(400);
    await expect(jsonSaveResponse.json()).resolves.toMatchObject({
      error: { code: 'BAD_REQUEST', message: expect.stringContaining('invalid versionSource') },
    });
    const rejectedJsonRaw = await fetch(`${baseUrl}/api/projects/${projectId}/raw/bad-save.html`);
    expect(rejectedJsonRaw.status).toBe(404);

    const form = new FormData();
    form.append('source', 'typo');
    form.append('file', new Blob(['<html><body>should not upload</body></html>'], { type: 'text/html' }), 'bad-upload.html');
    const multipartResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files`, {
      method: 'POST',
      body: form,
    });
    expect(multipartResponse.status).toBe(400);
    await expect(multipartResponse.json()).resolves.toMatchObject({
      error: { code: 'BAD_REQUEST', message: expect.stringContaining('invalid source') },
    });
    const rejectedMultipartRaw = await fetch(`${baseUrl}/api/projects/${projectId}/raw/bad-upload.html`);
    expect(rejectedMultipartRaw.status).toBe(404);
  });

  it('rejects folder operations against internal version storage paths', async () => {
    const projectId = await createProject();

    const createResponse = await fetch(`${baseUrl}/api/projects/${projectId}/folders`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '.file-versions' }),
    });
    expect(createResponse.status).toBe(400);

    const deleteResponse = await fetch(`${baseUrl}/api/projects/${projectId}/folders`, {
      method: 'DELETE',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ path: '.file-versions' }),
    });
    expect(deleteResponse.status).toBe(400);
  });

  it('captures concurrent JSON HTML writes as distinct recoverable checkpoints', async () => {
    const projectId = await createProject();
    let resolveSecondCommit!: () => void;
    const secondCommitted = new Promise<void>((resolve) => {
      resolveSecondCommit = resolve;
    });
    projectFileWriteTestHooks.afterCommit = async ({ safeName, body }) => {
      if (safeName !== 'race.html') return;
      const text = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
      if (text.includes('second')) {
        resolveSecondCommit();
        return;
      }
      if (text.includes('first')) {
        await Promise.race([
          secondCommitted,
          new Promise<void>((resolve) => setTimeout(resolve, 150)),
        ]);
      }
    };
    try {
      const writeHtml = (label: string, content: string) =>
        fetch(`${baseUrl}/api/projects/${projectId}/files`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            name: 'race.html',
            content,
            versionLabel: label,
            versionSource: 'manual',
          }),
        });

      const firstWrite = writeHtml('First write', '<html><body>first</body></html>');
      await new Promise((resolve) => setTimeout(resolve, 10));
      const secondWrite = writeHtml('Second write', '<html><body>second</body></html>');
      const [firstResponse, secondResponse] = await Promise.all([firstWrite, secondWrite]);
      expect(firstResponse.status).toBe(200);
      expect(secondResponse.status).toBe(200);
    } finally {
      projectFileWriteTestHooks.afterCommit = null;
    }

    const listResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/race.html/versions`);
    expect(listResponse.status).toBe(200);
    const listed = (await listResponse.json()) as {
      versions: Array<{ id: string; label: string; current: boolean }>;
    };
    expect(listed.versions).toHaveLength(2);
    expect(new Set(listed.versions.map((version) => version.label))).toEqual(
      new Set(['First write', 'Second write']),
    );

    const contentByLabel = new Map<string, string>();
    for (const version of listed.versions) {
      const response = await fetch(`${baseUrl}/api/projects/${projectId}/files/race.html/versions/${version.id}`);
      expect(response.status).toBe(200);
      const body = (await response.json()) as { content: string };
      contentByLabel.set(version.label, body.content);
    }
    expect(contentByLabel.get('First write')).toBe('<html><body>first</body></html>');
    expect(contentByLabel.get('Second write')).toBe('<html><body>second</body></html>');

    const current = listed.versions.find((version) => version.current);
    expect(current).toBeDefined();
    const currentVersionResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/race.html/versions/${current!.id}`);
    expect(currentVersionResponse.status).toBe(200);
    const currentVersion = (await currentVersionResponse.json()) as { content: string };
    const rawResponse = await fetch(`${baseUrl}/api/projects/${projectId}/raw/race.html`);
    expect(rawResponse.status).toBe(200);
    expect(await rawResponse.text()).toBe(currentVersion.content);
  });

  describe('oneprd routes', () => {
    const rule = {
      id: 'R-1',
      number: 1,
      title: '手机号必填',
      detail: '提交前校验手机号为空',
      acceptance: '手机号为空时阻止提交',
      status: 'draft',
      anchor: 'login-phone',
    };
    const prd = {
      title: '登录页需求',
      background: '旧页面没有校验',
      goal: '补齐必填校验',
      rules: [rule],
      nodes: [],
      edges: [],
      pending: false,
      runId: 'run-route-1',
    };
    const { runId: _routeRunId, ...prdPlain } = prd;

    async function listPrdBase(projectId: string): Promise<{ versionId: string | null; digest: string }> {
      const response = await fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`);
      expect(response.status).toBe(200);
      const listed = (await response.json()) as { prdBase: { versionId: string | null; digest: string } };
      return listed.prdBase;
    }

    async function postPrd(
      projectId: string,
      body: Record<string, unknown>,
    ): Promise<Response> {
      return fetch(`${baseUrl}/api/projects/${projectId}/files/brand.html/versions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    }

    it('round-trips oneprd through list prdBase, create, detail and restore', async () => {
      const projectId = await createProject();
      await writeProjectFile(projectId, 'brand.html', '<html><body>v1</body></html>');

      const base = await listPrdBase(projectId);
      expect(base.versionId).toBeTruthy();

      const createResponse = await postPrd(projectId, { source: 'manual', oneprd: prd, prdBase: base });
      expect(createResponse.status).toBe(200);
      const created = (await createResponse.json()) as {
        version: { id: string; contentDigest: string };
        oneprd: typeof prd;
      };
      // 人工写入的需求不带 AI runId。
      expect(created.oneprd).toEqual(prdPlain);

      const detailResponse = await fetch(
        `${baseUrl}/api/projects/${projectId}/files/brand.html/versions/${created.version.id}`,
      );
      expect(detailResponse.status).toBe(200);
      const detail = (await detailResponse.json()) as { oneprd: typeof prd };
      expect(detail.oneprd).toEqual(prdPlain);

      const relisted = await listPrdBase(projectId);
      expect(relisted.versionId).toBe(created.version.id);

      const plainWrite = await postPrd(projectId, { source: 'manual' });
      expect(plainWrite.status).toBe(200);

      const restoreResponse = await fetch(
        `${baseUrl}/api/projects/${projectId}/files/brand.html/versions/${created.version.id}/restore`,
        { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' },
      );
      expect(restoreResponse.status).toBe(200);
      const restored = (await restoreResponse.json()) as { oneprd: typeof prd };
      expect(restored.oneprd).toEqual(prdPlain);
    });

    it('rejects an oneprd without prdBase and writes nothing', async () => {
      const projectId = await createProject();
      await writeProjectFile(projectId, 'brand.html', '<html><body>v1</body></html>');
      await listPrdBase(projectId);

      const response = await postPrd(projectId, { source: 'manual', oneprd: prd });
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: { code: 'BAD_REQUEST' } });

      const versions = (await (await fetch(
        `${baseUrl}/api/projects/${projectId}/files/brand.html/versions`,
      )).json()) as { versions: unknown[] };
      expect(versions.versions.length).toBe(1);
    });

    it('rejects a prdBase that no longer matches the working file even for source ai', async () => {
      const projectId = await createProject();
      await writeProjectFile(projectId, 'brand.html', '<html><body>v1</body></html>');
      const base = await listPrdBase(projectId);

      // 直接落盘模拟外部编辑器：不产生版本，基线版本与摘要都还停留在旧 HTML。
      await fs.writeFile(path.join(projectsRoot(), projectId, 'brand.html'), '<html><body>edited</body></html>');
      const response = await postPrd(projectId, { source: 'ai', oneprd: prd, prdBase: base });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: { code: 'VERSION_CONFLICT' } });
    });

    it('lets only one of two concurrent posts on the same baseline win', async () => {
      const projectId = await createProject();
      await writeProjectFile(projectId, 'brand.html', '<html><body>v1</body></html>');
      const base = await listPrdBase(projectId);

      const [first, second] = await Promise.all([
        postPrd(projectId, { source: 'manual', oneprd: prd, prdBase: base }),
        postPrd(projectId, { source: 'manual', oneprd: { ...prdPlain, goal: '并发改写' }, prdBase: base }),
      ]);
      const statuses = [first.status, second.status].sort();
      expect(statuses).toEqual([200, 409]);

      const versions = (await (await fetch(
        `${baseUrl}/api/projects/${projectId}/files/brand.html/versions`,
      )).json()) as { versions: unknown[] };
      expect(versions.versions.length).toBe(2);
    });

    it('drops oneprd when a deleted file is recreated through the routes', async () => {
      const projectId = await createProject();
      await writeProjectFile(projectId, 'brand.html', '<html><body>v1</body></html>');
      const base = await listPrdBase(projectId);
      const created = await postPrd(projectId, { source: 'manual', oneprd: prdPlain, prdBase: base });
      expect(created.status).toBe(200);

      const deleted = await fetch(`${baseUrl}/api/projects/${projectId}/raw/brand.html`, { method: 'DELETE' });
      expect(deleted.status).toBe(200);
      await writeProjectFile(projectId, 'brand.html', '<html><body>recreated</body></html>');

      const recreated = await postPrd(projectId, { source: 'manual' });
      expect(recreated.status).toBe(200);
      const body = (await recreated.json()) as { version: { id: string }; oneprd?: unknown };
      expect(body.oneprd).toBeUndefined();

      const detail = await fetch(
        `${baseUrl}/api/projects/${projectId}/files/brand.html/versions/${body.version.id}`,
      );
      expect(((await detail.json()) as { oneprd?: unknown }).oneprd).toBeUndefined();
    });

    it('rejects a stale prdBase with 409 instead of writing', async () => {
      const projectId = await createProject();
      await writeProjectFile(projectId, 'brand.html', '<html><body>v1</body></html>');
      const staleBase = await listPrdBase(projectId);
      const first = await postPrd(projectId, { source: 'manual', oneprd: prd, prdBase: staleBase });
      expect(first.status).toBe(200);
      const second = await postPrd(projectId, { source: 'manual', oneprd: prd, prdBase: staleBase });
      expect(second.status).toBe(409);
      expect(await second.json()).toMatchObject({ error: { code: 'VERSION_CONFLICT' } });
    });
  });

  describe('copy version route', () => {
    const prd = {
      title: '登录页需求',
      background: '旧页面没有校验',
      goal: '补齐必填校验',
      rules: [{
        id: 'R-1',
        number: 1,
        title: '手机号必填',
        detail: '提交前校验手机号为空',
        acceptance: '手机号为空时阻止提交',
        status: 'draft',
        anchor: 'login-phone',
      }],
      nodes: [],
      edges: [],
      pending: false,
      runId: 'run-copy-1',
    };
    const { runId: _copyRunId, ...prdPlain } = prd;
    const html = '<html><body>copy me</body></html>';

    async function seedVersion(projectId: string, fileName: string): Promise<{ id: string; contentDigest: string }> {
      await writeProjectFile(projectId, fileName, html);
      const listResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/${fileName}/versions`);
      expect(listResponse.status).toBe(200);
      const listed = (await listResponse.json()) as { prdBase: { versionId: string | null; digest: string } };
      const createResponse = await fetch(`${baseUrl}/api/projects/${projectId}/files/${fileName}/versions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ source: 'manual', oneprd: prd, prdBase: listed.prdBase }),
      });
      expect(createResponse.status).toBe(200);
      const created = (await createResponse.json()) as { version: { id: string; contentDigest: string } };
      return created.version;
    }

    async function copyVersion(projectId: string, from: string, versionId: string, name: unknown): Promise<Response> {
      return fetch(`${baseUrl}/api/projects/${projectId}/files/${from}/versions/${versionId}/copy`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
    }

    it('copies a saved version and its oneprd into a sibling file and leaves the source alone', async () => {
      const projectId = await createProject();
      const sourceVersion = await seedVersion(projectId, 'pages/brand.html');

      const response = await copyVersion(projectId, 'pages/brand.html', sourceVersion.id, 'pages/brand-copy.html');
      expect(response.status).toBe(200);
      const copied = (await response.json()) as {
        file: { name: string; size: number };
        version: { id: string; fileName: string; contentDigest: string };
      };
      expect(copied.file.name).toBe('pages/brand-copy.html');
      expect(copied.file.size).toBe(html.length);
      expect(copied.version.fileName).toBe('pages/brand-copy.html');
      expect(copied.version.contentDigest).toBe(sourceVersion.contentDigest);
      expect(copied.version.id).not.toBe(sourceVersion.id);

      const sourceDetail = await fetch(
        `${baseUrl}/api/projects/${projectId}/files/pages/brand.html/versions/${sourceVersion.id}`,
      );
      expect(sourceDetail.status).toBe(200);
      expect(await sourceDetail.json()).toMatchObject({ content: html, oneprd: prdPlain });

      const copyDetail = await fetch(
        `${baseUrl}/api/projects/${projectId}/files/pages/brand-copy.html/versions/${copied.version.id}`,
      );
      expect(copyDetail.status).toBe(200);
      expect(await copyDetail.json()).toMatchObject({ content: html, oneprd: prdPlain });

      const sourceRaw = await fetch(`${baseUrl}/api/projects/${projectId}/raw/pages/brand.html`);
      expect(await sourceRaw.text()).toBe(html);
    });

    it('refuses cross-folder targets, existing files and the source name itself', async () => {
      const projectId = await createProject();
      const sourceVersion = await seedVersion(projectId, 'brand.html');
      await writeProjectFile(projectId, 'kicker.html', '<html><body>keep me</body></html>');

      const crossFolder = await copyVersion(projectId, 'brand.html', sourceVersion.id, 'nested/brand.html');
      expect(crossFolder.status).toBe(400);

      const existing = await copyVersion(projectId, 'brand.html', sourceVersion.id, 'kicker.html');
      expect(existing.status).toBe(409);
      const kept = await fetch(`${baseUrl}/api/projects/${projectId}/raw/kicker.html`);
      expect(await kept.text()).toBe('<html><body>keep me</body></html>');

      const sameName = await copyVersion(projectId, 'brand.html', sourceVersion.id, 'brand.html');
      expect(sameName.status).toBe(409);
      const source = await fetch(`${baseUrl}/api/projects/${projectId}/raw/brand.html`);
      expect(await source.text()).toBe(html);
    });

    it('returns 404 for an unknown source version', async () => {
      const projectId = await createProject();
      await writeProjectFile(projectId, 'brand.html', html);
      const response = await copyVersion(projectId, 'brand.html', 'missing-version', 'brand-copy.html');
      expect(response.status).toBe(404);
    });
  });
});
