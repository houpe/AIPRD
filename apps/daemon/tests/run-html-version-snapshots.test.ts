import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

import {
  artifactOriginForRun,
  snapshotAiHtmlVersionsForRun,
} from '../src/run-html-version-snapshots.js';
import {
  createProjectFileVersion,
  listProjectFileVersions,
  projectFileVersionContentDigest,
  readProjectFileVersion,
} from '../src/project-file-versions.js';

describe('AI HTML version snapshots', () => {
  const roots: string[] = [];

  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
  });

  it('derives bounded Artifact origin only from a validated Plugin run context', () => {
    expect(artifactOriginForRun({
      runId: 'run-1',
      externalPluginAnalytics: {
        entrySurface: 'external_mcp',
        externalPluginId: 'open-design',
        pluginWorkflowId: 'workflow-1',
      },
    })).toEqual({
      entrySurface: 'external_mcp',
      externalPluginId: 'open-design',
      pluginWorkflowId: 'workflow-1',
      runId: 'run-1',
    });
    expect(artifactOriginForRun({
      runId: 'run-old-id',
      externalPluginAnalytics: {
        entrySurface: 'external_mcp',
        externalPluginId: 'open-design-cloud',
        pluginWorkflowId: 'workflow-old-id',
      },
    })).toBeUndefined();
    expect(artifactOriginForRun({
      runId: 'run-2',
      externalPluginAnalytics: {
        entrySurface: 'open_design_ui',
        externalPluginId: 'open-design',
        pluginWorkflowId: 'workflow-2',
      },
    })).toBeUndefined();
    expect(artifactOriginForRun({
      runId: 'run-3',
      externalPluginAnalytics: {
        entrySurface: 'external_mcp',
        externalPluginId: 'unknown-plugin',
        pluginWorkflowId: 'workflow-3',
      },
    })).toBeUndefined();
  });

  async function makeProject(): Promise<{ root: string; projectsRoot: string; projectId: string; projectRoot: string }> {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'od-html-version-snapshots-'));
    roots.push(root);
    const projectsRoot = path.join(root, 'projects');
    const projectId = 'project-1';
    const projectRoot = path.join(projectsRoot, projectId);
    await fs.mkdir(projectRoot, { recursive: true });
    return { root, projectsRoot, projectId, projectRoot };
  }

  it('throws an aggregate error when a touched HTML version cannot be persisted', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const htmlPath = path.join(projectRoot, 'index.html');
    await fs.writeFile(htmlPath, '<html><body>draft</body></html>');
    await fs.writeFile(path.join(projectRoot, '.file-versions'), 'blocked');

    await expect(snapshotAiHtmlVersionsForRun({
      projectsRoot,
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Make a page',
      promptSource: 'message',
    })).rejects.toMatchObject({
      code: 'HTML_VERSION_SNAPSHOT_FAILED',
      failures: [{ fileName: 'index.html' }],
    });
  });

  it('persists the validated run origin on each touched HTML snapshot', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const htmlPath = path.join(projectRoot, 'index.html');
    await fs.writeFile(htmlPath, '<html><body>plugin artifact</body></html>');

    const result = await snapshotAiHtmlVersionsForRun({
      projectsRoot,
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Make a page',
      promptSource: 'message',
      origin: {
        entrySurface: 'external_mcp',
        externalPluginId: 'open-design',
        pluginWorkflowId: 'workflow-1',
        runId: 'run-1',
      },
    });

    const versions = await listProjectFileVersions(projectsRoot, projectId, 'index.html');
    expect(result.snapshots).toEqual([
      {
        fileName: 'index.html',
        version: expect.objectContaining({
          id: versions[0]?.id,
          current: true,
          origin: expect.objectContaining({ runId: 'run-1' }),
        }),
      },
    ]);
    expect(versions).toMatchObject([
      {
        current: true,
        contentDigest: expect.stringMatching(/^[a-f0-9]{64}$/),
        origin: {
          entrySurface: 'external_mcp',
          externalPluginId: 'open-design',
          pluginWorkflowId: 'workflow-1',
          runId: 'run-1',
        },
      },
    ]);
  });

  it('creates a new version when identical HTML is produced by a different Plugin run', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const htmlPath = path.join(projectRoot, 'index.html');
    await fs.writeFile(htmlPath, '<html><body>same artifact</body></html>');

    for (const run of ['run-1', 'run-2']) {
      await snapshotAiHtmlVersionsForRun({
        projectsRoot,
        projectId,
        projectRoot,
        diff: { touchedPaths: [htmlPath] },
        prompt: 'Make a page',
        promptSource: 'message',
        origin: {
          entrySurface: 'external_mcp',
          externalPluginId: 'open-design',
          pluginWorkflowId: `workflow-${run}`,
          runId: run,
        },
      });
    }

    const versions = await listProjectFileVersions(
      projectsRoot,
      projectId,
      'index.html',
    );
    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({
      current: false,
      origin: { runId: 'run-1' },
    });
    expect(versions[1]).toMatchObject({
      current: true,
      origin: { runId: 'run-2' },
    });
  });

  it('updates just the selected chapter without an HTML edit and rejects a stale retry', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const html = '<html></html>';
    await fs.writeFile(path.join(projectRoot, 'index.html'), html);
    const saved = await createProjectFileVersion(projectsRoot, projectId, 'index.html', html, {
      source: 'manual', prdBase: manualBase,
      oneprd: { ...prdPage('提交申请', 'submit'), goal: '审批', events: '[r1] submit' } as never,
    });
    const update = (runId: string) => snapshotAiHtmlVersionsForRun({
      projectsRoot, projectId, projectRoot, prompt: '仅更新测试', diff: { touchedPaths: [] },
      oneprd: {
        path: 'index.html', base: { ...manualBase, versionId: saved!.id }, section: 'testCases', runId,
        pages: [{ path: 'index.html', raw: { testCases: '[r1] ' + runId, goal: 'overwrite' } }],
      },
    });
    const result = await update('update');
    const detail = await readProjectFileVersion(projectsRoot, projectId, 'index.html', result.snapshots[0]!.version.id);
    expect(detail.content).toBe(html);
    expect(detail.oneprd).toMatchObject({ goal: '审批', events: '[r1] submit', testCases: '[r1] update', runId: 'update' });
    expect(await update('update')).toEqual(result);
    await expect(update('late')).rejects.toMatchObject({ code: 'HTML_VERSION_SNAPSHOT_FAILED' });
  });

  it('records a flow-only requirement update on an existing page without rewriting its HTML', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const flowPath = path.join(projectRoot, 'flow.html');
    const html = '<html><body></body></html>';
    await fs.writeFile(flowPath, html);
    await createProjectFileVersion(projectsRoot, projectId, 'flow.html', html, { source: 'manual' });
    const flowPage = {
      ...prdPage('流程图', 'submit'),
      rules: [],
      nodes: [
        { id: 'start', label: '用户下单', ruleIds: [] },
        { id: 'check', label: '库存充足？', ruleIds: [] },
      ],
      edges: [{ from: 'start', to: 'check', label: '' }],
    };
    const result = await snapshotAiHtmlVersionsForRun({
      projectsRoot,
      projectId,
      projectRoot,
      prompt: '把流程图补完整',
      promptSource: 'message',
      diff: { touchedPaths: [] },
      oneprd: {
        runId: 'run-flow',
        pages: [
          { path: 'flow.html', raw: flowPage },
          { path: 'missing.html', raw: flowPage },
        ],
      },
    });
    expect(result.snapshots).toHaveLength(1);
    const versions = await listProjectFileVersions(projectsRoot, projectId, 'flow.html');
    expect(versions).toHaveLength(2);
    const detail = await readProjectFileVersion(projectsRoot, projectId, 'flow.html', versions[versions.length - 1]!.id);
    expect(detail.content).toBe(html);
    expect(detail.oneprd?.nodes.map((node) => node.label)).toEqual(['用户下单', '库存充足？']);
    expect(detail.oneprd?.edges).toEqual([expect.objectContaining({ from: 'start', to: 'check' })]);
  });

  it('attaches only the pages this run actually produced', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const aPath = path.join(projectRoot, 'a.html');
    const bPath = path.join(projectRoot, 'b.html');
    await fs.writeFile(aPath, '<html><body><button data-aiprd="submit">提交</button></body></html>');
    await fs.writeFile(bPath, '<html><body><button data-aiprd="approve">审批</button></body></html>');

    await snapshotAiHtmlVersionsForRun({
      projectsRoot,
      projectId,
      projectRoot,
      diff: { touchedPaths: [aPath, bPath] },
      prompt: 'Make two pages',
      promptSource: 'message',
      oneprd: {
        runId: 'run-1',
        pages: [
          { path: 'a.html', raw: prdPage('提交申请', 'submit') },
          { path: 'b.html', raw: prdPage('审批通过', 'approve') },
          { path: 'c.html', raw: prdPage('未产出', 'missing') },
        ],
      },
    });

    const aVersions = await listProjectFileVersions(projectsRoot, projectId, 'a.html');
    const bVersions = await listProjectFileVersions(projectsRoot, projectId, 'b.html');
    const cVersions = await listProjectFileVersions(projectsRoot, projectId, 'c.html');
    expect(aVersions).toHaveLength(1);
    expect(bVersions).toHaveLength(1);
    expect(cVersions).toHaveLength(0);

    const aDetail = await readProjectFileVersion(projectsRoot, projectId, 'a.html', aVersions[0]!.id);
    expect(aDetail.oneprd).toMatchObject({
      pending: true,
      runId: 'run-1',
      rules: [expect.objectContaining({ title: '提交申请', anchor: 'submit', status: 'draft' })],
    });
    const bDetail = await readProjectFileVersion(projectsRoot, projectId, 'b.html', bVersions[0]!.id);
    expect(bDetail.oneprd?.rules[0]).toMatchObject({ anchor: 'approve' });
  });

  it('keeps a confirmed clause and records the rewritten one as a suggestion', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const htmlPath = path.join(projectRoot, 'index.html');
    await fs.writeFile(htmlPath, '<html><body><button data-aiprd="submit">提交</button></body></html>');
    const confirmed = {
      ...prdPage('提交申请', 'submit'),
      pending: false,
      rules: [{
        id: 'r1', number: 7, title: '提交申请', detail: '人工确认的条款',
        acceptance: '进入审批', status: 'confirmed', anchor: '@manual-submit',
      }],
    };
    await createProjectFileVersion(projectsRoot, projectId, 'index.html', '<html></html>', {
      source: 'manual',
      oneprd: confirmed as never,
      prdBase: manualBase,
    });

    await snapshotAiHtmlVersionsForRun({
      projectsRoot,
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Refine',
      promptSource: 'message',
      oneprd: { runId: 'run-2', pages: [{ path: 'index.html', raw: prdPage('提交请假申请', 'submit') }] },
    });

    const versions = await listProjectFileVersions(projectsRoot, projectId, 'index.html');
    const detail = await readProjectFileVersion(
      projectsRoot, projectId, 'index.html', versions[versions.length - 1]!.id,
    );
    expect(detail.oneprd?.rules).toEqual([
      expect.objectContaining({ id: 'r1', number: 7, title: '提交申请', detail: '人工确认的条款', anchor: '@manual-submit' }),
    ]);
    expect(detail.oneprd?.suggestions).toEqual([
      expect.objectContaining({ title: '提交请假申请', status: 'draft' }),
    ]);
  });

  it('does not attach a proposal built on a stale base', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const htmlPath = path.join(projectRoot, 'index.html');
    await fs.writeFile(htmlPath, '<html><body><button data-aiprd="submit">提交</button></body></html>');
    await createProjectFileVersion(projectsRoot, projectId, 'index.html', '<html></html>', {
      source: 'manual',
      oneprd: prdPage('提交申请', 'submit') as never,
      prdBase: manualBase,
    });

    await expect(snapshotAiHtmlVersionsForRun({
      projectsRoot,
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Refine',
      promptSource: 'message',
      oneprd: {
        runId: 'run-2',
        path: 'index.html',
        base: { versionId: 'stale-version', digest: 'a'.repeat(64) },
        pages: [{ path: 'index.html', raw: prdPage('提交请假申请', 'submit') }],
      },
    })).rejects.toMatchObject({ code: 'HTML_VERSION_SNAPSHOT_FAILED' });
  });

  it('applies a request base only to the page it names', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const aPath = path.join(projectRoot, 'a.html');
    const bPath = path.join(projectRoot, 'b.html');
    await fs.writeFile(aPath, '<html><body><button data-aiprd="submit">提交</button></body></html>');
    await fs.writeFile(bPath, '<html><body><button data-aiprd="approve">审批</button></body></html>');

    await expect(snapshotAiHtmlVersionsForRun({
      projectsRoot,
      projectId,
      projectRoot,
      diff: { touchedPaths: [aPath, bPath] },
      prompt: 'Refine',
      promptSource: 'message',
      oneprd: {
        runId: 'run-2',
        path: 'a.html',
        base: { versionId: 'stale-version', digest: 'a'.repeat(64) },
        pages: [
          { path: 'a.html', raw: prdPage('提交申请', 'submit') },
          { path: 'b.html', raw: prdPage('审批通过', 'approve') },
        ],
      },
    })).rejects.toMatchObject({ code: 'HTML_VERSION_SNAPSHOT_FAILED' });

    // 过期基线只坏它自己那一页，另一页照常落盘。
    expect(await listProjectFileVersions(projectsRoot, projectId, 'a.html')).toHaveLength(0);
    expect(await listProjectFileVersions(projectsRoot, projectId, 'b.html')).toHaveLength(1);
  });

  it('takes the preset from the request, not from the model', async () => {
    const { projectsRoot, projectId, projectRoot } = await makeProject();
    const htmlPath = path.join(projectRoot, 'index.html');
    await fs.writeFile(htmlPath, '<html><body><button data-aiprd="submit">提交</button></body></html>');

    await snapshotAiHtmlVersionsForRun({
      projectsRoot,
      projectId,
      projectRoot,
      diff: { touchedPaths: [htmlPath] },
      prompt: 'Refine',
      promptSource: 'message',
      oneprd: {
        runId: 'run-3',
        preset: 'ztocc-web',
        pages: [{ path: 'index.html', raw: { ...prdPage('提交申请', 'submit'), preset: 'ztocc-jt' } }],
      },
    });

    const versions = await listProjectFileVersions(projectsRoot, projectId, 'index.html');
    const detail = await readProjectFileVersion(projectsRoot, projectId, 'index.html', versions[0]!.id);
    expect(detail.oneprd?.preset).toBe('ztocc-web');
  });
});

const manualBase = { versionId: null, digest: projectFileVersionContentDigest('<html></html>') };

function prdPage(title: string, anchor: string) {
  return {
    pending: true,
    title: '员工请假申请',
    background: '',
    goal: '',
    rules: [{
      id: 'r1',
      number: 1,
      title,
      detail: '填写请假类型与时间',
      acceptance: '提交后进入审批',
      status: 'draft',
      anchor,
    }],
    nodes: [],
    edges: [],
  };
}
