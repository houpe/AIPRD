import fs from 'node:fs';
import path from 'node:path';

import type {
  ArtifactOrigin,
  ProjectFileVersion,
  ProjectFileVersionPromptSource,
} from '@open-design/contracts';

import { mergeProjectPrd, parseProjectPrd } from '@open-design/contracts/studio';
import type { PrdBase, ProjectPrd, PrdRun } from '@open-design/contracts/studio';
import { readProjectFile } from './projects.js';

import {
  ensureCurrentProjectFileVersion,
  getProjectFilePrdBase,
  projectFileVersionContentDigest,
  readProjectFileVersion,
} from './project-file-versions.js';
import { OPEN_DESIGN_PLUGIN_ID } from './mcp-observability.js';
import type { OneprdPage } from './oneprd-run.js';
import type { RunArtifactDiff } from './run-artifact-fs.js';

export interface AiHtmlVersionSnapshotInput {
  projectsRoot: string;
  projectId: string;
  projectRoot: string;
  diff: Pick<RunArtifactDiff, 'touchedPaths'>;
  prompt: string | null;
  promptSource?: ProjectFileVersionPromptSource;
  origin?: ArtifactOrigin;
  metadata?: unknown;
  /** 本轮从最终回复解析出的 onePRD 提案；未覆盖的页面不写需求记录。 */
  oneprd?: Omit<PrdRun, 'mode'> & {
    runId: string;
    pages: readonly OneprdPage[];
  };
}

export interface AiHtmlVersionSnapshotFailure {
  fileName: string;
  message: string;
}

export interface AiHtmlVersionSnapshot {
  fileName: string;
  version: ProjectFileVersion;
}

export interface AiHtmlVersionSnapshotResult {
  snapshots: AiHtmlVersionSnapshot[];
}

export function artifactOriginForRun(input: {
  runId: string;
  externalPluginAnalytics?: Record<string, unknown> | null;
}): ArtifactOrigin | undefined {
  const analytics = input.externalPluginAnalytics;
  if (
    analytics?.entrySurface !== 'external_mcp'
    || analytics.externalPluginId !== OPEN_DESIGN_PLUGIN_ID
    || typeof analytics.pluginWorkflowId !== 'string'
    || !analytics.pluginWorkflowId
  ) {
    return undefined;
  }
  return {
    entrySurface: 'external_mcp',
    externalPluginId: OPEN_DESIGN_PLUGIN_ID,
    pluginWorkflowId: analytics.pluginWorkflowId,
    runId: input.runId,
  };
}

export class AiHtmlVersionSnapshotError extends Error {
  readonly code = 'HTML_VERSION_SNAPSHOT_FAILED';
  readonly failures: AiHtmlVersionSnapshotFailure[];

  constructor(failures: AiHtmlVersionSnapshotFailure[]) {
    super(formatAiHtmlVersionSnapshotError(failures));
    this.name = 'AiHtmlVersionSnapshotError';
    this.failures = failures;
  }
}

function formatAiHtmlVersionSnapshotError(failures: AiHtmlVersionSnapshotFailure[]): string {
  if (failures.length === 1) {
    return `HTML version snapshot failed for ${failures[0]?.fileName ?? 'unknown file'}: ${failures[0]?.message ?? 'unknown error'}`;
  }
  return `HTML version snapshots failed for ${failures.length} files`;
}

function failureMessage(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

type PrdOptions = { oneprd?: ProjectPrd; prdBase?: PrdBase };

/**
 * 只有当本轮提案里点名了这个页面才写需求记录。
 * base 用客户端的草稿基线（拿不到就用运行前的版本），让版本库自己判过期。
 */
async function resolveOneprdOptions(
  input: AiHtmlVersionSnapshotInput,
  projectRelPath: string,
  content: string,
): Promise<PrdOptions> {
  const page = input.oneprd?.pages.find((candidate) => candidate.path === projectRelPath);
  if (!input.oneprd || !page) return {};
  const requestOwnedBase = input.oneprd.path === projectRelPath ? input.oneprd.base : undefined;
  const base = requestOwnedBase
    ?? await getProjectFilePrdBase(input.projectsRoot, input.projectId, projectRelPath, content, input.metadata);
  // 基线版本可能已被删除：读不到当前记录就不合并，交给版本库报 base 过期。
  const current = base.versionId
    ? await readProjectFileVersion(input.projectsRoot, input.projectId, projectRelPath, base.versionId, input.metadata)
      .then((detail) => detail.oneprd)
      .catch(() => undefined)
    : undefined;
  // 预设只认请求：模型在提案里写的 preset 在这里被覆盖或丢掉。
  const raw = { ...(page.raw as Record<string, unknown>) };
  const section = input.oneprd.section;
  if (section) {
    if (!current || !requestOwnedBase || projectFileVersionContentDigest(content) !== base.digest) {
      throw new Error('Page changed since onePRD chapter request');
    }
    const oneprd = parseProjectPrd({ ...current, [section]: raw[section], runId: input.oneprd.runId }, content);
    return { oneprd, prdBase: base };
  }
  if (input.oneprd.preset) raw['preset'] = input.oneprd.preset;
  else delete raw['preset'];
  const next: ProjectPrd = { ...parseProjectPrd(raw, content), runId: input.oneprd.runId };
  return { oneprd: mergeProjectPrd(next, current, content), prdBase: base };
}

export async function snapshotAiHtmlVersionsForRun(
  input: AiHtmlVersionSnapshotInput,
): Promise<AiHtmlVersionSnapshotResult> {
  if (!input.projectId) {
    return { snapshots: [] };
  }
  const seen = new Set<string>();
  const work = input.diff.touchedPaths.flatMap((filePath) => {
    if (!/\.html?$/i.test(filePath)) return [];
    const relativePath = path.relative(input.projectRoot, filePath);
    if (!relativePath || relativePath.startsWith('..') || path.isAbsolute(relativePath)) return [];
    const projectRelPath = relativePath.split(path.sep).join('/');
    if (seen.has(projectRelPath)) return [];
    seen.add(projectRelPath);
    return [{ filePath, projectRelPath }];
  });
  const target = input.oneprd?.path;
  if (input.oneprd?.section && target && !seen.has(target)) {
    work.push({ filePath: '', projectRelPath: target });
  }
  for (const page of input.oneprd?.pages ?? []) {
    if (seen.has(page.path)) continue;
    const filePath = path.join(input.projectRoot, page.path);
    const exists = await fs.promises.stat(filePath).then((stat) => stat.isFile(), () => false);
    if (!exists) continue;
    seen.add(page.path);
    work.push({ filePath, projectRelPath: page.path });
  }
  if (work.length === 0) return { snapshots: [] };

  const results = await Promise.allSettled(work.map(async ({ filePath, projectRelPath }) => {
    const content = filePath ? await fs.promises.readFile(filePath, 'utf8')
      : (await readProjectFile(input.projectsRoot, input.projectId, projectRelPath, input.metadata)).buffer.toString('utf8');
    const prd = await resolveOneprdOptions(input, projectRelPath, content);
    const version = await ensureCurrentProjectFileVersion(
      input.projectsRoot,
      input.projectId,
      projectRelPath,
      content,
      {
        source: 'ai',
        prompt: input.prompt,
        ...(input.promptSource ? { promptSource: input.promptSource } : {}),
        ...(input.origin ? { origin: input.origin } : {}),
        ...prd,
      },
      input.metadata,
    );
    return version ? { fileName: projectRelPath, version } : null;
  }));
  const failures = results.flatMap((result, index) => {
    if (result.status === 'fulfilled') return [];
    const item = work[index];
    return [{
      fileName: item?.projectRelPath ?? 'unknown',
      message: failureMessage(result.reason),
    }];
  });
  if (failures.length > 0) {
    throw new AiHtmlVersionSnapshotError(failures);
  }
  return {
    snapshots: results.flatMap((result) =>
      result.status === 'fulfilled' && result.value ? [result.value] : [],
    ),
  };
}
