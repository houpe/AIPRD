// Studio 设计存储：一个设计一个目录，一个版本一个快照。
// 布局：<root>/<uuid>/design.json       清单（提交点，只有它能宣告新版本）
//       <root>/<uuid>/versions/<n>.json 版本快照
//       <root>/<uuid>/index.html        最新版本原型（方便直接打开）
//       <root>/<uuid>/requirements.json 最新版本规则（不含 html）
// 移植自 open-codesign 的 aiprd-storage（MIT），去掉了 Electron userData 与旧单文件格式。

import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readdir, readFile, rename } from 'node:fs/promises';
import path from 'node:path';
import {
  parseStudioBundle,
  parseStudioRevision,
  StudioError,
  type StudioBundle,
  type StudioDesign,
  type StudioDesignItem,
  type StudioRevision,
} from '@open-design/contracts/studio';

const SCHEMA_VERSION = 1;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const LIMITS = { fileBytes: 8 * 1024 * 1024, versions: 500, text: 20_000 };
const MANIFEST = 'design.json';
const VERSIONS = 'versions';
const HTML = 'index.html';
const REQUIREMENTS = 'requirements.json';

type VersionMeta = Pick<StudioRevision, 'at' | 'prompt' | 'summary' | 'pending'>;
type Manifest = {
  schemaVersion: number;
  id: string;
  title: string;
  at: number;
  versions: VersionMeta[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(reason: string, code: 'BAD_INPUT' | 'NOT_FOUND' | 'CONFLICT' = 'BAD_INPUT'): never {
  throw new StudioError(reason, code);
}

function designDir(root: string, id: string): string {
  if (!UUID.test(id)) fail(`invalid design id ${id}`);
  return path.join(root, id);
}

function versionPath(root: string, id: string, index: number): string {
  return path.join(designDir(root, id), VERSIONS, `${index}.json`);
}

// 符号链接的工作区或版本目录会让写入落到 root 之外。
async function realDir(dir: string, id: string): Promise<boolean> {
  const info = await lstat(dir).catch(() => null);
  if (info?.isSymbolicLink()) fail(`corrupt design file: ${id} (symlink rejected)`);
  if (info && !info.isDirectory()) fail(`corrupt design file: ${id} (not a directory)`);
  return info !== null;
}

async function readJson(file: string, tag: string): Promise<unknown> {
  const info = await lstat(file).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') fail(`design not found: ${tag}`, 'NOT_FOUND');
    throw error;
  });
  if (info.isSymbolicLink()) fail(`corrupt design file: ${tag} (symlink rejected)`);
  if (!info.isFile() || info.size > LIMITS.fileBytes) fail(`corrupt design file: ${tag} (size limit)`);
  try {
    return JSON.parse(await readFile(file, 'utf8'));
  } catch {
    fail(`corrupt design file: ${tag}`);
  }
}

function parseManifest(raw: unknown, tag: string): Manifest {
  if (!isRecord(raw)) fail(`corrupt design file: ${tag}`);
  if (raw['schemaVersion'] !== SCHEMA_VERSION) fail(`corrupt design file: ${tag} (schemaVersion)`);
  if (raw['id'] !== tag) fail(`corrupt design file: ${tag} (id mismatch)`);
  if (typeof raw['title'] !== 'string' || typeof raw['at'] !== 'number') {
    fail(`corrupt design file: ${tag} (meta)`);
  }
  if (!Array.isArray(raw['versions']) || raw['versions'].length === 0) {
    fail(`corrupt design file: ${tag} (versions)`);
  }
  const versions = raw['versions'].map((item) => {
    if (!isRecord(item)) fail(`corrupt design file: ${tag} (versions)`);
    return {
      at: Number(item['at']),
      prompt: String(item['prompt'] ?? ''),
      summary: String(item['summary'] ?? ''),
      pending: item['pending'] === true,
    };
  });
  return { schemaVersion: SCHEMA_VERSION, id: tag, title: raw['title'], at: raw['at'], versions };
}

async function readManifest(root: string, id: string): Promise<Manifest | null> {
  await realDir(designDir(root, id), id);
  const raw = await readJson(path.join(designDir(root, id), MANIFEST), id).catch((error: Error) => {
    if (error instanceof StudioError && error.code === 'NOT_FOUND') return null;
    throw error;
  });
  return raw === null ? null : parseManifest(raw, id);
}

function stripHtml(bundle: StudioBundle): Omit<StudioBundle, 'html'> {
  const { html: _html, ...rest } = bundle;
  return rest;
}

export async function readDesign(root: string, id: string): Promise<StudioDesign> {
  const manifest = await readManifest(root, id);
  if (!manifest) fail(`design not found: ${id}`, 'NOT_FOUND');
  await realDir(path.join(designDir(root, id), VERSIONS), id);
  const versions = await Promise.all(
    manifest.versions.map(async (meta, index) => {
      const raw = await readJson(versionPath(root, id, index), id);
      try {
        return { ...parseStudioRevision(raw), at: meta.at };
      } catch (error) {
        if (error instanceof StudioError) fail(`corrupt design file: ${id} (revision)`);
        throw error;
      }
    }),
  );
  return { id, versions };
}

async function writeAtomic(file: string, data: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const existing = await lstat(file).catch(() => null);
  if (existing?.isSymbolicLink()) {
    fail(`refuse to write through a symlink: ${path.basename(path.dirname(file))}`);
  }
  const temp = `${file}.${randomUUID()}.tmp`;
  const handle = await open(temp, 'wx', 0o600);
  try {
    await handle.writeFile(data, 'utf8');
    await handle.sync(); // 崩溃发生在 rename 之后也不丢内容。
  } finally {
    await handle.close();
  }
  await rename(temp, file);
}

// 读不回来的文件等于写坏了，写入前先挡住。
function guarded(body: string): string {
  if (Buffer.byteLength(body) > LIMITS.fileBytes) fail('design too large');
  return body;
}

function serializedVersion(revision: StudioRevision): string {
  return guarded(JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...revision }, null, 2));
}

export type SaveStudioInput = {
  id: string | null;
  expected: number;
  revision: unknown;
};

/** 追加一个版本。expected 必须等于磁盘上的版本数，否则 409（乐观并发）。 */
export async function saveDesign(root: string, input: SaveStudioInput): Promise<StudioDesign> {
  const revision = parseStudioRevision(input.revision);
  const id = input.id ?? randomUUID();
  const dir = designDir(root, id);
  await realDir(dir, id);
  await realDir(path.join(dir, VERSIONS), id);

  const existing = await readManifest(root, id);
  const known = existing?.versions.length ?? 0;
  if (known !== input.expected) {
    fail(`version conflict: expected ${input.expected}, found ${known}`, 'CONFLICT');
  }
  if (known >= LIMITS.versions) fail(`design has more than ${LIMITS.versions} versions`);

  const versions = existing
    ? [...(await readDesign(root, id)).versions, revision]
    : [revision];

  const manifest: Manifest = {
    schemaVersion: SCHEMA_VERSION,
    id,
    title: revision.bundle.title,
    at: revision.at,
    versions: versions.map(({ at, prompt, summary, pending }) => ({
      at,
      prompt,
      summary,
      pending,
    })),
  };

  const htmlPath = path.join(dir, HTML);
  const requirementsPath = path.join(dir, REQUIREMENTS);
  // 只序列化新快照：旧版本已经在盘上。
  await writeAtomic(versionPath(root, id, known), serializedVersion(revision));
  try {
    await writeAtomic(htmlPath, guarded(revision.bundle.html));
    await writeAtomic(
      requirementsPath,
      guarded(
        JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...stripHtml(revision.bundle) }, null, 2),
      ),
    );
    // 清单是提交点：读者只有在快照落盘之后才看得到新版本。
    await writeAtomic(path.join(dir, MANIFEST), guarded(JSON.stringify(manifest, null, 2)));
  } catch (error) {
    const committed = versions[known - 1];
    if (committed) {
      await writeAtomic(htmlPath, committed.bundle.html).catch(() => undefined);
      await writeAtomic(
        requirementsPath,
        guarded(
          JSON.stringify({ schemaVersion: SCHEMA_VERSION, ...stripHtml(committed.bundle) }, null, 2),
        ),
      ).catch(() => undefined);
    }
    throw error;
  }

  return { id, versions };
}

export async function listDesigns(root: string): Promise<StudioDesignItem[]> {
  const names = await readdir(root).catch(() => [] as string[]);
  const items: StudioDesignItem[] = [];
  for (const name of names) {
    if (!UUID.test(name)) continue;
    try {
      const manifest = await readManifest(root, name);
      if (!manifest) continue;
      items.push({
        id: name,
        title: manifest.title,
        at: manifest.at,
        count: manifest.versions.length,
      });
    } catch {
      // 坏目录直接跳过，绝不就地改写。
    }
  }
  return items.sort((a, b) => b.at - a.at);
}

export { LIMITS as STUDIO_STORAGE_LIMITS, parseStudioBundle };
