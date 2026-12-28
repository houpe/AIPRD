import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';

import { SERVICE_UPDATE_RELEASE_TAG, type ServiceUpdateFeedMetadata } from '@open-design/contracts';

/**
 * Pure layout/naming/metadata helpers for the macOS arm64 browser-service bundle.
 * No Electron, DMG, or launcher-payload concepts are involved here: the output is
 * a self-contained directory tree (`app/`, `node/`, `service/`, `release.json`).
 */

export const DEFAULT_SERVICE_REPO = 'houpe/AIPRD';
export const DEFAULT_SERVICE_PORT = 7456;
export const DEFAULT_SERVICE_LABEL = 'com.onedesign.service';
export const SERVICE_LAUNCHD_LABEL_ENV = 'OD_SERVICE_LABEL';
export const SERVICE_HOME_ENV = 'OD_SERVICE_HOME';
export const SERVICE_DATA_DIR_ENV = 'OD_DATA_DIR';
export const SERVICE_PORT_ENV = 'OD_PORT';

export function serviceArchiveBaseName(version: string): string {
  return `onedesign-${version}-mac-arm64-service`;
}

export function serviceMetadataFileName(): string {
  return 'service-metadata.json';
}

/**
 * Browser-service builds omit the ~282 MB offline draw.io static editor (desktop
 * Electron builds keep it). Web UI falls back to the built-in FlowEditor/FlowGraph.
 */
export function shouldIncludeServiceWebOutEntry(relativePathPosix: string): boolean {
  const first = relativePathPosix.split('/')[0];
  return first !== 'drawio';
}

export function buildServiceFeedMetadata(input: {
  version: string;
  tarFileName: string;
  tarSha256: string;
  tarSize: number;
  repo?: string;
  releaseTag?: string;
  publishedAt?: string;
}): ServiceUpdateFeedMetadata {
  const repo = input.repo ?? DEFAULT_SERVICE_REPO;
  const releaseTag = input.releaseTag ?? SERVICE_UPDATE_RELEASE_TAG;
  const baseUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(releaseTag)}/`;
  return {
    version: 1,
    releaseVersion: input.version,
    channel: 'stable',
    publishedAt: input.publishedAt ?? new Date().toISOString(),
    service: {
      name: input.tarFileName,
      url: `${baseUrl}${encodeURIComponent(input.tarFileName)}`,
      sha256: input.tarSha256,
      size: input.tarSize,
    },
  };
}

export type WorkspacePackageInfo = {
  name: string;
  directory: string;
};

async function readPackageJson(dir: string): Promise<Record<string, unknown> | null> {
  try {
    return JSON.parse(await readFile(join(dir, 'package.json'), 'utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Scan `packages/*` and `apps/*` to index local workspace package manifests. */
export async function indexWorkspacePackages(workspaceRoot: string): Promise<Map<string, WorkspacePackageInfo>> {
  const map = new Map<string, WorkspacePackageInfo>();
  for (const group of ['packages', 'apps']) {
    const groupDir = join(workspaceRoot, group);
    let entries: string[] = [];
    try {
      entries = (await readdir(groupDir, { withFileTypes: true }))
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
        .map((entry) => entry.name);
    } catch {
      continue;
    }
    for (const entry of entries) {
      const dir = join(groupDir, entry);
      const pkg = await readPackageJson(dir);
      if (pkg != null && typeof pkg.name === 'string' && pkg.name.length > 0) {
        map.set(pkg.name, { name: pkg.name, directory: dir });
      }
    }
  }
  return map;
}

/**
 * Transitive closure of workspace-internal `@open-design/*` dependencies of the
 * daemon (excluding `@open-design/daemon` itself — daemon source is copied to
 * `<stage>/app/apps/daemon` so `resolveProjectRoot` yields `<stage>/app`).
 */
export async function collectDaemonWorkspaceDependencies(
  workspaceRoot: string,
): Promise<WorkspacePackageInfo[]> {
  const all = await indexWorkspacePackages(workspaceRoot);
  const daemonPkg = await readPackageJson(join(workspaceRoot, 'apps', 'daemon'));
  if (daemonPkg == null) throw new Error('apps/daemon/package.json not found');

  const workspaceDepsOf = (pkg: Record<string, unknown>): string[] => {
    const deps = {
      ...((pkg.dependencies as Record<string, string> | undefined) ?? {}),
      ...((pkg.optionalDependencies as Record<string, string> | undefined) ?? {}),
    };
    return Object.entries(deps)
      .filter(([name, range]) => all.has(name) && (range.startsWith('workspace:') || name.startsWith('@open-design/')))
      .map(([name]) => name);
  };

  const queue = workspaceDepsOf(daemonPkg).filter((name) => name !== '@open-design/daemon');
  const seen = new Set<string>();
  while (queue.length > 0) {
    const name = queue.shift() as string;
    if (seen.has(name)) continue;
    seen.add(name);
    const info = all.get(name);
    if (info == null) throw new Error(`workspace dependency ${name} is missing from packages/apps`);
    const pkg = await readPackageJson(info.directory);
    if (pkg == null) continue;
    for (const dep of workspaceDepsOf(pkg)) {
      if (dep !== '@open-design/daemon' && !seen.has(dep)) queue.push(dep);
    }
  }

  return [...seen]
    .sort()
    .map((name) => all.get(name) as WorkspacePackageInfo);
}

/** External npm runtime dependencies of `apps/daemon/package.json` for `app/package.json`. */
export async function collectDaemonExternalDependencies(
  workspaceRoot: string,
): Promise<Record<string, string>> {
  const all = await indexWorkspacePackages(workspaceRoot);
  const daemonPkg = await readPackageJson(join(workspaceRoot, 'apps', 'daemon'));
  if (daemonPkg == null) throw new Error('apps/daemon/package.json not found');
  const out: Record<string, string> = {};
  const merge = (raw: unknown) => {
    if (raw == null || typeof raw !== 'object') return;
    for (const [name, range] of Object.entries(raw as Record<string, string>)) {
      if (all.has(name) || name.startsWith('@open-design/') || typeof range !== 'string' || range.startsWith('workspace:')) {
        continue;
      }
      out[name] = range;
    }
  };
  merge(daemonPkg.dependencies);
  merge(daemonPkg.optionalDependencies);
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
}
