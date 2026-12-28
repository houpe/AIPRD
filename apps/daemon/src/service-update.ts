import { createHash, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { lstat, mkdir, readFile, realpath, rename, rm, symlink } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import {
  DEFAULT_SERVICE_UPDATE_METADATA_URL,
  type ServiceUpdateArtifact,
  type ServiceUpdateFeedMetadata,
  type ServiceUpdatePhase,
  type ServiceUpdateStatus,
} from '@open-design/contracts';
import { x as extractTar } from 'tar';

/**
 * Browser-service self-update engine.
 *
 * Runs inside the daemon only when `OD_SERVICE_MODE=1` and `OD_SERVICE_HOME` is
 * set. Owns checking the release feed, downloading + sha256-verifying the
 * service tarball, safe-extracting it into `<serviceHome>/versions/<version>`,
 * and atomically swapping the `current` / `previous` symlinks. Process restart
 * itself is delegated to the external supervisor via `scheduleExit`: the daemon
 * only exits after the HTTP response has been delivered.
 *
 * On-disk invariants:
 * - `<serviceHome>/versions/<version>/release.json` carries `{ version }`.
 * - `current` and `previous` are symlinks whose real targets MUST resolve inside
 *   `<serviceHome>/versions/` — never outside it.
 * - `attempt.json` is owned exclusively by the supervisor, never written here.
 */

const SAFE_VERSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const SHA256_RE = /^[0-9a-fA-F]{64}$/;
const REQUIRED_VERSION_FILES = [
  'release.json',
  'app/apps/daemon/bin/od.mjs',
  'app/apps/web/out/index.html',
  'node/bin/node',
] as const;

export type ServiceUpdaterDeps = {
  enabled: boolean;
  serviceHome: string | null;
  getCurrentVersion: () => string | Promise<string>;
  metadataUrl?: string;
  fetchImpl?: typeof fetch;
  scheduleExit?: (delayMs: number) => void;
};

export type ServiceUpdater = {
  status(): Promise<ServiceUpdateStatus>;
  check(): Promise<ServiceUpdateStatus>;
  download(): Promise<ServiceUpdateStatus>;
  apply(): Promise<ServiceUpdateStatus>;
  rollback(): Promise<ServiceUpdateStatus>;
};

export function isAllowedServiceDownloadUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.username || parsed.password) return false;
    if (parsed.protocol === 'https:') return true;
    if (parsed.protocol !== 'http:') return false;
    return ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  } catch {
    return false;
  }
}

export function assertAllowedServiceDownloadUrl(rawUrl: string): string {
  if (!isAllowedServiceDownloadUrl(rawUrl)) {
    throw new Error(`service download URL is not allowed (https required outside loopback): ${rawUrl}`);
  }
  return new URL(rawUrl).href;
}

export function isSafeVersionSegment(version: string): boolean {
  return SAFE_VERSION_RE.test(version) && !version.includes('..');
}

export function isSafeServiceArchivePath(entryPath: string): boolean {
  if (!entryPath || entryPath.includes('\0') || entryPath.startsWith('/') || entryPath.startsWith('\\')) {
    return false;
  }
  if (/^[A-Za-z]:/.test(entryPath)) return false;
  const segments = entryPath.replace(/\\/g, '/').split('/');
  return !segments.some((segment) => segment === '..');
}

/**
 * A symlink target must be relative to the link's own directory and never climb
 * above the archive root. This keeps legitimate `node_modules/.bin/*` links
 * working while rejecting absolute or `../../` escaping links.
 */
export function isSafeServiceLinkTarget(entryPath: string, linkpath: string): boolean {
  if (!linkpath || linkpath.includes('\0')) return false;
  if (linkpath.startsWith('/') || linkpath.startsWith('\\') || /^[A-Za-z]:/.test(linkpath)) return false;
  const dir = path.posix.dirname(entryPath.replace(/\\/g, '/'));
  const stack = dir.split('/').filter((part) => part !== '' && part !== '.');
  for (const part of linkpath.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return false;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.length > 0;
}

export type ServiceArchiveEntryLike = { type?: string; linkpath?: string };

export function evaluateServiceArchiveEntry(
  entryPath: string,
  entry: ServiceArchiveEntryLike,
): { ok: true } | { ok: false; reason: string } {
  if (!isSafeServiceArchivePath(entryPath)) {
    return { ok: false, reason: `unsafe archive path: ${entryPath}` };
  }
  const type = entry.type;
  if (type === 'SymbolicLink') {
    const linkpath = entry.linkpath ?? '';
    if (!isSafeServiceLinkTarget(entryPath, linkpath)) {
      return { ok: false, reason: `unsafe symlink target for ${entryPath} -> ${linkpath}` };
    }
    return { ok: true };
  }
  if (type === 'Link') {
    // npm link/cached binary steps (e.g. esbuild/bin/esbuild) emit internal hardlinks.
    // Allow only hardlinks whose target stays inside the archive root.
    const linkpath = entry.linkpath ?? '';
    if (!isSafeServiceLinkTarget(entryPath, linkpath)) {
      return { ok: false, reason: `unsafe hard link target for ${entryPath} -> ${linkpath}` };
    }
    return { ok: true };
  }
  if (type && !['File', 'OldFile', 'Directory', 'GNUDumpDir', 'ContinousFile', 'ExtendedHeader', 'NextFileHasLongPath', 'NextFileHasLongLinkpath'].includes(type)) {
    return { ok: false, reason: `unsupported entry type "${type}" for ${entryPath}` };
  }
  return { ok: true };
}

function parseComparableVersion(value: string): { tuple: [number, number, number]; serial: number; raw: string } | null {
  const cleaned = value.trim().replace(/^v/i, '').split('+', 1)[0] ?? '';
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-(?:onedesign|e2e)\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/.exec(cleaned);
  if (!match) return null;
  return {
    tuple: [Number(match[1]), Number(match[2]), Number(match[3])],
    serial: match[4] != null ? Number(match[4]) : 0,
    raw: match[5] ?? '',
  };
}

/** Compare x.y.z-onedesign.N and x.y.z versions with desktop `feed.ts` ordering semantics. */
export function compareServiceVersions(a: string, b: string): number {
  const left = parseComparableVersion(a);
  const right = parseComparableVersion(b);
  if (left != null && right != null) {
    for (let i = 0; i < 3; i += 1) {
      const diff = (left.tuple[i] ?? 0) - (right.tuple[i] ?? 0);
      if (diff !== 0) return Math.sign(diff);
    }
    if (left.serial !== right.serial) return Math.sign(left.serial - right.serial);
    if (left.raw === right.raw) return 0;
    return left.raw < right.raw ? -1 : 1;
  }
  return a === b ? 0 : a < b ? -1 : 1;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function parseServiceUpdateMetadata(input: unknown): ServiceUpdateFeedMetadata {
  if (!isRecord(input)) throw new Error('service metadata must be a JSON object');
  const releaseVersion = typeof input.releaseVersion === 'string' ? input.releaseVersion.trim() : '';
  if (!releaseVersion || !isSafeVersionSegment(releaseVersion)) {
    throw new Error('service metadata is missing a valid releaseVersion');
  }
  if (input.version !== 1) throw new Error('unsupported service metadata schema version');
  const service = input.service;
  if (!isRecord(service)) throw new Error('service metadata is missing the service artifact');
  const name = typeof service.name === 'string' ? service.name.trim() : '';
  const url = typeof service.url === 'string' ? service.url.trim() : '';
  const sha256 = typeof service.sha256 === 'string' ? service.sha256.trim().toLowerCase() : '';
  if (!name || !isSafeVersionSegment(name.replace(/\.(tar\.gz|tgz)$/, ''))) {
    throw new Error('service artifact has an invalid name');
  }
  assertAllowedServiceDownloadUrl(url);
  if (!SHA256_RE.test(sha256)) throw new Error('service artifact sha256 is missing or invalid');
  const size = typeof service.size === 'number' && Number.isFinite(service.size) && service.size > 0
    ? Math.floor(service.size)
    : undefined;
  const artifact: ServiceUpdateArtifact = { name, url, sha256, ...(size == null ? {} : { size }) };
  return {
    version: 1,
    releaseVersion,
    ...(typeof input.channel === 'string' ? { channel: input.channel } : {}),
    ...(typeof input.publishedAt === 'string' ? { publishedAt: input.publishedAt } : {}),
    service: artifact,
  };
}

function isSubpath(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

export async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  await pipeline(createReadStream(filePath), async function* (source) {
    for await (const chunk of source) {
      hash.update(chunk as Buffer);
      yield;
    }
  });
  return hash.digest('hex');
}

async function realpathOrNull(target: string): Promise<string | null> {
  try {
    return await realpath(target);
  } catch {
    return null;
  }
}

/**
 * A version directory is installable only when all required entry files exist as
 * plain regular files (no symlinks) and `release.json.version` matches.
 */
export async function isCompleteServiceVersionDir(dir: string, expectedVersion?: string): Promise<boolean> {
  try {
    const raw = JSON.parse(await readFile(path.join(dir, 'release.json'), 'utf8')) as unknown;
    if (!isRecord(raw) || typeof raw.version !== 'string') return false;
    if (expectedVersion != null && raw.version !== expectedVersion) return false;
    for (const rel of REQUIRED_VERSION_FILES) {
      const stat = await lstat(path.join(dir, rel));
      if (!stat.isFile()) return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function replaceSymlinkAtomic(targetPath: string, linkPath: string): Promise<void> {
  const tmpLink = `${linkPath}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  try {
    await symlink(targetPath, tmpLink);
    await rename(tmpLink, linkPath);
  } catch (error) {
    await rm(tmpLink, { force: true }).catch(() => undefined);
    throw error;
  }
}

function defaultScheduleExit(delayMs: number): void {
  const timer = setTimeout(() => process.exit(0), delayMs);
  timer.unref?.();
}

async function streamDownload(
  fetchImpl: typeof fetch,
  url: string,
  partialPath: string,
  fallbackSize: number | undefined,
  onProgress: (received: number, total: number) => void,
): Promise<void> {
  const safeUrl = assertAllowedServiceDownloadUrl(url);
  const response = await fetchImpl(safeUrl, { redirect: 'follow' });
  if (!response.ok) throw new Error(`update package request failed with HTTP ${response.status}`);
  if (response.url) assertAllowedServiceDownloadUrl(response.url);
  if (!response.body) throw new Error('update package response has no body');

  const headerLength = Number(response.headers.get('content-length'));
  const total = Number.isFinite(headerLength) && headerLength > 0 ? headerLength : (fallbackSize ?? 0);
  let received = 0;
  let lastReported = -1;
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      if (total > 0) {
        const percent = Math.min(99, Math.floor((received / total) * 100));
        if (percent !== lastReported) {
          lastReported = percent;
          onProgress(received, total);
        }
      }
      callback(null, chunk);
    },
  });
  const body = Readable.fromWeb(response.body as unknown as import('node:stream/web').ReadableStream<Uint8Array>);
  await pipeline(body, counter, createWriteStream(partialPath, { flags: 'wx' }));
}

export function createServiceUpdater(deps: ServiceUpdaterDeps): ServiceUpdater {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const scheduleExit = deps.scheduleExit ?? defaultScheduleExit;
  const metadataUrl = deps.metadataUrl ?? DEFAULT_SERVICE_UPDATE_METADATA_URL;
  const supported = deps.enabled && typeof deps.serviceHome === 'string' && deps.serviceHome.trim().length > 0;
  const serviceHome = supported ? path.resolve(deps.serviceHome as string) : null;
  const versionsRoot = serviceHome ? path.join(serviceHome, 'versions') : null;
  const currentLink = serviceHome ? path.join(serviceHome, 'current') : null;
  const previousLink = serviceHome ? path.join(serviceHome, 'previous') : null;

  let state: ServiceUpdatePhase = 'idle';
  let error: string | null = null;
  let candidate: ServiceUpdateFeedMetadata | null = null;
  let availableVersion: string | null = null;
  let downloadedVersion: string | null = null;
  let progressPercent: number | null = null;
  let currentVersionCache: string | null = null;
  let inFlight: Promise<ServiceUpdateStatus> | null = null;

  async function currentVersion(): Promise<string> {
    if (currentVersionCache == null) currentVersionCache = await deps.getCurrentVersion();
    return currentVersionCache;
  }

  async function targetDirFor(version: string): Promise<string | null> {
    if (serviceHome == null || versionsRoot == null || !isSafeVersionSegment(version)) return null;
    const dir = path.join(versionsRoot, version);
    return isSubpath(versionsRoot, dir) ? dir : null;
  }

  async function isExtractedVersionReady(version: string): Promise<boolean> {
    const dir = await targetDirFor(version);
    if (dir == null) return false;
    return await isCompleteServiceVersionDir(dir, version);
  }

  async function resolveManagedSymlinkTarget(linkPath: string | null): Promise<string | null> {
    if (linkPath == null || versionsRoot == null) return null;
    const resolved = await realpathOrNull(linkPath);
    if (resolved == null) return null;
    const versionsReal = await realpathOrNull(versionsRoot);
    if (versionsReal == null || !isSubpath(versionsReal, resolved) || resolved === versionsReal) return null;
    return resolved;
  }

  async function canRollback(): Promise<boolean> {
    if (!supported) return false;
    const prev = await resolveManagedSymlinkTarget(previousLink);
    if (prev == null) return false;
    return (await isCompleteServiceVersionDir(prev));
  }

  function snapshot(rollbackAvailable: boolean): ServiceUpdateStatus {
    return {
      supported,
      state,
      currentVersion: currentVersionCache ?? '',
      availableVersion,
      downloadedVersion,
      progressPercent,
      canRollback: rollbackAvailable,
      error,
    };
  }

  async function buildStatus(): Promise<ServiceUpdateStatus> {
    await currentVersion();
    const rollbackAvailable = await canRollback();
    return snapshot(rollbackAvailable);
  }

  async function runExclusive(work: () => Promise<void>): Promise<ServiceUpdateStatus> {
    if (!supported) return buildStatus();
    if (inFlight) return inFlight;
    inFlight = (async () => {
      try {
        await work();
      } catch (cause) {
        state = 'error';
        error = cause instanceof Error ? cause.message : String(cause);
        progressPercent = null;
      } finally {
        inFlight = null;
      }
      return buildStatus();
    })();
    return inFlight;
  }

  async function ensureCandidate(): Promise<ServiceUpdateFeedMetadata | null> {
    if (candidate != null) return candidate;
    try {
      assertAllowedServiceDownloadUrl(metadataUrl);
      const response = await fetchImpl(metadataUrl, { cache: 'no-store' } as RequestInit);
      if (!response.ok) throw new Error(`metadata request failed with HTTP ${response.status}`);
      if (response.url) assertAllowedServiceDownloadUrl(response.url);
      const metadata = parseServiceUpdateMetadata(await response.json());
      candidate = metadata;
      availableVersion = metadata.releaseVersion;
      return metadata;
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
      state = 'error';
      return null;
    }
  }

  async function performCheck(): Promise<void> {
    state = 'checking';
    error = null;
    progressPercent = null;
    const metadata = await ensureCandidate();
    if (metadata == null) return;
    const current = await currentVersion();
    if (compareServiceVersions(metadata.releaseVersion, current) <= 0) {
      candidate = null;
      availableVersion = metadata.releaseVersion;
      downloadedVersion = null;
      state = 'not-available';
      return;
    }
    if (await isExtractedVersionReady(metadata.releaseVersion)) {
      downloadedVersion = metadata.releaseVersion;
      state = 'downloaded';
    } else {
      downloadedVersion = null;
      state = 'available';
    }
  }

  async function performDownload(): Promise<void> {
    state = 'checking';
    error = null;
    const metadata = await ensureCandidate();
    if (metadata == null) return;
    const version = metadata.releaseVersion;
    const current = await currentVersion();
    if (compareServiceVersions(version, current) <= 0) {
      state = 'not-available';
      downloadedVersion = null;
      candidate = null;
      return;
    }
    if (await isExtractedVersionReady(version)) {
      downloadedVersion = version;
      state = 'downloaded';
      return;
    }
    const targetDir = await targetDirFor(version);
    if (targetDir == null || serviceHome == null || versionsRoot == null) {
      throw new Error('invalid target version directory');
    }

    state = 'downloading';
    progressPercent = 0;
    const downloadsDir = path.join(serviceHome, 'downloads');
    const stagingRoot = path.join(serviceHome, 'staging');
    await mkdir(downloadsDir, { recursive: true });
    await mkdir(stagingRoot, { recursive: true });
    await mkdir(versionsRoot, { recursive: true });

    const partialPath = path.join(downloadsDir, `${metadata.service.name}.${process.pid}.${randomBytes(4).toString('hex')}.partial`);
    const archivePath = partialPath.slice(0, -'.partial'.length) + '.tar.gz';
    const stagingDir = path.join(stagingRoot, `${version}-${randomBytes(4).toString('hex')}`);
    await mkdir(stagingDir, { recursive: true });

    try {
      await streamDownload(fetchImpl, metadata.service.url, partialPath, metadata.service.size, (_received, total) => {
        if (total > 0) progressPercent = Math.min(99, Math.floor((_received / total) * 100));
      });
      await rename(partialPath, archivePath);

      const digest = await sha256File(archivePath);
      if (digest.toLowerCase() !== metadata.service.sha256.toLowerCase()) {
        throw new Error(`update package sha256 mismatch (expected ${metadata.service.sha256}, got ${digest})`);
      }

      let unsafeReason: string | undefined;
      await pipeline(
        createReadStream(archivePath),
        extractTar({
          cwd: stagingDir,
          strict: true,
          preservePaths: false,
          filter: (entryPath, entry) => {
            const verdict = evaluateServiceArchiveEntry(entryPath, entry as unknown as ServiceArchiveEntryLike);
            if (!verdict.ok) {
              unsafeReason = verdict.reason;
              return false;
            }
            return true;
          },
        }) as NodeJS.WritableStream,
      );
      if (unsafeReason) throw new Error(unsafeReason);

      if (!(await isCompleteServiceVersionDir(stagingDir, version))) {
        throw new Error('downloaded archive is missing required service files or version mismatch');
      }

      await rm(targetDir, { recursive: true, force: true });
      await rename(stagingDir, targetDir);
      await rm(archivePath, { force: true }).catch(() => undefined);
      downloadedVersion = version;
      progressPercent = 100;
      state = 'downloaded';
    } catch (cause) {
      state = 'error';
      error = cause instanceof Error ? cause.message : String(cause);
      progressPercent = null;
      await rm(partialPath, { force: true }).catch(() => undefined);
      await rm(archivePath, { force: true }).catch(() => undefined);
      await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  async function activateDirectory(targetDir: string): Promise<void> {
    if (serviceHome == null || currentLink == null || previousLink == null) {
      throw new Error('service home is not configured');
    }
    const currentResolved = await resolveManagedSymlinkTarget(currentLink);
    if (currentResolved == null) {
      throw new Error('current service symlink is missing or unmanaged; reinstall the service');
    }
    const targetReal = await realpath(targetDir);
    if (currentResolved !== targetReal) {
      await replaceSymlinkAtomic(currentResolved, previousLink);
    }
    await replaceSymlinkAtomic(targetReal, currentLink);
    downloadedVersion = null;
    progressPercent = 100;
    state = 'applying';
    error = null;
    scheduleExit(600);
  }

  return {
    status: buildStatus,
    check: () => runExclusive(performCheck),
    download: () => runExclusive(performDownload),
    apply: () => runExclusive(async () => {
      if (state !== 'downloaded' || downloadedVersion == null || !(await isExtractedVersionReady(downloadedVersion))) {
        await performDownload();
      }
      if (state !== 'downloaded' || downloadedVersion == null) return;
      const targetDir = await targetDirFor(downloadedVersion);
      if (targetDir == null) throw new Error('downloaded version directory is invalid');
      await activateDirectory(targetDir);
    }),
    rollback: () => runExclusive(async () => {
      if (previousLink == null || currentLink == null) throw new Error('service home is not configured');
      const prevResolved = await resolveManagedSymlinkTarget(previousLink);
      if (prevResolved == null || !(await isCompleteServiceVersionDir(prevResolved))) {
        throw new Error('no rollback version is available');
      }
      const currentResolved = await resolveManagedSymlinkTarget(currentLink);
      if (currentResolved != null && currentResolved !== prevResolved) {
        await replaceSymlinkAtomic(currentResolved, previousLink);
      }
      await replaceSymlinkAtomic(prevResolved, currentLink);
      downloadedVersion = null;
      state = 'applying';
      error = null;
      scheduleExit(600);
    }),
  };
}
