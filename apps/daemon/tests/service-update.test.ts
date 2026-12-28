import http from 'node:http';
import { createReadStream } from 'node:fs';
import { mkdir, mkdtemp, realpath, rm, symlink, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { c as createTar, x as extractTar } from 'tar';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ServiceUpdateStatus } from '@open-design/contracts';

import {
  compareServiceVersions,
  createServiceUpdater,
  evaluateServiceArchiveEntry,
  isAllowedServiceDownloadUrl,
  isSafeServiceArchivePath,
  parseServiceUpdateMetadata,
  sha256File,
  type ServiceUpdater,
} from '../src/service-update.js';

const V1 = '0.27.7-onedesign.1';
const V2 = '0.27.7-onedesign.2';

async function buildFakeServiceTree(root: string, version: string): Promise<string> {
  const pkgRoot = path.join(root, `payload-${version}`);
  await mkdir(path.join(pkgRoot, 'app', 'apps', 'daemon', 'bin'), { recursive: true });
  await mkdir(path.join(pkgRoot, 'app', 'apps', 'web', 'out'), { recursive: true });
  await mkdir(path.join(pkgRoot, 'node', 'bin'), { recursive: true });
  await writeFile(path.join(pkgRoot, 'release.json'), JSON.stringify({ schemaVersion: 1, version }), 'utf8');
  await writeFile(path.join(pkgRoot, 'app', 'apps', 'daemon', 'bin', 'od.mjs'), '// fake cli\n', 'utf8');
  await writeFile(path.join(pkgRoot, 'app', 'apps', 'web', 'out', 'index.html'), `<html>${version}</html>`, 'utf8');
  await writeFile(path.join(pkgRoot, 'node', 'bin', 'node'), '#!/bin/sh\n', { encoding: 'utf8', mode: 0o755 });

  const tarPath = path.join(root, `service-${version}.tar.gz`);
  await createTar({ cwd: pkgRoot, file: tarPath, gzip: true }, ['.']);
  return tarPath;
}

type Harness = {
  serviceHome: string;
  currentVersion: string;
  updater: ServiceUpdater;
  exitDelays: number[];
  archiveV2Path: string;
  serverBaseUrl: string;
  setShaOverride: (sha: string | null) => void;
  setMetadataVersion: (version: string) => void;
  close: () => Promise<void>;
};

async function startHarness(options: { enabled?: boolean; withPrevious?: boolean } = {}): Promise<Harness> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'service-update-test-'));
  const serviceHome = path.join(root, 'service-home');
  const versionsDir = path.join(serviceHome, 'versions');
  await mkdir(versionsDir, { recursive: true });

  // Build v1 payload and extract it into versions/<V1>.
  const archiveV1Path = await buildFakeServiceTree(root, V1);
  const v1Dir = path.join(versionsDir, V1);
  await mkdir(v1Dir, { recursive: true });
  await extractTar({ cwd: v1Dir, file: archiveV1Path, gzip: true });

  await symlink(v1Dir, path.join(serviceHome, 'current'));
  if (options.withPrevious) {
    const v0Dir = path.join(versionsDir, '0.27.7-onedesign.0');
    await mkdir(v0Dir, { recursive: true });
    await extractTar({ cwd: v0Dir, file: archiveV1Path, gzip: true });
    await writeFile(path.join(v0Dir, 'release.json'), JSON.stringify({ version: '0.27.7-onedesign.0' }), 'utf8');
    await symlink(v0Dir, path.join(serviceHome, 'previous'));
  }

  const archiveV2Path = await buildFakeServiceTree(root, V2);
  const shaV2 = await sha256File(archiveV2Path);
  let shaOverride: string | null = null;
  let metadataVersion = V2;

  const server = http.createServer(async (req, res) => {
    if (req.url === '/service-metadata.json') {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({
        version: 1,
        releaseVersion: metadataVersion,
        service: {
          name: `onedesign-${metadataVersion}-mac-arm64-service.tar.gz`,
          url: `${serverBaseUrl}/service.tar.gz`,
          sha256: shaOverride ?? shaV2,
        },
      }));
      return;
    }
    if (req.url === '/service.tar.gz') {
      res.setHeader('content-type', 'application/gzip');
      res.setHeader('content-length', String((await stat(archiveV2Path)).size));
      createReadStream(archiveV2Path).pipe(res);
      return;
    }
    res.statusCode = 404;
    res.end();
  });

  let serverBaseUrl = '';
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('server not listening');
  serverBaseUrl = `http://127.0.0.1:${address.port}`;

  const exitDelays: number[] = [];
  const updater = createServiceUpdater({
    enabled: options.enabled ?? true,
    serviceHome,
    getCurrentVersion: () => V1,
    metadataUrl: `${serverBaseUrl}/service-metadata.json`,
    scheduleExit: (ms) => exitDelays.push(ms),
  });

  return {
    serviceHome,
    currentVersion: V1,
    updater,
    exitDelays,
    archiveV2Path,
    serverBaseUrl,
    setShaOverride: (sha) => { shaOverride = sha; },
    setMetadataVersion: (version) => { metadataVersion = version; },
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    },
  };
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('service-update pure helpers', () => {
  it('orders x.y.z-onedesign.N like desktop feed versions', () => {
    expect(compareServiceVersions('0.27.7-onedesign.10', '0.27.7-onedesign.9')).toBeGreaterThan(0);
    expect(compareServiceVersions('0.27.7-onedesign.1', '0.27.7')).toBeGreaterThan(0);
    expect(compareServiceVersions('0.27.8-onedesign.1', '0.27.7-onedesign.99')).toBeGreaterThan(0);
    expect(compareServiceVersions(V1, V1)).toBe(0);
  });

  it('allows https and loopback http URLs only', () => {
    expect(isAllowedServiceDownloadUrl('https://github.com/houpe/AIPRD/releases/download/a/b.tar.gz')).toBe(true);
    expect(isAllowedServiceDownloadUrl('http://127.0.0.1:9000/service.tar.gz')).toBe(true);
    expect(isAllowedServiceDownloadUrl('http://evil.example/service.tar.gz')).toBe(false);
    expect(isAllowedServiceDownloadUrl('file:///tmp/x.tar.gz')).toBe(false);
    expect(isAllowedServiceDownloadUrl('https://user:{{SECRET_rwb54tp5}}@github.com/a.tar.gz')).toBe(false);
  });

  it('rejects unsafe archive paths', () => {
    expect(isSafeServiceArchivePath('./app/apps/daemon/bin/od.mjs')).toBe(true);
    expect(isSafeServiceArchivePath('../evil')).toBe(false);
    expect(isSafeServiceArchivePath('/etc/passwd')).toBe(false);
    expect(isSafeServiceArchivePath('a/../../b')).toBe(false);
    expect(isSafeServiceArchivePath('C:/windows/evil')).toBe(false);
  });

  it('allows internal relative symlinks (.bin shims) but rejects escaping links and hardlinks', () => {
    expect(evaluateServiceArchiveEntry('./app/node_modules/.bin/rc', {
      type: 'SymbolicLink', linkpath: '../some-pkg/bin/rc.js',
    }).ok).toBe(true);
    expect(evaluateServiceArchiveEntry('./link', {
      type: 'SymbolicLink', linkpath: '../outside',
    }).ok).toBe(false);
    expect(evaluateServiceArchiveEntry('./a/link', {
      type: 'SymbolicLink', linkpath: '../../outside',
    }).ok).toBe(false);
    expect(evaluateServiceArchiveEntry('./app/x', {
      type: 'SymbolicLink', linkpath: '/etc/passwd',
    }).ok).toBe(false);
    expect(evaluateServiceArchiveEntry('./app/node_modules/esbuild/bin/esbuild', {
      type: 'Link', linkpath: '../@esbuild/darwin-arm64/bin/esbuild',
    }).ok).toBe(true);
    expect(evaluateServiceArchiveEntry('./app/x', {
      type: 'Link', linkpath: '../../outside',
    }).ok).toBe(false);
  });

  it('orders e2e serial versions numerically', () => {
    expect(compareServiceVersions('0.27.7-e2e.10', '0.27.7-e2e.9')).toBeGreaterThan(0);
    expect(compareServiceVersions('0.27.7-e2e.2', '0.27.7-e2e.1')).toBeGreaterThan(0);
  });

  it('validates metadata schema and sha256 format', () => {
    expect(() => parseServiceUpdateMetadata({ version: 1, releaseVersion: V2 })).toThrow();
    expect(() => parseServiceUpdateMetadata({
      version: 1,
      releaseVersion: V2,
      service: { name: 'x.tar.gz', url: 'https://example.com/x.tar.gz', sha256: 'bad' },
    })).toThrow();
  });
});

describe('createServiceUpdater state machine', () => {
  it('reports not-available when remote version <= current', async () => {
    const h = await startHarness();
    try {
      h.setMetadataVersion(V1);
      const status = await h.updater.check();
      expect(status.state).toBe('not-available');
      expect(status.supported).toBe(true);
    } finally {
      await h.close();
    }
  });

  it('checks, downloads with sha256 verification, applies symlink swap, and rolls back', async () => {
    const h = await startHarness();
    try {
      const checked = await h.updater.check();
      expect(checked.state).toBe('available');
      expect(checked.availableVersion).toBe(V2);

      const downloaded = await h.updater.download();
      expect(downloaded.state).toBe('downloaded');
      expect(downloaded.downloadedVersion).toBe(V2);

      const applied = await h.updater.apply();
      expect(applied.state).toBe('applying');
      expect(h.exitDelays).toEqual([600]);
      expect(await realpath(path.join(h.serviceHome, 'current'))).toBe(await realpath(path.join(h.serviceHome, 'versions', V2)));
      expect(await realpath(path.join(h.serviceHome, 'previous'))).toBe(await realpath(path.join(h.serviceHome, 'versions', V1)));

      // Fresh updater instance simulates in-memory state after service restart on V2.
      const restartedUpdater = createServiceUpdater({
        enabled: true,
        serviceHome: h.serviceHome,
        getCurrentVersion: () => V2,
        metadataUrl: `${h.serverBaseUrl}/service-metadata.json`,
        scheduleExit: () => undefined,
      });
      const statusAfterRestart = await restartedUpdater.status();
      expect(statusAfterRestart.canRollback).toBe(true);

      const rolledBack = await restartedUpdater.rollback();
      expect(rolledBack.state).toBe('applying');
      expect(await realpath(path.join(h.serviceHome, 'current'))).toBe(await realpath(path.join(h.serviceHome, 'versions', V1)));
    } finally {
      await h.close();
    }
  });

  it('rejects sha256 mismatch and leaves no partial version directory', async () => {
    const h = await startHarness();
    try {
      h.setShaOverride('0'.repeat(64));
      await h.updater.check();
      const result = await h.updater.download();
      expect(result.state).toBe('error');
      expect(result.error).toContain('sha256');
      const v2Dir = path.join(h.serviceHome, 'versions', V2);
      await expect(realpath(v2Dir)).rejects.toThrow();
      // current symlink untouched.
      expect(await realpath(path.join(h.serviceHome, 'current'))).toBe(await realpath(path.join(h.serviceHome, 'versions', V1)));
    } finally {
      await h.close();
    }
  });

  it('returns supported=false and never touches symlinks outside service mode', async () => {
    const h = await startHarness({ enabled: false });
    try {
      const status = await h.updater.apply();
      expect(status.supported).toBe(false);
      expect(h.exitDelays).toEqual([]);
      expect(await realpath(path.join(h.serviceHome, 'current'))).toBe(await realpath(path.join(h.serviceHome, 'versions', V1)));
    } finally {
      await h.close();
    }
  });
});

describe('service-update HTTP routes', () => {
  it('serves status and guards POST routes against cross-origin requests', async () => {
    const { registerServiceUpdateRoutes } = await import('../src/routes/service-update.js');
    const root = await mkdtemp(path.join(os.tmpdir(), 'service-update-routes-'));
    vi.stubEnv('OD_SERVICE_MODE', '1');
    vi.stubEnv('OD_SERVICE_HOME', path.join(root, 'svc'));
    vi.stubEnv('OD_SERVICE_UPDATE_METADATA_URL', 'http://127.0.0.1:1/service-metadata.json');

    const app = express();
    app.use(express.json());
    let port = 0;
    registerServiceUpdateRoutes(app, {
      getResolvedPort: () => port,
      getCurrentVersion: () => V1,
    });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    port = typeof addr === 'object' && addr != null ? addr.port : 0;
    const baseUrl = `http://127.0.0.1:${port}`;

    try {
      const getRes = await fetch(`${baseUrl}/api/service-update/status`);
      expect(getRes.status).toBe(200);
      expect(((await getRes.json()) as ServiceUpdateStatus).supported).toBe(true);

      const csrf = await fetch(`${baseUrl}/api/service-update/check`, {
        method: 'POST',
        headers: { origin: 'http://evil.example' },
      });
      expect(csrf.status).toBe(403);

      const localPost = await fetch(`${baseUrl}/api/service-update/check`, { method: 'POST' });
      expect(localPost.status).toBe(200);
      const body = (await localPost.json()) as ServiceUpdateStatus;
      expect(body.state).toBe('error');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(root, { recursive: true, force: true });
    }
  });

  it('reports supported=false via HTTP when OD_SERVICE_MODE is not set', async () => {
    const { registerServiceUpdateRoutes } = await import('../src/routes/service-update.js');
    vi.stubEnv('OD_SERVICE_MODE', '');
    vi.stubEnv('OD_SERVICE_HOME', '');
    const app = express();
    let port = 0;
    registerServiceUpdateRoutes(app, { getResolvedPort: () => port, getCurrentVersion: () => V1 });
    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    port = typeof addr === 'object' && addr != null ? addr.port : 0;
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/service-update/status`);
      expect(((await res.json()) as ServiceUpdateStatus).supported).toBe(false);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
