import { spawnSync } from 'node:child_process';
import { cp, chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  renderLaunchdPlist,
  renderLoginForwarderInfoPlist,
  renderLoginForwarderScript,
  LOGIN_FORWARDER_BUNDLE_NAME,
} from '../scripts.js';
import { reregisterLaunchAgent } from './launchd.js';

/**
 * On-device installer/uninstaller for the browser-service bundle.
 *
 * Executed by the bundled Node binary (`node/bin/node service/install.mjs …`), so
 * the target Mac needs no system Node, Python, or Xcode tooling. Writes:
 * - `<serviceHome>/versions/<version>/…` + `current` / `previous` symlinks
 * - `<serviceHome>/runtime/{node,supervisor.mjs,install.mjs}` (stable across updates)
 * - `~/Library/LaunchAgents/<label>.plist` (RunAtLoad + KeepAlive)
 * - optional `onedesign://` / `opendesign://` login forwarder `.app` (generated
 *   locally on-device, so it never carries browser quarantine xattrs)
 *
 * Never deletes or modifies the daemon `OD_DATA_DIR` user data on uninstall.
 */

const DEFAULT_LABEL = 'com.onedesign.service';
const DEFAULT_PORT = 7456;

export function defaultServiceDataDir(): string {
  return path.join(homedir(), 'Library', 'Application Support', 'oneDesign', 'namespaces', 'release-onedesign', 'data');
}

type ParsedFlags = Record<string, string | boolean>;

export function parseInstallArgs(argv: readonly string[]): { command: string; flags: ParsedFlags } {
  const [command, ...rest] = argv;
  const flags: ParsedFlags = {};
  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i] as string;
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = rest[i + 1];
    if (next != null && !next.startsWith('--')) {
      flags[key] = next;
      i += 1;
    } else {
      flags[key] = true;
    }
  }
  return { command: command ?? 'help', flags };
}

function stringFlag(flags: ParsedFlags, key: string, fallback: string): string {
  const value = flags[key];
  return typeof value === 'string' && value.trim().length > 0 ? value : fallback;
}

function runQuiet(command: string, args: string[], timeoutMs?: number): { ok: boolean; stdout: string; stderr: string } {
  const result = spawnSync(command, args, { encoding: 'utf8', ...(timeoutMs != null ? { timeout: timeoutMs } : {}) });
  return {
    ok: result.status === 0,
    stdout: result.stdout ?? '',
    stderr: result.error?.message ?? result.stderr ?? '',
  };
}

async function writeAtomic(filePath: string, content: string | Buffer, mode?: number): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await writeFile(tmp, content, mode != null ? { mode } : undefined);
  if (mode != null) await chmod(tmp, mode);
  await rename(tmp, filePath);
}

async function copyAtomic(src: string, dest: string, mode: number): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  await cp(src, tmp);
  await chmod(tmp, mode);
  await rename(tmp, dest);
}

async function moveDir(src: string, dest: string): Promise<void> {
  await mkdir(path.dirname(dest), { recursive: true });
  try {
    await rename(src, dest);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'EXDEV') {
      // If destination exists (e.g. pre-extracted), copy-over is unsafe; caller
      // checks completeness before calling, so remove only our own version dir.
      await rm(dest, { recursive: true, force: true });
      try {
        await rename(src, dest);
        return;
      } catch {
        // Fall through to recursive copy below.
      }
    }
    await cp(src, dest, { recursive: true });
    await rm(src, { recursive: true, force: true });
  }
}

async function replaceSymlink(target: string, linkPath: string): Promise<void> {
  const tmp = `${linkPath}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 8)}`;
  try {
    const { symlink } = await import('node:fs/promises');
    await symlink(target, tmp);
    await rename(tmp, linkPath);
  } catch (error) {
    await rm(tmp, { force: true }).catch(() => undefined);
    throw error;
  }
}

async function isCompletePayload(dir: string, expectedVersion?: string): Promise<boolean> {
  try {
    const release = JSON.parse(await readFile(path.join(dir, 'release.json'), 'utf8')) as { version?: string };
    if (typeof release.version !== 'string') return false;
    if (expectedVersion != null && release.version !== expectedVersion) return false;
    return (
      existsSync(path.join(dir, 'app', 'apps', 'daemon', 'bin', 'od.mjs'))
      && existsSync(path.join(dir, 'app', 'apps', 'web', 'out', 'index.html'))
      && existsSync(path.join(dir, 'node', 'bin', 'node'))
    );
  } catch {
    return false;
  }
}

function assertSafeServiceHomeForRemoval(serviceHome: string): void {
  const resolved = path.resolve(serviceHome);
  const home = path.resolve(homedir());
  if (resolved === '/' || resolved === home || resolved.length < home.length + 2 || resolved === path.dirname(home)) {
    throw new Error(`refusing to remove unsafe serviceHome path: ${resolved}`);
  }
}

function launchAgentTarget(label: string): string {
  return `${launchdDomain()}/${label}`;
}

function launchdDomain(): string {
  return `gui/${process.getuid?.() ?? 501}`;
}

async function writeLaunchdPlistFileAsync(input: {
  label: string;
  serviceHome: string;
  dataDir: string;
  port: number;
  metadataUrl?: string;
}): Promise<string> {
  const plistPath = path.join(homedir(), 'Library', 'LaunchAgents', `${input.label}.plist`);
  const content = renderLaunchdPlist({
    label: input.label,
    nodePath: path.join(input.serviceHome, 'runtime', 'node'),
    supervisorPath: path.join(input.serviceHome, 'runtime', 'supervisor.mjs'),
    serviceHome: input.serviceHome,
    dataDir: input.dataDir,
    port: input.port,
    logPath: path.join(input.serviceHome, 'logs', 'service.log'),
    ...(input.metadataUrl ? { metadataUrl: input.metadataUrl } : {}),
  });
  await writeAtomic(plistPath, content, 0o644);
  return plistPath;
}

async function installUrlForwarder(serviceHome: string, port: number): Promise<void> {
  const appDir = path.join(serviceHome, 'url-handler', LOGIN_FORWARDER_BUNDLE_NAME);
  const contents = path.join(appDir, 'Contents');
  await writeAtomic(path.join(contents, 'Info.plist'), renderLoginForwarderInfoPlist(), 0o644);
  await writeAtomic(path.join(contents, 'MacOS', 'forwarder'), renderLoginForwarderScript(port), 0o755);
  const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  if (existsSync(lsregister)) runQuiet(lsregister, ['-f', appDir]);
}

async function uninstallUrlForwarder(serviceHome: string): Promise<void> {
  const appDir = path.join(serviceHome, 'url-handler', LOGIN_FORWARDER_BUNDLE_NAME);
  const lsregister = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister';
  if (existsSync(lsregister) && existsSync(appDir)) runQuiet(lsregister, ['-u', appDir]);
}

async function waitForHealth(url: string, expectedVersion: string | null, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (response.ok) {
        const body = (await response.json()) as { ok?: boolean; version?: string };
        if (body.ok === true && (expectedVersion == null || body.version === expectedVersion)) return true;
      }
    } catch {
      // Not listening yet.
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

function openBrowserUrl(url: string): void {
  if (process.platform === 'darwin') runQuiet('/usr/bin/open', [url]);
}

/**
 * How the installer names what it just did. The curl command is run on Macs
 * that already have the service as often as on Macs that do not, to upgrade
 * or after the service stopped, and "installation complete" is the wrong
 * thing to tell someone who already had this version.
 */
export function installOutcomeTitle(previousVersion: string | undefined, version: string): string {
  if (previousVersion === version) return `本地服务已重新启动（v${version}）`;
  if (previousVersion) return `本地服务已从 v${previousVersion} 升级到 v${version}`;
  return `本地服务安装完成（v${version}）`;
}

export async function runInstallCli(argv: readonly string[]): Promise<number> {
  const { command, flags } = parseInstallArgs(argv);
  const serviceHome = path.resolve(stringFlag(flags, 'service-home', process.env.OD_SERVICE_HOME || path.join(homedir(), '.onedesign-service')));
  // Persisted install settings (written on install) so uninstall/start/stop find
  // the exact label/port even when flags were not passed again. Its version is
  // what was installed before this run.
  let persisted: { version?: string; label?: string; port?: number; dataDir?: string } = {};
  try {
    persisted = JSON.parse(await readFile(path.join(serviceHome, 'service.json'), 'utf8')) as typeof persisted;
  } catch {
    persisted = {};
  }
  const previousVersion = typeof persisted.version === 'string' ? persisted.version : undefined;
  const dataDir = path.resolve(stringFlag(flags, 'data-dir', process.env.OD_DATA_DIR || persisted.dataDir || defaultServiceDataDir()));
  const port = Number(stringFlag(flags, 'port', process.env.OD_PORT || String(persisted.port ?? DEFAULT_PORT))) || DEFAULT_PORT;
  const label = stringFlag(flags, 'label', process.env.OD_SERVICE_LABEL || persisted.label || DEFAULT_LABEL);
  const url = `http://127.0.0.1:${port}`;
  const metadataUrl = typeof flags['metadata-url'] === 'string' ? flags['metadata-url'] : (process.env.OD_SERVICE_UPDATE_METADATA_URL || undefined);
  const skipLaunchd = flags['skip-launchd'] === true || process.env.OD_SERVICE_SKIP_LAUNCHD === '1';
  const skipUrlScheme = flags['skip-url-scheme'] === true || process.env.OD_SERVICE_SKIP_URL_SCHEME === '1';

  if (command === 'help' || command === '--help' || command === '-h') {
    process.stdout.write(`Usage: node install.mjs <install|uninstall|start|stop|status> [options]
Options:
  --service-home <dir>   Code/symlink home (default: ~/.onedesign-service)
  --data-dir <dir>       Daemon OD_DATA_DIR (default: desktop oneDesign release data root)
  --port <n>             Loopback port (default: 7456)
  --label <label>        launchd label (default: com.onedesign.service)
  --metadata-url <url>   service-metadata.json feed override
  --no-open              Do not open browser after install
  --skip-url-scheme      Do not register the onedesign:// login forwarder
  --skip-launchd         Do not touch launchd (for tests)
`);
    return 0;
  }

  if (command === 'install') {
    const moduleDir = path.dirname(fileURLToPath(import.meta.url));
    const payloadRoot = path.dirname(moduleDir);
    if (!(await isCompletePayload(payloadRoot))) {
      throw new Error(`install.mjs payload root is incomplete: ${payloadRoot}`);
    }
    const release = JSON.parse(await readFile(path.join(payloadRoot, 'release.json'), 'utf8')) as { version: string };
    const version = stringFlag(flags, 'version', release.version);
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version) || version.includes('..')) {
      throw new Error(`invalid service version: ${version}`);
    }

    await mkdir(path.join(serviceHome, 'versions'), { recursive: true });
    await mkdir(path.join(serviceHome, 'runtime'), { recursive: true });
    await mkdir(path.join(serviceHome, 'logs'), { recursive: true });
    await mkdir(dataDir, { recursive: true });

    const destDir = path.join(serviceHome, 'versions', version);
    if (!(await isCompletePayload(destDir, version))) {
      await rm(destDir, { recursive: true, force: true });
      await moveDir(payloadRoot, destDir);
    }

    // Stable supervisor runtime lives outside version directories.
    await copyAtomic(path.join(destDir, 'node', 'bin', 'node'), path.join(serviceHome, 'runtime', 'node'), 0o755);
    await copyAtomic(path.join(destDir, 'service', 'supervisor.mjs'), path.join(serviceHome, 'runtime', 'supervisor.mjs'), 0o644);
    await copyAtomic(path.join(destDir, 'service', 'install.mjs'), path.join(serviceHome, 'runtime', 'install.mjs'), 0o644);

    // Point `previous` at the outgoing current target so rollback works after manual reinstall too.
    const { realpath } = await import('node:fs/promises');
    let priorCurrent: string | null = null;
    try { priorCurrent = await realpath(path.join(serviceHome, 'current')); } catch { priorCurrent = null; }
    if (priorCurrent != null && priorCurrent !== destDir) {
      await replaceSymlink(priorCurrent, path.join(serviceHome, 'previous'));
    }
    await replaceSymlink(destDir, path.join(serviceHome, 'current'));

    const odShim = [
      '#!/bin/sh',
      `export OD_DAEMON_URL=${JSON.stringify(url)}`,
      `export OD_SERVICE_HOME=${JSON.stringify(serviceHome)}`,
      `exec ${JSON.stringify(path.join(serviceHome, 'runtime', 'node'))} ${JSON.stringify(path.join(serviceHome, 'current', 'app', 'apps', 'daemon', 'bin', 'od.mjs'))} "$@"`,
      '',
    ].join('\n');
    await writeAtomic(path.join(serviceHome, 'bin', 'od'), odShim, 0o755);

    await writeAtomic(path.join(serviceHome, 'service.json'), JSON.stringify({
      version,
      port,
      dataDir,
      label,
      url,
      serviceHome,
      installedAt: new Date().toISOString(),
    }, null, 2), 0o644);

    if (!skipUrlScheme) {
      await installUrlForwarder(serviceHome, port);
    }

    if (!skipLaunchd) {
      const plistPath = await writeLaunchdPlistFileAsync({
        label,
        serviceHome,
        dataDir,
        port,
        ...(metadataUrl ? { metadataUrl } : {}),
      });
      /*
       * This replaces the loaded instance, and on an upgrade that instance is
       * the running service. `bootout` returns before it has finished shutting
       * down, and a `bootstrap` issued in that window is refused, so the
       * handoff has to wait for launchd to let go first. Issuing the two back
       * to back took the service down on upgrade and left nothing registered
       * to bring it back (2026-12-29).
       */
      const registered = await reregisterLaunchAgent({
        target: launchAgentTarget(label),
        domain: launchdDomain(),
        plistPath,
        run: runQuiet,
      });
      if (!registered.ok) {
        process.stderr.write(`[oneDesign] 本地服务未启动：无法在 launchd 注册（launchctl：${registered.detail}）。\n`);
        process.stderr.write(`[oneDesign] 可手动执行：launchctl bootstrap ${launchdDomain()} ${plistPath}\n`);
        return 1;
      }
      process.stdout.write(`[oneDesign] 等待本地服务就绪 (${url}) …\n`);
      const ok = await waitForHealth(url, version, 90_000);
      if (!ok) {
        process.stderr.write(`[oneDesign] 服务在 90 秒内未就绪，请查看日志：${path.join(serviceHome, 'logs', 'service.log')}\n`);
        return 1;
      }
    }

    process.stdout.write(`\n[oneDesign] ${installOutcomeTitle(previousVersion, version)}\n`);
    process.stdout.write(`  浏览器访问：${url}\n`);
    process.stdout.write(`  数据目录：  ${dataDir}\n`);
    process.stdout.write(`  服务目录：  ${serviceHome}\n`);
    process.stdout.write(`  日志文件：  ${path.join(serviceHome, 'logs', 'service.log')}\n`);
    process.stdout.write(`  命令行 od： ${path.join(serviceHome, 'bin', 'od')}\n`);
    if (flags['no-open'] !== true && process.env.OD_SERVICE_NO_OPEN !== '1') openBrowserUrl(url);
    return 0;
  }

  if (command === 'uninstall') {
    assertSafeServiceHomeForRemoval(serviceHome);
    if (!skipLaunchd) {
      runQuiet('launchctl', ['bootout', launchAgentTarget(label)]);
      runQuiet('launchctl', ['unload', path.join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`)]);
      await rm(path.join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`), { force: true });
    }
    if (!skipUrlScheme) {
      await uninstallUrlForwarder(serviceHome);
    }
    if (existsSync(serviceHome)) {
      await rm(serviceHome, { recursive: true, force: true, maxRetries: 3 });
    }
    process.stdout.write(`[oneDesign] 本地服务已卸载。项目与文档数据保留在：${dataDir}\n`);
    return 0;
  }

  if (command === 'start' || command === 'stop') {
    if (skipLaunchd) return 0;
    if (command === 'start') {
      runQuiet('launchctl', ['bootstrap', `gui/${process.getuid?.() ?? 501}`, path.join(homedir(), 'Library', 'LaunchAgents', `${label}.plist`)]);
      runQuiet('launchctl', ['kickstart', launchAgentTarget(label)]);
    } else {
      runQuiet('launchctl', ['bootout', launchAgentTarget(label)]);
    }
    return 0;
  }

  if (command === 'status') {
    let healthy = false;
    let version: string | null = null;
    try {
      const response = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(2500) });
      if (response.ok) {
        const body = (await response.json()) as { ok?: boolean; version?: string };
        healthy = body.ok === true;
        version = body.version ?? null;
      }
    } catch {
      healthy = false;
    }
    process.stdout.write(JSON.stringify({ running: healthy, version, url, serviceHome }, null, 2) + '\n');
    return healthy ? 0 : 1;
  }

  process.stderr.write(`unknown install.mjs command: ${command}\n`);
  return 2;
}

const isDirectRun = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isDirectRun) {
  runInstallCli(process.argv.slice(2))
    .then((code) => { process.exitCode = code; })
    .catch((error) => {
      process.stderr.write(`[oneDesign] 安装器执行失败：${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    });
}
