import { spawn, type ChildProcess } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { mkdir, readFile, readdir, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Local browser-service supervisor (runs as the launchd LaunchAgent process).
 *
 * Responsibilities:
 * - Launch the daemon from `<serviceHome>/current` with an enriched PATH.
 * - Poll `/api/health` until ready (verifying `version` matches `release.json`).
 * - Confirm boot (`attempt.json` reset to 0 failures) and prune stale versions.
 * - Respawn the child when it exits (e.g. `od service-update apply` / in-app apply
 *   exits after symlink swap, so relaunch picks up the new `current` symlink).
 * - Roll back `current` to `previous` after `maxBootFailures` unconfirmed boots
 *   of the same target version.
 *
 * Pure Node builtins only — bundled by esbuild to a standalone `.mjs`.
 */

export type ServiceAttempt = {
  targetVersion: string;
  failures: number;
  startedAt: string;
  confirmedAt?: string;
};

export type SupervisorOptions = {
  serviceHome: string;
  dataDir: string;
  port?: number;
  host?: string;
  healthTimeoutMs?: number;
  maxBootFailures?: number;
  respawnDelayMs?: number;
  metadataUrl?: string | null;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'log' | 'error'>;
  signal?: AbortSignal;
  extraEnv?: Record<string, string>;
};

function isSubpath(parent: string, child: string): boolean {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

async function realpathOrNull(target: string): Promise<string | null> {
  try {
    return await realpath(target);
  } catch {
    return null;
  }
}

async function readJsonOrNull<T>(file: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return null;
  }
}

async function writeJsonAtomic(file: string, value: unknown): Promise<void> {
  const tmp = `${file}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await writeFile(tmp, JSON.stringify(value, null, 2), 'utf8');
  await rename(tmp, file);
}

export async function replaceSymlink(target: string, linkPath: string): Promise<void> {
  const tmp = `${linkPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    await symlink(target, tmp);
    await rename(tmp, linkPath);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

export async function readDirVersion(dir: string): Promise<string | null> {
  const raw = await readJsonOrNull<{ version?: unknown }>(path.join(dir, 'release.json'));
  return raw != null && typeof raw.version === 'string' && raw.version.length > 0 ? raw.version : null;
}

export async function resolveManagedVersionDir(serviceHome: string, linkName: 'current' | 'previous'): Promise<string | null> {
  const versionsRoot = path.resolve(serviceHome, 'versions');
  const resolved = await realpathOrNull(path.join(serviceHome, linkName));
  if (resolved == null) return null;
  const versionsReal = await realpathOrNull(versionsRoot);
  if (versionsReal == null || resolved === versionsReal || !isSubpath(versionsReal, resolved)) return null;
  return resolved;
}

export function shouldRollbackBeforeSpawn(input: {
  failuresSoFar: number;
  maxBootFailures: number;
  previousDir: string | null;
  currentDir: string | null;
}): boolean {
  return (
    input.previousDir != null
    && input.currentDir != null
    && input.previousDir !== input.currentDir
    && input.failuresSoFar >= input.maxBootFailures
  );
}

function compareServiceVersions(a: string, b: string): number {
  const parse = (value: string) => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-(?:onedesign|e2e)\.(\d+))?/.exec(value.trim().replace(/^v/i, ''));
    if (match == null) return null;
    return { tuple: [Number(match[1]), Number(match[2]), Number(match[3])], serial: match[4] != null ? Number(match[4]) : 0 };
  };
  const left = parse(a);
  const right = parse(b);
  if (left != null && right != null) {
    for (let i = 0; i < 3; i += 1) {
      const diff = (left.tuple[i] ?? 0) - (right.tuple[i] ?? 0);
      if (diff !== 0) return Math.sign(diff);
    }
    return Math.sign(left.serial - right.serial);
  }
  return a === b ? 0 : a < b ? -1 : 1;
}

/**
 * Remove only directories under `versions/` that are:
 * - NOT referenced by `current` or `previous` symlinks, AND
 * - strictly OLDER than the currently running version.
 *
 * Never delete newer directories sitting in `versions/`: a downloaded update may
 * have been extracted there ahead of an explicit user apply. Also never delete
 * directories whose `release.json.version` cannot be read.
 */
export async function pruneStaleServiceVersions(serviceHome: string, activeVersion: string | null): Promise<string[]> {
  const versionsRoot = path.join(serviceHome, 'versions');
  const versionsReal = await realpathOrNull(versionsRoot);
  if (versionsReal == null) return [];
  const keep = new Set<string>();
  for (const name of ['current', 'previous'] as const) {
    const target = await resolveManagedVersionDir(serviceHome, name);
    if (target != null) {
      keep.add(target);
      keep.add(await realpath(target).catch(() => target));
    }
  }
  let entries: string[] = [];
  try {
    entries = await readdir(versionsRoot);
  } catch {
    return [];
  }
  const removed: string[] = [];
  for (const entry of entries) {
    if (entry.startsWith('.')) continue;
    const full = path.join(versionsRoot, entry);
    const resolved = await realpathOrNull(full);
    if (resolved == null) continue;
    if (keep.has(full) || keep.has(resolved)) continue;
    if (resolved === versionsReal || !isSubpath(versionsReal, resolved)) continue;
    const entryVersion = await readDirVersion(resolved);
    if (entryVersion == null) continue;
    if (activeVersion != null && compareServiceVersions(entryVersion, activeVersion) >= 0) continue;
    await rm(resolved, { recursive: true, force: true }).catch(() => undefined);
    removed.push(entry);
  }
  return removed;
}

function buildChildEnv(options: SupervisorOptions, currentDir: string, version: string | null): NodeJS.ProcessEnv {
  const port = options.port ?? 7456;
  const host = options.host ?? '127.0.0.1';
  const home = process.env.HOME ?? homedir();
  const basePath = process.env.PATH ?? '/usr/bin:/bin';
  const extraBins = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(home, '.local', 'bin'),
    path.join(home, '.volta', 'bin'),
    path.join(home, '.bun', 'bin'),
  ];
  const pathEnv = [...new Set([...basePath.split(':').filter(Boolean), ...extraBins, '/usr/bin', '/bin'])].join(':');
  const metadataUrl = options.metadataUrl ?? process.env.OD_SERVICE_UPDATE_METADATA_URL;
  return {
    ...process.env,
    HOME: home,
    PATH: pathEnv,
    OD_PORT: String(port),
    OD_BIND_HOST: host,
    OD_DAEMON_URL: `http://127.0.0.1:${port}`,
    OD_DATA_DIR: options.dataDir,
    OD_SERVICE_MODE: '1',
    OD_SERVICE_HOME: options.serviceHome,
    OD_INSTALLATION_DIR: path.join(currentDir, 'app'),
    OD_RESOURCE_ROOT: path.join(currentDir, 'app', 'resources'),
    ...(version != null ? { OD_APP_VERSION: version } : {}),
    ...(metadataUrl ? { OD_SERVICE_UPDATE_METADATA_URL: metadataUrl } : {}),
    ...(options.extraEnv ?? {}),
  };
}

async function isHealthy(fetchImpl: typeof fetch, url: string, expectedVersion: string | null): Promise<boolean> {
  try {
    const response = await fetchImpl(`${url}/api/health`, {
      signal: AbortSignal.timeout(3000),
      cache: 'no-store',
    } as RequestInit);
    if (!response.ok) return false;
    const body = (await response.json()) as { ok?: unknown; version?: unknown };
    if (body?.ok !== true) return false;
    if (expectedVersion != null) return body.version === expectedVersion;
    return true;
  } catch {
    return false;
  }
}

const sleep = (ms: number) => new Promise<void>((resolve) => {
  const timer = setTimeout(resolve, ms);
  timer.unref?.();
});

export async function runSupervisor(options: SupervisorOptions): Promise<void> {
  const serviceHome = path.resolve(options.serviceHome);
  const dataDir = path.resolve(options.dataDir);
  const port = options.port ?? 7456;
  const healthTimeoutMs = options.healthTimeoutMs ?? 90_000;
  const maxBootFailures = options.maxBootFailures ?? 2;
  const respawnDelayMs = options.respawnDelayMs ?? 1000;
  const fetchImpl = options.fetchImpl ?? fetch;
  const log = options.logger ?? console;
  const baseUrl = `http://127.0.0.1:${port}`;
  const attemptPath = path.join(serviceHome, 'attempt.json');

  await mkdir(path.join(serviceHome, 'logs'), { recursive: true });
  await mkdir(options.dataDir, { recursive: true });

  let stopping = false;
  let activeChild: ChildProcess | null = null;

  const stop = () => {
    stopping = true;
    try {
      activeChild?.kill('SIGTERM');
    } catch {
      // Child may have already exited.
    }
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
  options.signal?.addEventListener('abort', stop, { once: true });

  try {
    while (!stopping) {
      // Recover a broken/missing `current` symlink from `previous` if possible.
      let currentDir = await resolveManagedVersionDir(serviceHome, 'current');
      if (currentDir == null) {
        const prevDir = await resolveManagedVersionDir(serviceHome, 'previous');
        if (prevDir != null) {
          log.log(`[supervisor] current symlink unavailable; restoring from previous (${prevDir})`);
          await replaceSymlink(prevDir, path.join(serviceHome, 'current'));
          currentDir = prevDir;
        } else {
          log.error('[supervisor] no current service version installed yet; waiting…');
          await sleep(3000);
          continue;
        }
      }

      const currentVersion = await readDirVersion(currentDir);
      const previousDir = await resolveManagedVersionDir(serviceHome, 'previous');
      const attempt = await readJsonOrNull<ServiceAttempt>(attemptPath);
      const failuresSoFar =
        attempt != null && attempt.targetVersion === currentVersion && Number.isFinite(attempt.failures)
          ? attempt.failures
          : 0;

      if (shouldRollbackBeforeSpawn({ failuresSoFar, maxBootFailures, previousDir, currentDir })) {
        const previousVersion = previousDir != null ? ((await readDirVersion(previousDir)) ?? path.basename(previousDir)) : '';
        log.log(`[supervisor] version ${currentVersion} failed ${failuresSoFar} boots; rolling back to ${previousVersion}`);
        await replaceSymlink(previousDir as string, path.join(serviceHome, 'current'));
        await replaceSymlink(previousDir as string, path.join(serviceHome, 'previous'));
        await writeJsonAtomic(attemptPath, {
          targetVersion: previousVersion,
          failures: 0,
          startedAt: new Date().toISOString(),
        } satisfies ServiceAttempt);
        continue;
      }

      await writeJsonAtomic(attemptPath, {
        targetVersion: currentVersion ?? path.basename(currentDir),
        failures: failuresSoFar + 1,
        startedAt: new Date().toISOString(),
      } satisfies ServiceAttempt);

      const nodeBin = path.join(currentDir, 'node', 'bin', 'node');
      const entry = path.join(currentDir, 'app', 'apps', 'daemon', 'bin', 'od.mjs');
      log.log(`[supervisor] starting service version ${currentVersion ?? 'unknown'} from ${currentDir} on ${baseUrl}`);
      const child = spawn(nodeBin, [entry, '--port', String(port), '--host', options.host ?? '127.0.0.1', '--no-open'], {
        cwd: path.join(currentDir, 'app'),
        env: buildChildEnv(options, currentDir, currentVersion),
        stdio: 'inherit',
      });
      activeChild = child;
      const childExit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
        child.once('exit', (code, signal) => resolve({ code, signal }));
      });

      let healthy = false;
      const startedAt = Date.now();
      while (!stopping && Date.now() - startedAt < healthTimeoutMs) {
        const exitedEarly = await Promise.race([
          childExit.then(() => true),
          sleep(800).then(() => false),
        ]);
        if (exitedEarly) break;
        if (await isHealthy(fetchImpl, baseUrl, currentVersion)) {
          healthy = true;
          break;
        }
      }

      if (stopping) {
        try { child.kill('SIGTERM'); } catch { /* already dead */ }
        await childExit;
        break;
      }

      if (healthy) {
        await writeJsonAtomic(attemptPath, {
          targetVersion: currentVersion ?? path.basename(currentDir),
          failures: 0,
          startedAt: new Date(startedAt).toISOString(),
          confirmedAt: new Date().toISOString(),
        } satisfies ServiceAttempt);
        log.log(`[supervisor] service healthy at ${baseUrl} (version ${currentVersion ?? 'unknown'})`);
        const removed = await pruneStaleServiceVersions(serviceHome, currentVersion);
        if (removed.length > 0) log.log(`[supervisor] pruned old versions: ${removed.join(', ')}`);
        const { code } = await childExit;
        activeChild = null;
        if (!stopping) {
          log.log(`[supervisor] daemon exited (code ${code}); relaunching from current symlink…`);
          await sleep(code === 0 ? 200 : respawnDelayMs);
        }
      } else {
        log.error(`[supervisor] service did not become healthy within ${healthTimeoutMs}ms; stopping child and retrying`);
        try { child.kill('SIGKILL'); } catch { /* already dead */ }
        await childExit;
        activeChild = null;
        await sleep(respawnDelayMs);
      }
    }
  } finally {
    process.off('SIGTERM', stop);
    process.off('SIGINT', stop);
  }
}

function realpathOrSelf(file: string): string {
  try {
    return realpathSync(file);
  } catch {
    return path.resolve(file);
  }
}

const isMain = (() => {
  const argv1 = process.argv[1];
  if (!argv1) return false;
  return realpathOrSelf(fileURLToPath(import.meta.url)) === realpathOrSelf(argv1);
})();

if (isMain) {
  const serviceHome = process.env.OD_SERVICE_HOME;
  const dataDir = process.env.OD_DATA_DIR;
  if (!serviceHome || !dataDir) {
    process.stderr.write('[supervisor] OD_SERVICE_HOME and OD_DATA_DIR are required\n');
    process.exit(2);
  }
  runSupervisor({
    serviceHome,
    dataDir,
    port: Number(process.env.OD_PORT) || 7456,
    host: process.env.OD_BIND_HOST || '127.0.0.1',
    ...(process.env.OD_SERVICE_HEALTH_TIMEOUT_MS ? { healthTimeoutMs: Number(process.env.OD_SERVICE_HEALTH_TIMEOUT_MS) } : {}),
    ...(process.env.OD_SERVICE_MAX_BOOT_FAILURES ? { maxBootFailures: Number(process.env.OD_SERVICE_MAX_BOOT_FAILURES) } : {}),
    ...(process.env.OD_SERVICE_RESPAWN_DELAY_MS ? { respawnDelayMs: Number(process.env.OD_SERVICE_RESPAWN_DELAY_MS) } : {}),
  }).catch((error) => {
    process.stderr.write(`[supervisor] fatal: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
