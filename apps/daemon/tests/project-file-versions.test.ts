import { createHash } from 'node:crypto';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  createProjectFileVersion,
  ensureCurrentProjectFileVersion,
  getProjectFilePrdBase,
  getProjectFileVersionRootStats,
  isProjectFileVersionPath,
  listProjectFileVersions,
  markProjectFileVersionStoreDeleted,
  readProjectFileVersion,
  renameProjectFileVersionStore,
  resolveProjectFileVersionContentMatch,
} from '../src/project-file-versions.js';
import { ensureProject } from '../src/projects.js';
import { closeDatabase, openDatabase } from '../src/db.js';
import { bindSnapshots } from '../src/storage/oneprd-snapshots.js';

describe('project file versions', () => {
  async function withProject(fn: (projectsRoot: string, projectId: string) => Promise<void>) {
    const projectsRoot = await mkdtemp(path.join(tmpdir(), 'od-file-versions-'));
    try {
      const projectId = 'versioned-project';
      await ensureProject(projectsRoot, projectId);
      await fn(projectsRoot, projectId);
    } finally {
      await rm(projectsRoot, { recursive: true, force: true });
    }
  }

  it('snapshots HTML content, dedupes unchanged current content, and marks the latest version current', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const first = await ensureCurrentProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>v1</body></html>',
        { prompt: 'first prompt', promptSource: 'message' },
      );
      expect(first).toMatchObject({
        version: 1,
        current: true,
        source: 'ai',
        prompt: 'first prompt',
        promptSource: 'message',
      });
      if (!first) throw new Error('expected first version');

      const duplicate = await ensureCurrentProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>v1</body></html>',
        { prompt: 'ignored prompt', promptSource: 'manual' },
      );
      expect(duplicate?.id).toBe(first.id);

      const second = await ensureCurrentProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>v2</body></html>',
        { prompt: 'second prompt', promptSource: 'message' },
      );
      expect(second).toMatchObject({
        version: 2,
        current: true,
        source: 'ai',
        prompt: 'second prompt',
      });

      const versions = await listProjectFileVersions(projectsRoot, projectId, 'brand.html');
      expect(versions).toHaveLength(2);
      expect(versions.map((version) => version.current)).toEqual([false, true]);

      const prior = await readProjectFileVersion(projectsRoot, projectId, 'brand.html', first.id);
      expect(prior.content).toBe('<html><body>v1</body></html>');
      expect(prior.version.current).toBe(false);

      const restored = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        prior.content,
        {
          prompt: prior.version.prompt,
          promptSource: 'restore',
          source: 'restore',
          restoreFromVersionId: prior.version.id,
        },
      );
      expect(restored).toMatchObject({
        version: 3,
        current: true,
        source: 'restore',
        restoreFromVersionId: prior.version.id,
      });

      const afterRestore = await listProjectFileVersions(projectsRoot, projectId, 'brand.html');
      expect(afterRestore.map((version) => version.current)).toEqual([false, false, true]);
      expect(afterRestore.at(-1)?.id).toBe(restored.id);
    });
  });

  it('records manual provenance and ignores non-HTML files', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const textVersion = await ensureCurrentProjectFileVersion(
        projectsRoot,
        projectId,
        'notes.txt',
        'plain text',
        { source: 'manual', promptSource: 'manual' },
      );
      expect(textVersion).toBeNull();

      const manual = await ensureCurrentProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>manual</body></html>',
        { source: 'manual', promptSource: 'manual', label: 'Manual text edit' },
      );

      expect(manual).toMatchObject({
        version: 1,
        current: true,
        source: 'manual',
        promptSource: 'manual',
        label: 'Manual text edit',
      });
    });
  });

  it('explicit creates append a checkpoint even when content is unchanged', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const first = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>same</body></html>',
        { source: 'manual', promptSource: 'manual', label: 'First checkpoint' },
      );
      const second = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>same</body></html>',
        { source: 'manual', promptSource: 'manual', label: 'Named checkpoint' },
      );

      expect(second.id).not.toBe(first.id);
      expect(second).toMatchObject({
        version: 2,
        current: true,
        label: 'Named checkpoint',
      });
      const versions = await listProjectFileVersions(projectsRoot, projectId, 'brand.html');
      expect(versions).toHaveLength(2);
      expect(versions.map((version) => version.current)).toEqual([false, true]);
    });
  });

  it('writes a v2 manifest with an exact UTF-8 digest, explicit current id, and bounded artifact origin', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const content = '<html><body>你好 OpenDesign</body></html>';
      const contentDigest = createHash('sha256').update(Buffer.from(content, 'utf8')).digest('hex');
      const version = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        content,
        {
          source: 'ai',
          promptSource: 'message',
          origin: {
            entrySurface: 'external_mcp',
            externalPluginId: 'open-design',
            pluginWorkflowId: '018f6f2e-2222-7222-8222-222222222222',
            runId: 'run-1',
          },
        },
      );

      expect(version).toMatchObject({
        current: true,
        contentDigest,
        origin: {
          entrySurface: 'external_mcp',
          externalPluginId: 'open-design',
          pluginWorkflowId: '018f6f2e-2222-7222-8222-222222222222',
          runId: 'run-1',
        },
      });

      const stats = await getProjectFileVersionRootStats(projectsRoot, projectId, 'brand.html');
      const manifest = JSON.parse(await readFile(path.join(stats.root, 'manifest.json'), 'utf8')) as {
        schemaVersion?: number;
        currentVersionId?: string;
        entries?: Array<{ contentDigest?: string; origin?: unknown }>;
      };
      expect(manifest).toMatchObject({
        schemaVersion: 2,
        currentVersionId: version.id,
        entries: [{
          contentDigest,
          origin: version.origin,
        }],
      });
    });
  });

  it('inherits origin only through a valid explicit current parent and through restore', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const origin = {
        entrySurface: 'external_mcp' as const,
        externalPluginId: 'open-design',
        pluginWorkflowId: 'workflow-1',
        runId: 'run-1',
      };
      const first = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>generated</body></html>',
        { source: 'ai', origin },
      );
      const manual = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>edited</body></html>',
        { source: 'manual', parentVersionId: first.id },
      );
      expect(manual).toMatchObject({
        parentVersionId: first.id,
        origin,
      });

      const staleParent = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>edited again</body></html>',
        { source: 'manual', parentVersionId: first.id },
      );
      expect(staleParent.parentVersionId).toBeUndefined();
      expect(staleParent.origin).toBeUndefined();

      const restored = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>edited</body></html>',
        {
          source: 'restore',
          restoreFromVersionId: manual.id,
        },
      );
      expect(restored).toMatchObject({
        parentVersionId: manual.id,
        restoreFromVersionId: manual.id,
        origin,
      });
    });
  });

  it('matches current and historical versions only when the exact UTF-8 digest agrees', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const firstContent = '<html><body>first</body></html>';
      const secondContent = '<html><body>second</body></html>';
      const first = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        firstContent,
        { source: 'ai' },
      );
      const second = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'brand.html',
        secondContent,
        { source: 'manual', parentVersionId: first.id },
      );

      await expect(resolveProjectFileVersionContentMatch(
        projectsRoot,
        projectId,
        'brand.html',
        secondContent,
      )).resolves.toMatchObject({
        status: 'matched',
        version: { id: second.id, current: true },
      });
      await expect(resolveProjectFileVersionContentMatch(
        projectsRoot,
        projectId,
        'brand.html',
        firstContent,
        first.id,
      )).resolves.toMatchObject({
        status: 'matched',
        version: { id: first.id, current: false },
      });
      await expect(resolveProjectFileVersionContentMatch(
        projectsRoot,
        projectId,
        'brand.html',
        '<html><body>external drift</body></html>',
      )).resolves.toMatchObject({
        status: 'digest_mismatch',
        version: { id: second.id },
      });
    });
  });

  it('reads v1 history as current-compatible but leaves digest and origin unknown', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const version = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'legacy.html',
        '<html><body>legacy</body></html>',
        {
          source: 'ai',
          origin: {
            entrySurface: 'external_mcp',
            externalPluginId: 'open-design',
            pluginWorkflowId: 'workflow-legacy',
            runId: 'run-legacy',
          },
        },
      );
      const stats = await getProjectFileVersionRootStats(projectsRoot, projectId, 'legacy.html');
      const manifestPath = path.join(stats.root, 'manifest.json');
      const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as {
        schemaVersion?: number;
        currentVersionId?: string;
        entries: Array<Record<string, unknown>>;
      };
      manifest.schemaVersion = 1;
      delete manifest.currentVersionId;
      for (const entry of manifest.entries) {
        delete entry.contentDigest;
        delete entry.parentVersionId;
        delete entry.origin;
      }
      await writeFile(manifestPath, JSON.stringify(manifest, null, 2));

      const [legacy] = await listProjectFileVersions(projectsRoot, projectId, 'legacy.html');
      expect(legacy).toMatchObject({ id: version.id, current: true });
      expect(legacy?.contentDigest).toBeUndefined();
      expect(legacy?.parentVersionId).toBeUndefined();
      expect(legacy?.origin).toBeUndefined();
      await expect(resolveProjectFileVersionContentMatch(
        projectsRoot,
        projectId,
        'legacy.html',
        '<html><body>legacy</body></html>',
      )).resolves.toMatchObject({
        status: 'unknown',
        version: { id: version.id, current: true },
      });
    });
  });

  it('preserves every checkpoint saved concurrently for the same HTML file', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const labels = Array.from({ length: 12 }, (_, index) => `Concurrent checkpoint ${index + 1}`);

      const created = await Promise.all(
        labels.map((label, index) =>
          createProjectFileVersion(
            projectsRoot,
            projectId,
            'brand.html',
            `<html><body>v${index + 1}</body></html>`,
            { source: 'manual', promptSource: 'manual', label },
          ),
        ),
      );

      expect(new Set(created.map((version) => version.id)).size).toBe(labels.length);
      const versions = await listProjectFileVersions(projectsRoot, projectId, 'brand.html');
      expect(versions).toHaveLength(labels.length);
      expect(new Set(versions.map((version) => version.label))).toEqual(new Set(labels));
      expect(versions.map((version) => version.version).sort((a, b) => a - b)).toEqual(
        labels.map((_, index) => index + 1),
      );
      expect(versions.filter((version) => version.current)).toHaveLength(1);
    });
  });

  it('keeps checkpoints visible when version creation races HTML rename', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const initial = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'foo.html',
        '<html><body>initial</body></html>',
        { source: 'ai', promptSource: 'message', label: 'Initial' },
      );
      const labels = Array.from({ length: 8 }, (_, index) => `Queued checkpoint ${index + 1}`);
      const creates = labels.map((label, index) =>
        createProjectFileVersion(
          projectsRoot,
          projectId,
          'foo.html',
          `<html><body>queued ${index + 1}</body></html>`,
          { source: 'manual', promptSource: 'manual', label },
        ),
      );

      const results = await Promise.allSettled([
        renameProjectFileVersionStore(projectsRoot, projectId, 'foo.html', 'nested/bar.html'),
        ...creates,
      ]);

      expect(results.filter((result) => result.status === 'rejected')).toEqual([]);
      await expect(listProjectFileVersions(projectsRoot, projectId, 'foo.html')).resolves.toHaveLength(0);
      const renamed = await listProjectFileVersions(projectsRoot, projectId, 'nested/bar.html');
      expect(renamed).toHaveLength(labels.length + 1);
      expect(new Set(renamed.map((version) => version.label))).toEqual(new Set(['Initial', ...labels]));
      expect(renamed.map((version) => version.version).sort((a, b) => a - b)).toEqual(
        Array.from({ length: labels.length + 1 }, (_, index) => index + 1),
      );
      const firstRenamed = renamed[0];
      expect(firstRenamed).toBeDefined();
      expect(firstRenamed?.id).toBe(initial.id);
      expect(renamed.every((version) => version.fileName === 'nested/bar.html')).toBe(true);
      expect(renamed.filter((version) => version.current)).toHaveLength(1);
    });
  });

  it('rotates deleted history when an HTML path is recreated', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const oldVersion = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'foo.html',
        '<html><body>old file</body></html>',
        { source: 'manual', promptSource: 'manual', label: 'Old deleted file' },
      );
      await markProjectFileVersionStoreDeleted(projectsRoot, projectId, 'foo.html');
      await expect(listProjectFileVersions(projectsRoot, projectId, 'foo.html')).resolves.toHaveLength(1);

      const newVersion = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'foo.html',
        '<html><body>new file</body></html>',
        { source: 'manual', promptSource: 'manual', label: 'New reused file' },
      );

      const versions = await listProjectFileVersions(projectsRoot, projectId, 'foo.html');
      expect(versions).toHaveLength(1);
      const current = versions[0];
      expect(current).toBeDefined();
      expect(current).toMatchObject({
        id: newVersion.id,
        label: 'New reused file',
        version: 1,
        current: true,
      });
      await expect(
        readProjectFileVersion(projectsRoot, projectId, 'foo.html', oldVersion.id),
      ).rejects.toThrow(/version not found/);
    });
  });

  it('replaces deleted target history when renaming another HTML file into that path', async () => {
    await withProject(async (projectsRoot, projectId) => {
      await createProjectFileVersion(
        projectsRoot,
        projectId,
        'target.html',
        '<html><body>deleted target</body></html>',
        { source: 'manual', promptSource: 'manual', label: 'Deleted target history' },
      );
      await markProjectFileVersionStoreDeleted(projectsRoot, projectId, 'target.html');
      const sourceVersion = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'source.html',
        '<html><body>source history</body></html>',
        { source: 'manual', promptSource: 'manual', label: 'Source history' },
      );

      await renameProjectFileVersionStore(projectsRoot, projectId, 'source.html', 'target.html');

      await expect(listProjectFileVersions(projectsRoot, projectId, 'source.html')).resolves.toHaveLength(0);
      const versions = await listProjectFileVersions(projectsRoot, projectId, 'target.html');
      expect(versions).toHaveLength(1);
      const renamed = versions[0];
      expect(renamed).toBeDefined();
      expect(renamed).toMatchObject({
        id: sourceVersion.id,
        label: 'Source history',
        fileName: 'target.html',
        current: true,
      });
      const content = await readProjectFileVersion(projectsRoot, projectId, 'target.html', sourceVersion.id);
      expect(content.content).toBe('<html><body>source history</body></html>');
    });
  });

  it('moves HTML version history when a project file is renamed', async () => {
    await withProject(async (projectsRoot, projectId) => {
      const first = await createProjectFileVersion(
        projectsRoot,
        projectId,
        'foo.html',
        '<html><body>first</body></html>',
        { source: 'ai', promptSource: 'message', prompt: 'make foo' },
      );

      await renameProjectFileVersionStore(projectsRoot, projectId, 'foo.html', 'nested/bar.html');

      await expect(listProjectFileVersions(projectsRoot, projectId, 'foo.html')).resolves.toHaveLength(0);
      const renamed = await listProjectFileVersions(projectsRoot, projectId, 'nested/bar.html');
      expect(renamed).toHaveLength(1);
      expect(renamed[0]).toMatchObject({
        id: first.id,
        fileName: 'nested/bar.html',
        current: true,
      });
      const content = await readProjectFileVersion(projectsRoot, projectId, 'nested/bar.html', first.id);
      expect(content.content).toBe('<html><body>first</body></html>');
      expect(content.version.fileName).toBe('nested/bar.html');
    });
  });

  it('recognizes internal version storage paths', () => {
    expect(isProjectFileVersionPath('.file-versions/abc/manifest.json')).toBe(true);
    expect(isProjectFileVersionPath('nested/.file-versions/abc/content.html')).toBe(true);
    expect(isProjectFileVersionPath('brand.html')).toBe(false);
  });

  it('rejects unsafe version identifiers', async () => {
    await withProject(async (projectsRoot, projectId) => {
      await expect(
        readProjectFileVersion(projectsRoot, projectId, 'brand.html', '../manifest.json'),
      ).rejects.toThrow(/version id required/);
    });
  });

  describe('oneprd beside versions', () => {
    const rule1 = {
      id: 'R-1',
      number: 1,
      title: '手机号必填',
      detail: '提交前校验手机号为空',
      acceptance: '手机号为空时阻止提交',
      status: 'draft' as const,
      anchor: 'login-phone',
    };
    const prdV1 = {
      title: '登录页需求',
      background: '旧页面没有校验',
      goal: '补齐必填校验',
      ideal: '',
      testCases: '',
      risks: '',
      rules: [rule1],
      nodes: [],
      edges: [],
      pending: false,
      runId: 'run-1',
    };
    const prdV2 = { ...prdV1, goal: '补齐格式校验', rules: [{ ...rule1, id: 'R-2', number: 2, title: '手机号格式' }] };
    const { runId: _aiRunId, ...prdNoRun } = prdV1;
    const digestOf = (text: string) => createHash('sha256').update(text).digest('hex');
    const html1 = '<html><body>v1</body></html>';
    const html2 = '<html><body>v2</body></html>';

    it('keeps onePRD in SQLite across restarts and backfills existing snapshots', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const dataDir = path.join(projectsRoot, 'test-db');
        const first = await createProjectFileVersion(projectsRoot, projectId, '首页.html', html1, {
          source: 'ai', oneprd: prdV1, prdBase: { versionId: null, digest: digestOf(html1) },
        });
        const open = () => {
          const db = openDatabase(projectsRoot, { dataDir });
          bindSnapshots(db, projectsRoot);
          return db;
        };
        const db = open();
        try {
          db.prepare('INSERT INTO projects (id, name, created_at, updated_at) VALUES (?, ?, 0, 0)').run(projectId, '青禾');
          const read = (id: string) => readProjectFileVersion(projectsRoot, projectId, '首页.html', id);
          expect((await read(first.id)).oneprd).toEqual(prdV1);
          const second = await createProjectFileVersion(projectsRoot, projectId, '首页.html', html1, {
            source: 'manual', oneprd: prdV2, prdBase: { versionId: first.id, digest: digestOf(html1) },
          });
          expect(db.prepare('SELECT digest FROM oneprd_snapshots WHERE project_id = ?').all(projectId)).toHaveLength(2);
          closeDatabase();
          const reopened = open();
          const store = path.join(projectsRoot, projectId, '.file-versions');
          for (const file of await readdir(store, { recursive: true })) {
            if (file.endsWith('.prd.json')) await rm(path.join(store, file));
          }
          expect((await read(first.id)).oneprd).toEqual(prdV1);
          expect((await read(second.id)).oneprd?.rules).toEqual(prdV2.rules);
          reopened.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
          expect(reopened.prepare('SELECT digest FROM oneprd_snapshots').all()).toHaveLength(0);
          await expect(read(first.id)).rejects.toMatchObject({ code: 'ECORRUPT' });
        } finally {
          closeDatabase();
        }
      });
    });

    it('stores oneprd beside each version and restores it with the html', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const v1 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'ai',
          oneprd: prdV1 as never,
          prdBase: { versionId: null, digest: digestOf(html1) } as never,
        });
        const detail1 = await readProjectFileVersion(projectsRoot, projectId, 'brand.html', v1.id);
        expect(detail1.oneprd).toEqual(prdV1);
        const listed = await listProjectFileVersions(projectsRoot, projectId, 'brand.html');
        expect(listed[0]).not.toHaveProperty('oneprd');

        const v2 = await ensureCurrentProjectFileVersion(projectsRoot, projectId, 'brand.html', html2, {
          source: 'manual',
        });
        if (!v2) throw new Error('expected manual version');
        const detail2 = await readProjectFileVersion(projectsRoot, projectId, 'brand.html', v2.id);
        // 手改只沿用规则并标记待确认，runId 不能继承，否则下次 AI 去重会误判。
        const { runId: _inherited, ...inheritedPrd } = prdV1;
        expect(detail2.oneprd).toEqual({ ...inheritedPrd, pending: true });
        expect(detail2.oneprd).not.toHaveProperty('runId');

        const v3 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'restore',
          restoreFromVersionId: v1.id,
        });
        const detail3 = await readProjectFileVersion(projectsRoot, projectId, 'brand.html', v3.id);
        expect(detail3.oneprd).toEqual(prdV1);
      });
    });

    it('rejects a stale oneprd base and keeps the first writer', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const v1 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'ai',
          oneprd: prdV1 as never,
          prdBase: { versionId: null, digest: digestOf(html1) } as never,
        });
        const base = { versionId: v1.id, digest: v1.contentDigest };
        await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html2, {
          source: 'ai',
          oneprd: prdV2 as never,
          prdBase: base as never,
        });
        await expect(
          createProjectFileVersion(projectsRoot, projectId, 'brand.html', '<html><body>v3</body></html>', {
            source: 'ai',
            oneprd: prdV2 as never,
            prdBase: base as never,
          }),
        ).rejects.toMatchObject({ code: 'ECONFLICT' });
      });
    });

    it('compares a manual oneprd base with the lock-time file digest', async () => {
      await withProject(async (projectsRoot, projectId) => {
        await expect(
          createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
            source: 'manual',
            oneprd: prdV1 as never,
            prdBase: { versionId: null, digest: digestOf(html2) } as never,
          }),
        ).rejects.toMatchObject({ code: 'ECONFLICT' });
      });
    });

    it('restores a version that has no oneprd without inventing one', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const plain = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'manual',
        });
        const restored = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'restore',
          restoreFromVersionId: plain.id,
        });
        const detail = await readProjectFileVersion(projectsRoot, projectId, 'brand.html', restored.id);
        expect(detail.oneprd).toBeUndefined();
      });
    });

    it('keeps oneprd across rename and drops it when a deleted path is reused', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const v1 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'ai',
          oneprd: prdV1 as never,
          prdBase: { versionId: null, digest: digestOf(html1) } as never,
        });
        await renameProjectFileVersionStore(projectsRoot, projectId, 'brand.html', 'renamed.html');
        const renamed = await readProjectFileVersion(projectsRoot, projectId, 'renamed.html', v1.id);
        expect(renamed.oneprd).toEqual(prdV1);

        await markProjectFileVersionStoreDeleted(projectsRoot, projectId, 'renamed.html');
        const recreated = await createProjectFileVersion(projectsRoot, projectId, 'renamed.html', html2, {
          source: 'manual',
        });
        const detail = await readProjectFileVersion(projectsRoot, projectId, 'renamed.html', recreated.id);
        expect(detail.oneprd).toBeUndefined();
      });
    });

    it('errors instead of silently emptying corrupt oneprd data', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const v1 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'ai',
          oneprd: prdV1 as never,
          prdBase: { versionId: null, digest: digestOf(html1) } as never,
        });
        const { root } = await getProjectFileVersionRootStats(projectsRoot, projectId, 'brand.html');
        const manifest = JSON.parse(await readFile(path.join(root, 'manifest.json'), 'utf8'));
        const prdPath = path.join(root, manifest.entries[0].prd.contentPath);
        await writeFile(prdPath, '{"title":"tampered"}');
        await expect(
          readProjectFileVersion(projectsRoot, projectId, 'brand.html', v1.id),
        ).rejects.toMatchObject({ code: 'ECORRUPT' });
      });
    });

    it('dedupes only when the oneprd digest also matches', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const v1 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'ai',
          oneprd: prdNoRun as never,
          prdBase: { versionId: null, digest: digestOf(html1) } as never,
        });
        const base = { versionId: v1.id, digest: v1.contentDigest } as never;
        const same = await ensureCurrentProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'manual',
          oneprd: prdNoRun as never,
          prdBase: base,
        });
        expect(same?.id).toBe(v1.id);
        const changed = await ensureCurrentProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'manual',
          oneprd: prdV2 as never,
          prdBase: base,
        });
        expect(changed?.id).not.toBe(v1.id);
        expect(changed?.version).toBe(2);
      });
    });

    it('requires prdBase when a version carries its own oneprd', async () => {
      await withProject(async (projectsRoot, projectId) => {
        await expect(
          createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
            source: 'manual',
            oneprd: prdV1 as never,
          }),
        ).rejects.toMatchObject({ code: 'EINVAL' });
      });
    });

    it('ignores smuggled html and rejects rules that fail the shared contract', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const v1 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'ai',
          oneprd: { ...prdV1, html: '<html><body>smuggled</body></html>' } as never,
          prdBase: { versionId: null, digest: digestOf(html1) } as never,
        });
        const detail = await readProjectFileVersion(projectsRoot, projectId, 'brand.html', v1.id);
        expect(detail.oneprd).not.toHaveProperty('html');
        expect(detail.oneprd?.rules).toEqual([rule1]);

        const { acceptance: _dropped, ...brokenRule } = rule1;
        await expect(
          createProjectFileVersion(projectsRoot, projectId, 'brand.html', html2, {
            source: 'ai',
            oneprd: { ...prdV2, rules: [brokenRule] } as never,
            prdBase: { versionId: v1.id, digest: v1.contentDigest } as never,
          }),
        ).rejects.toMatchObject({ code: 'EINVAL' });
      });
    });

    it('drops runId from an explicitly written manual oneprd', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const v1 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'manual',
          oneprd: prdV1 as never,
          prdBase: { versionId: null, digest: digestOf(html1) } as never,
        });
        const detail = await readProjectFileVersion(projectsRoot, projectId, 'brand.html', v1.id);
        expect(detail.oneprd).toEqual(prdNoRun);
      });
    });

    it('reports prdBase from the current version or the working file', async () => {
      await withProject(async (projectsRoot, projectId) => {
        const empty = await getProjectFilePrdBase(projectsRoot, projectId, 'brand.html', html1);
        expect(empty).toEqual({ versionId: null, digest: digestOf(html1) });

        const v1 = await createProjectFileVersion(projectsRoot, projectId, 'brand.html', html1, {
          source: 'manual',
        });
        const base = await getProjectFilePrdBase(projectsRoot, projectId, 'brand.html', html1);
        expect(base).toEqual({ versionId: v1.id, digest: v1.contentDigest });
      });
    });
  });
});
