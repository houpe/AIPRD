import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { chmod, cp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';

import { build as esbuildBuild } from 'esbuild';
import { createPackageManagerInvocation } from '@open-design/platform';
import { SERVICE_UPDATE_RELEASE_TAG } from '@open-design/contracts';

import { WORKSPACE_ROOT } from '../../config/index.js';
import { execFileAsync } from '../commands.js';
import { copyBundledResourceTrees, packBundledDshRuntime } from '../../resources/index.js';
import { copyOptionalVelaCliBinary } from '../../vela-cli.js';
import {
  DEFAULT_SERVICE_PORT,
  DEFAULT_SERVICE_REPO,
  buildServiceFeedMetadata,
  collectDaemonExternalDependencies,
  collectDaemonWorkspaceDependencies,
  serviceArchiveBaseName,
  serviceMetadataFileName,
  shouldIncludeServiceWebOutEntry,
} from './layout.js';
import {
  renderBootstrapInstallScript,
  renderInstallCommandScript,
  renderUninstallCommandScript,
} from './scripts.js';

const execFileText = promisify(execFile);

export type MacServiceBuildOptions = {
  version: string;
  outDir?: string;
  workspaceRoot?: string;
  repo?: string;
  releaseTag?: string;
  skipPrebuild?: boolean;
  skipNativeSmoke?: boolean;
  metadataUrl?: string | null;
};

export type MacServiceBuildResult = {
  version: string;
  platform: 'darwin';
  arch: 'arm64';
  outDir: string;
  tarPath: string;
  tarName: string;
  tarSha256: string;
  tarSize: number;
  installerZipPath: string;
  installerZipName: string;
  bootstrapScriptPath: string;
  metadataPath: string;
  metadata: ReturnType<typeof buildServiceFeedMetadata>;
};

export async function sha256OfFile(filePath: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filePath)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function pathExists(target: string): Promise<boolean> {
  try {
    await stat(target);
    return true;
  } catch {
    return false;
  }
}

async function runPnpmAt(workspaceRoot: string, args: string[], extraEnv: NodeJS.ProcessEnv = {}): Promise<void> {
  const invocation = createPackageManagerInvocation(args, process.env);
  await execFileAsync(invocation.command, invocation.args, {
    cwd: workspaceRoot,
    env: {
      ...process.env,
      ...extraEnv,
      PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
    },
    windowsVerbatimArguments: invocation.windowsVerbatimArguments,
  });
}

/** Remove `.DS_Store` and node_modules sourcemaps to keep the service archive lean. */
async function cleanStageTree(root: string): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === '.cache') {
        await rm(full, { recursive: true, force: true });
        continue;
      }
      await cleanStageTree(full);
    } else if (entry.name === '.DS_Store' || entry.name.endsWith('.map')) {
      await rm(full, { force: true }).catch(() => undefined);
    }
  }
}

async function pruneNodeOnlyArm64Binaries(appNodeModules: string): Promise<void> {
  // onnxruntime-node ships all OS/arch slices in one package (208 MB raw); keep darwin/arm64 only.
  const onnxBin = join(appNodeModules, 'onnxruntime-node', 'bin', 'napi-v3');
  if (await pathExists(onnxBin)) {
    for (const sub of ['linux', 'win32', 'darwin/x64', 'darwin/universal']) {
      await rm(join(onnxBin, sub), { recursive: true, force: true });
    }
  }
  // node-pty prebuilds bundle win32 .exe/.dll/.pdb files (~58 MB) unused on macOS.
  const ptyPrebuilds = join(appNodeModules, 'node-pty', 'prebuilds');
  if (await pathExists(ptyPrebuilds)) {
    for (const sub of ['win32-arm64', 'win32-x64', 'win32-ia32', 'darwin-x64', 'linux-x64', 'linux-arm64']) {
      await rm(join(ptyPrebuilds, sub), { recursive: true, force: true });
    }
  }
}

async function ensureFseventsPackage(workspaceRoot: string, appDir: string): Promise<void> {
  const target = join(appDir, 'node_modules', 'fsevents');
  const targetBinding = join(target, 'fsevents.node');
  if (existsSync(targetBinding)) return;
  try {
    const daemonRequire = createRequire(join(workspaceRoot, 'apps', 'daemon', 'package.json'));
    const chokidarRequire = createRequire(daemonRequire.resolve('chokidar/package.json'));
    const sourceRoot = dirname(chokidarRequire.resolve('fsevents/package.json'));
    await rm(target, { recursive: true, force: true });
    await cp(sourceRoot, target, { recursive: true, dereference: true });
  } catch {
    // chokidar falls back to non-native watchers when fsevents is absent.
  }
}

async function packWorkspaceTarballs(
  workspaceRoot: string,
  tarballsDir: string,
  packages: Array<{ name: string; directory: string }>,
): Promise<Record<string, string>> {
  await mkdir(tarballsDir, { recursive: true });
  const result: Record<string, string> = {};
  for (const pkg of packages) {
    const before = new Set(await readdir(tarballsDir));
    await runPnpmAt(workspaceRoot, ['-C', pkg.directory, 'pack', '--pack-destination', tarballsDir]);
    const after = (await readdir(tarballsDir)).filter((file) => !before.has(file));
    if (after.length !== 1 || after[0] == null) {
      throw new Error(`expected one pnpm pack tarball for ${pkg.name}, got ${after.length}`);
    }
    result[pkg.name] = `file:./.tarballs/${after[0]}`;
  }
  return result;
}

export async function bundleServiceRuntimeScripts(workspaceRoot: string): Promise<{
  supervisor: string;
  install: string;
}> {
  const runtimeDir = join(workspaceRoot, 'tools', 'pack', 'src', 'mac', 'service', 'runtime');
  const compileOne = async (entryName: string): Promise<string> => {
    const result = await esbuildBuild({
      entryPoints: [join(runtimeDir, entryName)],
      bundle: true,
      format: 'esm',
      platform: 'node',
      target: 'node24',
      write: false,
      logLevel: 'warning',
    });
    const text = result.outputFiles?.[0]?.text;
    if (text == null) throw new Error(`esbuild produced no output for ${entryName}`);
    return text;
  };
  const [supervisor, install] = await Promise.all([
    compileOne('supervisor.ts'),
    compileOne('install.ts'),
  ]);
  return { supervisor, install };
}

async function runPrebuilds(workspaceRoot: string): Promise<void> {
  // 1. Build daemon and all its upstream workspace packages.
  await runPnpmAt(workspaceRoot, ['--filter', '@open-design/daemon^...', 'run', 'build']);
  await runPnpmAt(workspaceRoot, ['--filter', '@open-design/daemon', 'run', 'build']);
  // 2. Build web upstream workspace packages (contracts, components, etc.).
  await runPnpmAt(workspaceRoot, ['--filter', '@open-design/web^...', 'run', 'build']);
  // 3. Static-export apps/web into apps/web/out with service-specific public flags.
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NODE_ENV: 'production',
    NEXT_PUBLIC_ONEDESIGN_SERVICE: '1',
    OD_WEB_PROD: '1',
    OD_WEB_DIST_DIR: '.next-service',
    PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
  };
  delete env.OD_WEB_OUTPUT_MODE;
  delete env.OD_WEB_STANDALONE_ROOT;
  await execFileText('pnpm', ['--filter', '@open-design/web', 'exec', 'next', 'build'], {
    cwd: workspaceRoot,
    env,
    maxBuffer: 32 * 1024 * 1024,
  });
}

async function smokeTestNativeModules(nodeBin: string, appDir: string): Promise<void> {
  const script = [
    "const { createRequire } = require('node:module');",
    `const req = createRequire(${JSON.stringify(join(appDir, 'package.json'))});`,
    "const Database = req('better-sqlite3');",
    "const db = new Database(':memory:'); db.exec('CREATE TABLE t (v TEXT)'); db.prepare('INSERT INTO t VALUES (?)').run('ok'); db.close();",
    "req('sharp');",
    "req('node-pty');",
    "process.stdout.write('native-modules-ok\\n');",
  ].join('\n');
  const { stdout } = await execFileText(nodeBin, ['-e', script], {
    env: { PATH: '/usr/bin:/bin', HOME: process.env.HOME ?? '/tmp' },
  });
  if (!String(stdout).includes('native-modules-ok')) {
    throw new Error(`bundled Node failed native module smoke check: ${String(stdout)}`);
  }
}

export async function buildMacServicePackage(
  options: MacServiceBuildOptions,
): Promise<MacServiceBuildResult> {
  const workspaceRoot = resolve(options.workspaceRoot ?? WORKSPACE_ROOT);
  const version = options.version.trim();
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(version) || version.includes('..')) {
    throw new Error(`invalid service release version: ${version}`);
  }
  if (process.platform !== 'darwin' || process.arch !== 'arm64') {
    throw new Error(`mac arm64 service build must run on darwin/arm64 (got ${process.platform}/${process.arch})`);
  }
  if (!process.version.startsWith('v24.')) {
    throw new Error(`service build requires Node 24 runtime (got ${process.version})`);
  }

  if (options.skipPrebuild !== true) {
    await runPrebuilds(workspaceRoot);
  }

  const daemonPkgDir = join(workspaceRoot, 'apps', 'daemon');
  const webOutDir = join(workspaceRoot, 'apps', 'web', 'out');
  if (!(await pathExists(join(daemonPkgDir, 'dist', 'cli.js')))) {
    throw new Error('apps/daemon/dist/cli.js missing; run daemon build first or omit --skip-prebuild');
  }
  if (!(await pathExists(join(webOutDir, 'index.html')))) {
    throw new Error('apps/web/out/index.html missing; run static web export first or omit --skip-prebuild');
  }

  const outDir = resolve(options.outDir ?? join(workspaceRoot, '.tmp', 'tools-pack', 'service', version));
  await mkdir(outDir, { recursive: true });
  const stageDir = join(outDir, '_stage');
  const tarballsDir = join(outDir, '_tarballs');
  await rm(stageDir, { recursive: true, force: true });
  await rm(tarballsDir, { recursive: true, force: true });

  const appDir = join(stageDir, 'app');
  await mkdir(join(appDir, 'apps', 'daemon'), { recursive: true });
  await mkdir(join(appDir, 'apps', 'web'), { recursive: true });

  // 1. Daemon dist + bin (plain tsc ESM output).
  await cp(join(daemonPkgDir, 'dist'), join(appDir, 'apps', 'daemon', 'dist'), { recursive: true });
  await cp(join(daemonPkgDir, 'bin'), join(appDir, 'apps', 'daemon', 'bin'), { recursive: true });
  await cp(join(daemonPkgDir, 'package.json'), join(appDir, 'apps', 'daemon', 'package.json'));

  // 2. Static-exported web UI (browser-service builds omit offline draw.io — see layout.ts).
  await cp(webOutDir, join(appDir, 'apps', 'web', 'out'), {
    recursive: true,
    filter: (src) => {
      const relPosix = relative(webOutDir, src).split(sep).join('/');
      return relPosix === '' || shouldIncludeServiceWebOutEntry(relPosix);
    },
  });
  await cp(join(workspaceRoot, 'apps', 'web', 'package.json'), join(appDir, 'apps', 'web', 'package.json'));

  // 3. Read-only resource trees (skills, templates, design-systems, plugins, etc.).
  const resourceRoot = join(appDir, 'resources');
  await copyBundledResourceTrees({ workspaceRoot, resourceRoot });
  await packBundledDshRuntime({ workspaceRoot, resourceRoot });
  await copyOptionalVelaCliBinary({
    platform: 'mac',
    requireBundled: false,
    resourceRoot,
  });

  // 4. Bundled Node 24 arm64 binary (same binary native modules compile against).
  const stageNodeBin = join(stageDir, 'node', 'bin', 'node');
  await mkdir(dirname(stageNodeBin), { recursive: true });
  await cp(process.execPath, stageNodeBin);
  await chmod(stageNodeBin, 0o755);

  // 5. Production node_modules under app/ so Node resolution from app/apps/daemon/dist walks up to app/node_modules.
  const workspacePackages = await collectDaemonWorkspaceDependencies(workspaceRoot);
  const externalDeps = await collectDaemonExternalDependencies(workspaceRoot);
  const tarballDeps = await packWorkspaceTarballs(workspaceRoot, tarballsDir, workspacePackages);

  const appPackageJson = {
    name: 'onedesign-browser-service',
    version: '0.0.0',
    private: true,
    type: 'module',
    dependencies: {
      ...externalDeps,
      ...tarballDeps,
    },
  };
  // Move tarballs inside app/.tarballs temporarily so file:./.tarballs/* resolves under app/.
  await cp(tarballsDir, join(appDir, '.tarballs'), { recursive: true });
  await writeFile(join(appDir, 'package.json'), `${JSON.stringify(appPackageJson, null, 2)}\n`, 'utf8');

  const npmEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${dirname(process.execPath)}:${process.env.PATH ?? ''}`,
  };
  await execFileText('npm', ['install', '--omit=dev', '--no-package-lock', '--no-audit', '--no-fund'], {
    cwd: appDir,
    env: npmEnv,
    maxBuffer: 32 * 1024 * 1024,
  });
  await rm(join(appDir, '.tarballs'), { recursive: true, force: true });
  await ensureFseventsPackage(workspaceRoot, appDir);
  await pruneNodeOnlyArm64Binaries(join(appDir, 'node_modules'));

  // 6. Supervisor + installer compiled to standalone .mjs (Node builtins only).
  const runtimeScripts = await bundleServiceRuntimeScripts(workspaceRoot);
  await mkdir(join(stageDir, 'service'), { recursive: true });
  await writeFile(join(stageDir, 'service', 'supervisor.mjs'), runtimeScripts.supervisor, 'utf8');
  await writeFile(join(stageDir, 'service', 'install.mjs'), runtimeScripts.install, 'utf8');
  await writeFile(join(stageDir, 'release.json'), `${JSON.stringify({
    schemaVersion: 1,
    version,
    platform: 'darwin',
    arch: 'arm64',
    nodeVersion: process.version,
    builtAt: new Date().toISOString(),
  }, null, 2)}\n`, 'utf8');

  await cleanStageTree(stageDir);

  if (options.skipNativeSmoke !== true) {
    await smokeTestNativeModules(stageNodeBin, appDir);
  }

  // 7. Deterministic-ish archive without macOS AppleDouble metadata.
  const tarName = `${serviceArchiveBaseName(version)}.tar.gz`;
  const tarPath = join(outDir, tarName);
  await rm(tarPath, { force: true });
  await execFileAsync('/usr/bin/tar', ['-czf', tarPath, '-C', stageDir, '.'], {
    env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  const tarSha256 = await sha256OfFile(tarPath);
  const tarSize = (await stat(tarPath)).size;

  const releaseTag = options.releaseTag ?? SERVICE_UPDATE_RELEASE_TAG;
  const metadata = buildServiceFeedMetadata({
    version,
    tarFileName: tarName,
    tarSha256,
    tarSize,
    repo: options.repo ?? DEFAULT_SERVICE_REPO,
    releaseTag,
  });
  const metadataPath = join(outDir, serviceMetadataFileName());
  await writeFile(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`, 'utf8');

  const bootstrapScriptPath = join(outDir, 'install-service.sh');
  await writeFile(bootstrapScriptPath, renderBootstrapInstallScript({
    version,
    tarballUrl: metadata.service.url,
    tarballSha256: tarSha256,
    port: DEFAULT_SERVICE_PORT,
  }), { encoding: 'utf8', mode: 0o755 });
  await chmod(bootstrapScriptPath, 0o755);

  // 8. Double-clickable installer zip (service.tar.gz + .command entrypoints + instructions).
  const installerBase = `${serviceArchiveBaseName(version)}-installer`;
  const installerStage = join(outDir, '_installer');
  await rm(installerStage, { recursive: true, force: true });
  await mkdir(installerStage, { recursive: true });
  await cp(tarPath, join(installerStage, 'service.tar.gz'));
  await writeFile(join(installerStage, '安装 oneDesign 服务.command'), renderInstallCommandScript(version), {
    encoding: 'utf8', mode: 0o755,
  });
  await writeFile(join(installerStage, '卸载 oneDesign 服务.command'), renderUninstallCommandScript(), {
    encoding: 'utf8', mode: 0o755,
  });
  await chmod(join(installerStage, '安装 oneDesign 服务.command'), 0o755);
  await chmod(join(installerStage, '卸载 oneDesign 服务.command'), 0o755);
  await writeFile(join(installerStage, '安装说明.txt'), [
    `oneDesign 浏览器版（本地常驻服务） v${version} — macOS Apple Silicon (arm64)`,
    '',
    '【推荐安装方式（无 Gatekeeper 拦截）】',
    '在「终端」中粘贴并回车：',
    `curl -fsSL https://github.com/${options.repo ?? DEFAULT_SERVICE_REPO}/releases/download/${encodeURIComponent(releaseTag)}/install-service.sh | bash`,
    '',
    '【图形方式】',
    '右键「安装 oneDesign 服务.command」→「打开」→「打开」即可。',
    '',
    '安装完成后会自动打开浏览器 http://127.0.0.1:7456（开机自动启动，无需打开终端）。',
    '后续升级在网页右上角主页「检查更新」点击更新即可，更新完成后页面会自动刷新。',
    '卸载请运行「卸载 oneDesign 服务.command」，卸载不会删除你的项目与文档数据。',
    '',
  ].join('\n'), 'utf8');

  const installerZipName = `${installerBase}.zip`;
  const installerZipPath = join(outDir, installerZipName);
  await rm(installerZipPath, { force: true });
  await execFileAsync('ditto', ['-c', '-k', '--sequesterRsrc', '.', installerZipPath], {
    cwd: installerStage,
  });
  await rm(installerStage, { recursive: true, force: true });
  await rm(tarballsDir, { recursive: true, force: true });

  // Keep `_stage` out of the deliverables directory's root listing noise by removing after archiving.
  await rm(stageDir, { recursive: true, force: true });

  return {
    version,
    platform: 'darwin',
    arch: 'arm64',
    outDir,
    tarPath,
    tarName,
    tarSha256,
    tarSize,
    installerZipPath,
    installerZipName,
    bootstrapScriptPath,
    metadataPath,
    metadata,
  };
}
