import type {
  ArtifactOrigin,
  ArtifactOriginStatus,
  ProjectFileKind,
  ProjectFileVersion,
  ProjectFileVersionPromptSource,
  ProjectFileVersionSource,
} from '@open-design/contracts';
import type { PrdBase, ProjectPrd } from '@open-design/contracts/studio';
import { parseProjectPrd } from '@open-design/contracts/studio';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { kindFor, mimeFor, resolveProjectDir, validateProjectPath } from './projects.js';
import { readSnapshot, writeSnapshot } from './storage/oneprd-snapshots.js';

const VERSION_ROOT = '.file-versions';
const VERSION_MANIFEST = 'manifest.json';
const VERSION_ID_RE = /^[A-Za-z0-9_-]+$/u;
const CONTENT_DIGEST_RE = /^[a-f0-9]{64}$/u;
const ORIGIN_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/u;
const EXTERNAL_PLUGIN_IDS = new Set(['open-design']);
const versionFileLocks = new Map<string, Promise<void>>();

type VersionPromptSource = ProjectFileVersionPromptSource;
type VersionSource = ProjectFileVersionSource;

interface VersionEntry {
  id: string;
  fileName: string;
  version: number;
  label: string;
  createdAt: number;
  source: VersionSource;
  prompt: string | null;
  promptSource?: VersionPromptSource;
  restoreFromVersionId?: string;
  size: number;
  mime: string;
  kind: ProjectFileKind;
  contentPath: string;
  contentDigest?: string;
  parentVersionId?: string;
  origin?: ArtifactOrigin;
  /** 清单只记需求 JSON 的位置与摘要，列表不读正文。 */
  prd?: { contentPath: string; digest: string };
}

interface VersionManifestState {
  entries: VersionEntry[];
  currentVersionId: string | null;
  deletedAt?: number;
}

export interface CreateProjectFileVersionOptions {
  prompt?: string | null;
  promptSource?: VersionPromptSource;
  source?: VersionSource;
  label?: string | null;
  restoreFromVersionId?: string;
  parentVersionId?: string;
  origin?: ArtifactOrigin;
  /** 与 HTML 同版本保存的需求 JSON；缺省时继承当前版本并标记待核对。 */
  oneprd?: ProjectPrd;
  /** 调用方据以编辑的基线；锁内校验版本与摘要，过期返回 ECONFLICT。 */
  prdBase?: PrdBase;
}

export interface ProjectFileVersionLockContext {
  safeName: string;
  createVersion: (content: string, options?: CreateProjectFileVersionOptions) => Promise<ProjectFileVersion>;
  ensureCurrentVersion: (content: string, options?: CreateProjectFileVersionOptions) => Promise<ProjectFileVersion | null>;
  matchVersionContent: (content: string, versionId?: string) => Promise<ProjectFileVersionContentMatch>;
}

export interface ProjectFileVersionContentMatch {
  status: Extract<ArtifactOriginStatus, 'matched' | 'missing_version' | 'digest_mismatch' | 'unknown'>;
  version: ProjectFileVersion | null;
}

function codedError(message: string, code: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function errorCode(err: unknown): string | undefined {
  return typeof err === 'object' && err !== null && 'code' in err
    ? String((err as { code?: unknown }).code)
    : undefined;
}

function isExistingTargetError(err: unknown): boolean {
  const code = errorCode(err);
  return code === 'EEXIST' || code === 'ENOTEMPTY';
}

function fileVersionKey(fileName: string): string {
  return createHash('sha256').update(fileName).digest('hex').slice(0, 24);
}

function versionRootFor(projectsRoot: string, projectId: string, fileName: string, metadata?: unknown): string {
  // Imported-folder projects keep their data beside the source files.
  return path.join(resolveProjectDir(projectsRoot, projectId, metadata), VERSION_ROOT, fileVersionKey(fileName));
}

function versionLockKey(projectsRoot: string, projectId: string, fileName: string): string {
  return `${path.resolve(projectsRoot)}\0${projectId}\0${fileName}`;
}

async function withVersionLockKey<T>(
  key: string,
  fn: () => Promise<T>,
): Promise<T> {
  const previous = versionFileLocks.get(key) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current, () => current);
  versionFileLocks.set(key, chained);

  await previous.catch(() => undefined);
  try {
    return await fn();
  } finally {
    release();
    if (versionFileLocks.get(key) === chained) {
      versionFileLocks.delete(key);
    }
  }
}

async function withVersionFileLock<T>(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  fn: () => Promise<T>,
): Promise<T> {
  return withVersionLockKey(versionLockKey(projectsRoot, projectId, fileName), fn);
}

async function withVersionFileLocks<T>(
  projectsRoot: string,
  projectId: string,
  fileNames: string[],
  fn: () => Promise<T>,
): Promise<T> {
  const keys = [...new Set(fileNames.map((fileName) => versionLockKey(projectsRoot, projectId, fileName)))]
    .sort();

  const acquire = (index: number): Promise<T> => {
    if (index >= keys.length) return fn();
    const key = keys[index];
    if (!key) return fn();
    return withVersionLockKey(key, () => acquire(index + 1));
  };

  return acquire(0);
}

export async function withProjectFileVersionLock<T>(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  metadata: unknown,
  fn: (context: ProjectFileVersionLockContext) => Promise<T>,
): Promise<T> {
  const safeName = validateUserFileName(fileName);
  assertProjectAvailable(projectsRoot, projectId, metadata);
  return withVersionFileLock(projectsRoot, projectId, safeName, () =>
    fn({
      safeName,
      createVersion: (content, options = {}) =>
        createProjectFileVersionUnlocked(projectsRoot, projectId, safeName, content, options, metadata),
      ensureCurrentVersion: (content, options = {}) =>
        ensureCurrentProjectFileVersionUnlocked(projectsRoot, projectId, safeName, content, options, metadata),
      matchVersionContent: (content, versionId) =>
        resolveProjectFileVersionContentMatchUnlocked(
          projectsRoot,
          projectId,
          safeName,
          content,
          versionId,
          metadata,
        ),
    }),
  );
}

function normalizePrompt(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizeContentPath(value: unknown, id: string): string {
  if (typeof value === 'string' && /^[A-Za-z0-9._-]+\.html$/u.test(value) && !value.includes('..')) {
    return value;
  }
  return `${id}.html`;
}

function normalizeVersionNumber(value: unknown, fallback: number): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function normalizeVersionId(value: unknown): string | undefined {
  return typeof value === 'string' && VERSION_ID_RE.test(value) ? value : undefined;
}

function normalizeContentDigest(value: unknown): string | undefined {
  return typeof value === 'string' && CONTENT_DIGEST_RE.test(value) ? value : undefined;
}

const PRD_CONTENT_PATH_RE = /^[A-Za-z0-9._-]+\.prd\.json$/u;

function normalizePrdRef(value: unknown): { contentPath: string; digest: string } | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  if (typeof raw.contentPath !== 'string' || !PRD_CONTENT_PATH_RE.test(raw.contentPath) || raw.contentPath.includes('..')) {
    return undefined;
  }
  const digest = normalizeContentDigest(raw.digest);
  return digest ? { contentPath: raw.contentPath, digest } : undefined;
}


function normalizeOriginId(value: unknown): string | undefined {
  return typeof value === 'string' && ORIGIN_ID_RE.test(value) ? value : undefined;
}

function normalizeArtifactOrigin(value: unknown): ArtifactOrigin | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const raw = value as Record<string, unknown>;
  const entrySurface = raw.entrySurface;
  if (
    entrySurface !== 'open_design_ui'
    && entrySurface !== 'od_cli'
    && entrySurface !== 'external_mcp'
    && entrySurface !== 'unknown'
  ) {
    return undefined;
  }
  if (entrySurface === 'unknown') return { entrySurface };

  const externalPluginId = raw.externalPluginId;
  if (
    externalPluginId !== undefined
    && (typeof externalPluginId !== 'string' || !EXTERNAL_PLUGIN_IDS.has(externalPluginId))
  ) {
    return undefined;
  }
  const pluginWorkflowId = raw.pluginWorkflowId === undefined
    ? undefined
    : normalizeOriginId(raw.pluginWorkflowId);
  const runId = raw.runId === undefined ? undefined : normalizeOriginId(raw.runId);
  if (raw.pluginWorkflowId !== undefined && !pluginWorkflowId) return undefined;
  if (raw.runId !== undefined && !runId) return undefined;

  const origin: ArtifactOrigin = { entrySurface };
  if (typeof externalPluginId === 'string') origin.externalPluginId = externalPluginId;
  if (pluginWorkflowId) origin.pluginWorkflowId = pluginWorkflowId;
  if (runId) origin.runId = runId;
  return origin;
}

function artifactOriginsEqual(
  left: ArtifactOrigin | undefined,
  right: ArtifactOrigin | undefined,
): boolean {
  return (
    left?.entrySurface === right?.entrySurface
    && left?.externalPluginId === right?.externalPluginId
    && left?.pluginWorkflowId === right?.pluginWorkflowId
    && left?.runId === right?.runId
  );
}

export function projectFileVersionContentDigest(content: string): string {
  return createHash('sha256').update(Buffer.from(String(content ?? ''), 'utf8')).digest('hex');
}

function normalizePromptSource(value: unknown): VersionPromptSource | undefined {
  return value === 'message' || value === 'project' || value === 'manual' || value === 'restore'
    ? value
    : undefined;
}

function normalizeVersionSource(value: unknown): VersionSource | undefined {
  return value === 'ai' || value === 'manual' || value === 'restore' || value === 'sync' ? value : undefined;
}

function inferVersionSource(
  value: unknown,
  promptSource?: VersionPromptSource,
  restoreFromVersionId?: string,
): VersionSource {
  const normalized = normalizeVersionSource(value);
  if (normalized) return normalized;
  if (restoreFromVersionId || promptSource === 'restore') return 'restore';
  if (promptSource === 'manual') return 'manual';
  return 'ai';
}

function normalizeManifestEntry(raw: Record<string, unknown>, fileName: string, index: number): VersionEntry | null {
  const id = raw.id;
  if (typeof id !== 'string' || !VERSION_ID_RE.test(id)) return null;
  const version = normalizeVersionNumber(raw.version, index + 1);
  const promptSource = normalizePromptSource(raw.promptSource);
  const restoreFromVersionId = normalizeVersionId(raw.restoreFromVersionId);
  const contentDigest = normalizeContentDigest(raw.contentDigest);
  const parentVersionId = normalizeVersionId(raw.parentVersionId);
  const origin = normalizeArtifactOrigin(raw.origin);
  const entry: VersionEntry = {
    id,
    fileName,
    version,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label : `Version ${version}`,
    createdAt: normalizeVersionNumber(raw.createdAt, Date.now()),
    source: inferVersionSource(raw.source, promptSource, restoreFromVersionId),
    prompt: normalizePrompt(raw.prompt),
    size: normalizeVersionNumber(raw.size, 0),
    mime: typeof raw.mime === 'string' ? raw.mime : mimeFor(fileName),
    kind: (typeof raw.kind === 'string' ? raw.kind : kindFor(fileName)) as ProjectFileKind,
    contentPath: normalizeContentPath(raw.contentPath, id),
  };
  if (promptSource) entry.promptSource = promptSource;
  if (restoreFromVersionId) {
    entry.restoreFromVersionId = restoreFromVersionId;
  }
  if (contentDigest) entry.contentDigest = contentDigest;
  if (parentVersionId) entry.parentVersionId = parentVersionId;
  if (origin) entry.origin = origin;
  const prd = normalizePrdRef(raw.prd);
  if (prd) entry.prd = prd;
  return entry;
}

function normalizeManifest(raw: unknown, fileName: string): VersionEntry[] {
  if (!raw || typeof raw !== 'object') return [];
  const entries = Array.isArray((raw as { entries?: unknown }).entries)
    ? (raw as { entries: unknown[] }).entries
    : [];
  return entries.flatMap((entry, index) => {
    if (!entry || typeof entry !== 'object') return [];
    const normalized = normalizeManifestEntry(entry as Record<string, unknown>, fileName, index);
    return normalized ? [normalized] : [];
  });
}

function normalizeManifestState(raw: unknown, fileName: string): VersionManifestState {
  const entries = normalizeManifest(raw, fileName);
  const schemaVersion = raw && typeof raw === 'object'
    ? Number((raw as { schemaVersion?: unknown }).schemaVersion)
    : NaN;
  const persistedCurrentVersionId = raw && typeof raw === 'object'
    ? normalizeVersionId((raw as { currentVersionId?: unknown }).currentVersionId)
    : undefined;
  const currentVersionId = schemaVersion >= 2
    ? (persistedCurrentVersionId && entries.some((entry) => entry.id === persistedCurrentVersionId)
      ? persistedCurrentVersionId
      : null)
    : (entries.at(-1)?.id ?? null);
  const state: VersionManifestState = { entries, currentVersionId };
  const deletedAt = raw && typeof raw === 'object'
    ? Number((raw as { deletedAt?: unknown }).deletedAt)
    : NaN;
  if (Number.isFinite(deletedAt) && deletedAt > 0) {
    state.deletedAt = deletedAt;
  }
  return state;
}

function assertProjectAvailable(projectsRoot: string, projectId: string, metadata?: unknown): void {
  resolveProjectDir(projectsRoot, projectId, metadata);
}

async function readVersionManifestState(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  metadata?: unknown,
): Promise<VersionManifestState> {
  try {
    const raw = await readFile(path.join(versionRootFor(projectsRoot, projectId, fileName, metadata), VERSION_MANIFEST), 'utf8');
    return normalizeManifestState(JSON.parse(raw) as unknown, fileName);
  } catch (err) {
    if (errorCode(err) === 'ENOENT') return { entries: [], currentVersionId: null };
    throw err;
  }
}

async function writeVersionManifest(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  entries: VersionEntry[],
  options: { currentVersionId: string | null; deletedAt?: number },
  metadata?: unknown,
): Promise<void> {
  const root = versionRootFor(projectsRoot, projectId, fileName, metadata);
  await mkdir(root, { recursive: true });
  const manifest: {
    schemaVersion: number;
    fileName: string;
    currentVersionId: string | null;
    entries: VersionEntry[];
    deletedAt?: number;
  } = {
    schemaVersion: 2,
    fileName,
    currentVersionId: options.currentVersionId,
    entries,
  };
  if (typeof options.deletedAt === 'number' && Number.isFinite(options.deletedAt)) {
    manifest.deletedAt = options.deletedAt;
  }
  // 正文先落盘，清单最后原子替换，失败不会留下半份版本。
  const manifestPath = path.join(root, VERSION_MANIFEST);
  const tempPath = `${manifestPath}.${randomUUID()}.tmp`;
  await writeFile(tempPath, JSON.stringify(manifest, null, 2));
  await rename(tempPath, manifestPath);
}

function prdContentPath(version: number, id: string): string {
  return `${String(version).padStart(4, '0')}-${id}.prd.json`;
}

// 读写共用契约解析：剥掉客户端夹带的 html，校验条款编号、状态与流程引用。
function parsePrdForStorage(value: unknown, html: string): ProjectPrd {
  try {
    return parseProjectPrd(value, html);
  } catch (err) {
    throw codedError(err instanceof Error ? err.message : 'invalid oneprd', 'EINVAL');
  }
}

// 落盘前统一读写口径：契约解析 + 人工写入不带 runId。
function prdForSnapshot(options: CreateProjectFileVersionOptions, html: string): ProjectPrd {
  const prd = parsePrdForStorage(options.oneprd, html);
  const source = inferVersionSource(options.source, options.promptSource, options.restoreFromVersionId);
  if (source === 'manual' || source === 'sync') delete prd.runId;
  return prd;
}

async function readPrdText(
  projectsRoot: string,
  projectId: string,
  root: string,
  ref: { contentPath: string; digest: string },
): Promise<string> {
  const snapshot = readSnapshot(projectsRoot, projectId, ref.digest);
  if (snapshot && projectFileVersionContentDigest(snapshot) === ref.digest) return snapshot;
  let text: string;
  try {
    text = await readFile(path.join(root, ref.contentPath), 'utf8');
  } catch (err) {
    if (errorCode(err) === 'ENOENT') throw codedError('version oneprd data is missing', 'ECORRUPT');
    throw err;
  }
  if (projectFileVersionContentDigest(text) !== ref.digest) {
    throw codedError('version oneprd data is corrupt', 'ECORRUPT');
  }
  writeSnapshot(projectsRoot, projectId, ref.digest, text);
  return text;
}

async function readPrdRef(
  projectsRoot: string,
  projectId: string,
  root: string,
  ref: { contentPath: string; digest: string },
  html: string,
): Promise<ProjectPrd> {
  const text = await readPrdText(projectsRoot, projectId, root, ref);
  try {
    return parseProjectPrd(JSON.parse(text), html);
  } catch {
    throw codedError('version oneprd data is corrupt', 'ECORRUPT');
  }
}

// 只与基线版本及锁内重读的工作文件比较，绝不拿新 HTML 去对旧摘要。
function assertPrdBaseCurrent(
  state: VersionManifestState,
  source: VersionSource,
  base: PrdBase | undefined,
  content: string,
): void {
  if (base === undefined) return;
  if (
    !base || typeof base !== 'object'
    || (base.versionId !== null && (typeof base.versionId !== 'string' || !VERSION_ID_RE.test(base.versionId)))
    || typeof base.digest !== 'string' || !CONTENT_DIGEST_RE.test(base.digest)
  ) {
    throw codedError('invalid oneprd base', 'EINVAL');
  }
  if ((base.versionId ?? null) !== (state.currentVersionId ?? null)) {
    throw codedError('oneprd base version is stale', 'ECONFLICT');
  }
  if (base.versionId) {
    const entry = state.entries.find((candidate) => candidate.id === base.versionId);
    if (!entry) throw codedError('oneprd base version is stale', 'ECONFLICT');
    if (entry.contentDigest && entry.contentDigest !== base.digest) {
      throw codedError('oneprd base content changed', 'ECONFLICT');
    }
  }
  if (
    (source === 'manual' || source === 'sync')
    && projectFileVersionContentDigest(content) !== base.digest
  ) {
    throw codedError('file changed since oneprd base', 'ECONFLICT');
  }
}


function publicVersion(entry: VersionEntry, currentId: string | null): ProjectFileVersion {
  const version: ProjectFileVersion = {
    id: entry.id,
    fileName: entry.fileName,
    version: entry.version,
    label: entry.label,
    createdAt: entry.createdAt,
    source: entry.source,
    prompt: entry.prompt,
    size: entry.size,
    mime: entry.mime,
    kind: entry.kind,
    current: currentId === entry.id,
  };
  if (entry.promptSource) version.promptSource = entry.promptSource;
  if (entry.restoreFromVersionId) version.restoreFromVersionId = entry.restoreFromVersionId;
  if (entry.contentDigest) version.contentDigest = entry.contentDigest;
  if (entry.parentVersionId) version.parentVersionId = entry.parentVersionId;
  if (entry.origin) version.origin = entry.origin;
  return version;
}

function nextLabel(version: number, restoredFrom?: VersionEntry | null): string {
  if (!restoredFrom) return `Version ${version}`;
  return Number.isFinite(restoredFrom.version)
    ? `Version ${version} · restored from v${restoredFrom.version}`
    : `Version ${version}`;
}

function validateUserFileName(fileName: string): string {
  const safeName = validateProjectPath(fileName);
  if (isProjectFileVersionPath(safeName)) {
    throw codedError('file not found', 'ENOENT');
  }
  return safeName;
}

export function isProjectFileVersionPath(raw: unknown): boolean {
  const value = String(raw ?? '').replace(/\\/g, '/');
  return value.split('/').filter(Boolean).includes(VERSION_ROOT);
}

export async function listProjectFileVersions(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  metadata?: unknown,
): Promise<ProjectFileVersion[]> {
  const safeName = validateUserFileName(fileName);
  assertProjectAvailable(projectsRoot, projectId, metadata);
  const state = await readVersionManifestState(projectsRoot, projectId, safeName, metadata);
  return state.entries.map((entry) => publicVersion(entry, state.currentVersionId));
}

export async function readProjectFileVersion(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  versionId: string,
  metadata?: unknown,
): Promise<{ version: ProjectFileVersion; content: string; oneprd?: ProjectPrd }> {
  const safeName = validateUserFileName(fileName);
  const safeVersionId = String(versionId || '').trim();
  if (!safeVersionId || !VERSION_ID_RE.test(safeVersionId)) {
    throw codedError('version id required', 'EINVAL');
  }
  assertProjectAvailable(projectsRoot, projectId, metadata);
  const root = versionRootFor(projectsRoot, projectId, safeName, metadata);
  const state = await readVersionManifestState(projectsRoot, projectId, safeName, metadata);
  const entry = state.entries.find((item) => item.id === safeVersionId);
  if (!entry) {
    throw codedError('version not found', 'ENOENT');
  }
  const content = await readFile(path.join(root, entry.contentPath), 'utf8');
  const result: { version: ProjectFileVersion; content: string; oneprd?: ProjectPrd } = {
    version: publicVersion(entry, state.currentVersionId),
    content,
  };
  if (entry.prd) {
    result.oneprd = await readPrdRef(projectsRoot, projectId, root, entry.prd, content);
  }
  return result;
}

export async function createProjectFileVersion(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  content: string,
  options: CreateProjectFileVersionOptions = {},
  metadata?: unknown,
): Promise<ProjectFileVersion> {
  const safeName = validateUserFileName(fileName);
  assertProjectAvailable(projectsRoot, projectId, metadata);
  return withVersionFileLock(projectsRoot, projectId, safeName, () =>
    createProjectFileVersionUnlocked(projectsRoot, projectId, safeName, content, options, metadata),
  );
}

async function createProjectFileVersionUnlocked(
  projectsRoot: string,
  projectId: string,
  safeName: string,
  content: string,
  options: CreateProjectFileVersionOptions,
  metadata?: unknown,
): Promise<ProjectFileVersion> {
  const root = versionRootFor(projectsRoot, projectId, safeName, metadata);
  await mkdir(root, { recursive: true });
  const state = await readVersionManifestState(projectsRoot, projectId, safeName, metadata);
  const preserveDeletedHistory =
    typeof options.restoreFromVersionId === 'string' &&
    state.entries.some((entry) => entry.id === options.restoreFromVersionId);
  let entries = state.entries;
  let priorCurrentVersionId = state.currentVersionId;
  if (state.deletedAt && !preserveDeletedHistory) {
    await rm(root, { recursive: true, force: true });
    await mkdir(root, { recursive: true });
    entries = [];
    priorCurrentVersionId = null;
  }
  const restoredFrom = typeof options.restoreFromVersionId === 'string'
    ? entries.find((entry) => entry.id === options.restoreFromVersionId) ?? null
    : null;
  const requestedParentVersionId = normalizeVersionId(options.parentVersionId);
  const explicitCurrentParent = requestedParentVersionId && requestedParentVersionId === priorCurrentVersionId
    ? entries.find((entry) => entry.id === requestedParentVersionId) ?? null
    : null;
  const now = Date.now();
  const version = entries.reduce((max, entry) => Math.max(max, Number(entry.version) || 0), 0) + 1;
  const id = randomUUID();
  const contentPath = `${String(version).padStart(4, '0')}-${id}.html`;
  const text = String(content ?? '');
  const source = inferVersionSource(options.source, options.promptSource, options.restoreFromVersionId);
  if (options.oneprd !== undefined && options.prdBase === undefined && source !== 'restore') {
    throw codedError('oneprd requires prdBase', 'EINVAL');
  }
  assertPrdBaseCurrent({ entries, currentVersionId: priorCurrentVersionId }, source, options.prdBase, text);
  const currentBefore = priorCurrentVersionId
    ? entries.find((entry) => entry.id === priorCurrentVersionId) ?? null
    : null;
  const inheritFrom = source === 'restore' ? restoredFrom : currentBefore;
  let oneprd: ProjectPrd | undefined;
  if (options.oneprd !== undefined) {
    oneprd = prdForSnapshot(options, text);
  } else if (inheritFrom?.prd) {
    const inherited = JSON.parse(await readPrdText(projectsRoot, projectId, root, inheritFrom.prd)) as ProjectPrd;
    if (source === 'restore') {
      oneprd = inherited;
    } else {
      // 源码变更沿用规则但清掉 runId，避免下一次 AI 运行按旧 runId 误判去重。
      const carried: ProjectPrd = { ...inherited, pending: true };
      delete carried.runId;
      oneprd = carried;
    }
  }
  const entry: VersionEntry = {
    id,
    fileName: safeName,
    version,
    label: typeof options.label === 'string' && options.label.trim()
      ? options.label.trim()
      : nextLabel(version, restoredFrom),
    createdAt: now,
    source,
    prompt: normalizePrompt(options.prompt),
    size: Buffer.byteLength(text),
    mime: mimeFor(safeName),
    kind: kindFor(safeName) as ProjectFileKind,
    contentPath,
    contentDigest: projectFileVersionContentDigest(text),
  };
  if (options.promptSource) entry.promptSource = options.promptSource;
  if (typeof options.restoreFromVersionId === 'string' && VERSION_ID_RE.test(options.restoreFromVersionId)) {
    entry.restoreFromVersionId = options.restoreFromVersionId;
  }
  if (source === 'restore' && restoredFrom?.contentDigest) {
    entry.parentVersionId = restoredFrom.id;
    if (restoredFrom.origin) entry.origin = restoredFrom.origin;
  } else if (source === 'manual' && explicitCurrentParent?.contentDigest) {
    entry.parentVersionId = explicitCurrentParent.id;
    if (explicitCurrentParent.origin) entry.origin = explicitCurrentParent.origin;
  } else if (source === 'ai') {
    const origin = normalizeArtifactOrigin(options.origin);
    if (origin) entry.origin = origin;
  }
  if (oneprd) {
    const prdText = JSON.stringify(oneprd);
    const prdPath = prdContentPath(version, id);
    await writeFile(path.join(root, prdPath), prdText);
    entry.prd = { contentPath: prdPath, digest: projectFileVersionContentDigest(prdText) };
    writeSnapshot(projectsRoot, projectId, entry.prd.digest, prdText);
  }
  await writeFile(path.join(root, contentPath), text);
  const nextEntries = [...entries, entry];
  await writeVersionManifest(projectsRoot, projectId, safeName, nextEntries, {
    currentVersionId: id,
  }, metadata);
  return publicVersion(entry, id);
}

export async function markProjectFileVersionStoreDeleted(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  metadata?: unknown,
): Promise<void> {
  const safeName = validateUserFileName(fileName);
  if (!/\.html?$/i.test(safeName)) return;
  assertProjectAvailable(projectsRoot, projectId, metadata);
  await withVersionFileLock(projectsRoot, projectId, safeName, async () => {
    const state = await readVersionManifestState(projectsRoot, projectId, safeName, metadata);
    if (state.entries.length === 0) return;
    await writeVersionManifest(projectsRoot, projectId, safeName, state.entries, {
      currentVersionId: state.currentVersionId,
      deletedAt: Date.now(),
    }, metadata);
  });
}

export async function renameProjectFileVersionStore(
  projectsRoot: string,
  projectId: string,
  fromName: string,
  toName: string,
  metadata?: unknown,
): Promise<void> {
  const safeFrom = validateUserFileName(fromName);
  const safeTo = validateUserFileName(toName);
  if (safeFrom === safeTo) return;
  if (!/\.html?$/i.test(safeFrom) || !/\.html?$/i.test(safeTo)) return;

  assertProjectAvailable(projectsRoot, projectId, metadata);
  await withVersionFileLocks(projectsRoot, projectId, [safeFrom, safeTo], async () => {
    const oldRoot = versionRootFor(projectsRoot, projectId, safeFrom, metadata);
    const newRoot = versionRootFor(projectsRoot, projectId, safeTo, metadata);
    try {
      await stat(oldRoot);
    } catch (err) {
      if (errorCode(err) === 'ENOENT') return;
      throw err;
    }

    const fromState = await readVersionManifestState(projectsRoot, projectId, safeFrom, metadata);
    if (fromState.deletedAt) {
      await rm(oldRoot, { recursive: true, force: true });
      const toState = await readVersionManifestState(projectsRoot, projectId, safeTo, metadata);
      if (toState.deletedAt) {
        await rm(newRoot, { recursive: true, force: true });
      }
      return;
    }

    const renamedEntries = fromState.entries.map((entry) => ({ ...entry, fileName: safeTo }));

    try {
      await rename(oldRoot, newRoot);
      await writeVersionManifest(projectsRoot, projectId, safeTo, renamedEntries, {
        currentVersionId: fromState.currentVersionId,
      }, metadata);
      return;
    } catch (err) {
      if (!isExistingTargetError(err)) throw err;
    }

    const existingState = await readVersionManifestState(projectsRoot, projectId, safeTo, metadata);
    if (existingState.deletedAt) {
      await rm(newRoot, { recursive: true, force: true });
      await rename(oldRoot, newRoot);
      await writeVersionManifest(projectsRoot, projectId, safeTo, renamedEntries, {
        currentVersionId: fromState.currentVersionId,
      }, metadata);
      return;
    }

    await mkdir(newRoot, { recursive: true });
    const existingEntries = existingState.entries;
    const existingIds = new Set(existingEntries.map((entry) => entry.id));
    for (const entry of renamedEntries) {
      if (existingIds.has(entry.id)) continue;
      try {
        await rename(path.join(oldRoot, entry.contentPath), path.join(newRoot, entry.contentPath));
        if (entry.prd) {
          await rename(path.join(oldRoot, entry.prd.contentPath), path.join(newRoot, entry.prd.contentPath));
        }
      } catch (err) {
        if (errorCode(err) !== 'ENOENT' && errorCode(err) !== 'EEXIST') throw err;
      }
    }
    await writeVersionManifest(
      projectsRoot,
      projectId,
      safeTo,
      [
        ...existingEntries,
        ...renamedEntries.filter((entry) => !existingIds.has(entry.id)),
      ],
      {
        currentVersionId: fromState.currentVersionId ?? existingState.currentVersionId,
      },
    );
    await rm(oldRoot, { recursive: true, force: true });
  });
}

export async function ensureCurrentProjectFileVersion(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  content: string,
  options: CreateProjectFileVersionOptions = {},
  metadata?: unknown,
): Promise<ProjectFileVersion | null> {
  const safeName = validateUserFileName(fileName);
  if (!/\.html?$/i.test(safeName)) return null;
  assertProjectAvailable(projectsRoot, projectId, metadata);
  return withVersionFileLock(projectsRoot, projectId, safeName, () =>
    ensureCurrentProjectFileVersionUnlocked(projectsRoot, projectId, safeName, content, options, metadata),
  );
}

async function ensureCurrentProjectFileVersionUnlocked(
  projectsRoot: string,
  projectId: string,
  safeName: string,
  content: string,
  options: CreateProjectFileVersionOptions,
  metadata?: unknown,
): Promise<ProjectFileVersion | null> {
  if (!/\.html?$/i.test(safeName)) return null;
  const text = String(content ?? '');
  const nextPrdDigest = options.oneprd === undefined
    ? null
    : projectFileVersionContentDigest(JSON.stringify(prdForSnapshot(options, text)));
  const state = await readVersionManifestState(projectsRoot, projectId, safeName, metadata);
  if (!state.deletedAt) {
    const current = state.currentVersionId
      ? state.entries.find((entry) => entry.id === state.currentVersionId)
      : null;
    if (current?.contentPath) {
      try {
        const prior = await readFile(path.join(versionRootFor(projectsRoot, projectId, safeName, metadata), current.contentPath), 'utf8');
        if (prior === text) {
          const source = inferVersionSource(
            options.source,
            options.promptSource,
            options.restoreFromVersionId,
          );
          if (
            (source !== 'ai'
              || artifactOriginsEqual(
                current.origin,
                normalizeArtifactOrigin(options.origin),
              ))
            && (nextPrdDigest === null || nextPrdDigest === current.prd?.digest)
          ) {
            return publicVersion(current, state.currentVersionId);
          }
        }
      } catch (err) {
        if (errorCode(err) !== 'ENOENT') throw err;
      }
    }
  }
  return createProjectFileVersionUnlocked(projectsRoot, projectId, safeName, text, options, metadata);
}

export async function resolveProjectFileVersionContentMatch(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  content: string,
  versionId?: string,
  metadata?: unknown,
): Promise<ProjectFileVersionContentMatch> {
  const safeName = validateUserFileName(fileName);
  if (!/\.html?$/i.test(safeName)) {
    return { status: 'missing_version', version: null };
  }
  assertProjectAvailable(projectsRoot, projectId, metadata);
  return withVersionFileLock(projectsRoot, projectId, safeName, () =>
    resolveProjectFileVersionContentMatchUnlocked(
      projectsRoot,
      projectId,
      safeName,
      content,
      versionId,
    ),
  );
}

async function resolveProjectFileVersionContentMatchUnlocked(
  projectsRoot: string,
  projectId: string,
  safeName: string,
  content: string,
  versionId?: string,
  metadata?: unknown,
): Promise<ProjectFileVersionContentMatch> {
  const state = await readVersionManifestState(projectsRoot, projectId, safeName, metadata);
  const requestedVersionId = versionId === undefined
    ? state.currentVersionId
    : normalizeVersionId(versionId);
  if (!requestedVersionId) return { status: 'missing_version', version: null };
  const entry = state.entries.find((candidate) => candidate.id === requestedVersionId);
  if (!entry) return { status: 'missing_version', version: null };
  const version = publicVersion(entry, state.currentVersionId);
  if (!entry.contentDigest) return { status: 'unknown', version };
  return {
    status: projectFileVersionContentDigest(content) === entry.contentDigest
      ? 'matched'
      : 'digest_mismatch',
    version,
  };
}

export async function getProjectFileVersionRootStats(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  metadata?: unknown,
): Promise<{ root: string; entries: string[]; mtime: number }> {
  const safeName = validateUserFileName(fileName);
  assertProjectAvailable(projectsRoot, projectId, metadata);
  const root = versionRootFor(projectsRoot, projectId, safeName, metadata);
  const entries = await readdir(root).catch(() => []);
  const st = await stat(root).catch(() => null);
  return { root, entries, mtime: st?.mtimeMs ?? 0 };
}

export async function getProjectFilePrdBase(
  projectsRoot: string,
  projectId: string,
  fileName: string,
  workingContent: string | null,
  metadata?: unknown,
): Promise<PrdBase> {
  const safeName = validateUserFileName(fileName);
  assertProjectAvailable(projectsRoot, projectId, metadata);
  return withVersionFileLock(projectsRoot, projectId, safeName, async () => {
    const state = await readVersionManifestState(projectsRoot, projectId, safeName, metadata);
    const entry = state.deletedAt || !state.currentVersionId
      ? null
      : state.entries.find((item) => item.id === state.currentVersionId) ?? null;
    if (!entry) {
      return {
        versionId: null,
        digest: projectFileVersionContentDigest(typeof workingContent === 'string' ? workingContent : ''),
      };
    }
    if (entry.contentDigest) {
      return { versionId: entry.id, digest: entry.contentDigest };
    }
    const content = await readFile(
      path.join(versionRootFor(projectsRoot, projectId, safeName, metadata), entry.contentPath),
      'utf8',
    );
    return { versionId: entry.id, digest: projectFileVersionContentDigest(content) };
  });
}
