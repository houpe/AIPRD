import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import { renderBootstrapInstallScript } from "@/mac/service/scripts.js";

const execFileAsync = promisify(execFile);

const VERSION = "0.27.7-e2e.9";
const OLDER_VERSION = "0.27.7-e2e.8";
const PORT = "17460";
const URL = `http://127.0.0.1:${PORT}`;
const TARBALL_URL = "https://example.invalid/onedesign-0.27.7-e2e.9-mac-arm64-service.tar.gz";
const SHA256 = "c7ad17fac758b9686deb5baaae8a6b416d86a4500843e084d48a4b86dcdfec9d";

const onBash = process.platform === "win32" ? it.skip : it;
const roots: string[] = [];

type Machine = {
  installed?: string;
  /** Answer of `GET /api/health`; `null` means nothing is listening. Defaults to healthy on the installed version. */
  health?: string | null;
  /** Exit code of the installed service's own installer, used when the service is not running. */
  repairExit?: number;
};

/**
 * A Mac as the bootstrap script sees it. `curl` and `open` are stand-ins that
 * log their calls; a download always fails, since the script must not reach the
 * network for the cases where it has no business downloading at all.
 */
function machine(options: Machine) {
  const root = mkdtempSync(join(tmpdir(), "od-bootstrap-"));
  roots.push(root);
  const serviceHome = join(root, "svc");
  const standIns = join(root, "bin");
  const log = join(root, "calls.log");
  mkdirSync(serviceHome);
  mkdirSync(standIns);
  writeFileSync(log, "");

  const health = options.health === undefined
    ? `{"ok":true,"version":"${options.installed ?? VERSION}","reporter":{"status":"active"}}`
    : options.health;
  writeFileSync(
    join(standIns, "curl"),
    [
      "#!/bin/bash",
      'if [ "$1" = "-fsS" ]; then',
      // The probe is `curl -fsS -m 2 <url>`: record the url, not the timeout.
      `  echo "health $4" >> "${log}"`,
      `  printf '%s' '${health ?? ""}'`,
      `  exit ${health === null ? 7 : 0}`,
      "fi",
      `  echo "download $*" >> "${log}"`,
      "  exit 22",
      "",
    ].join("\n"),
  );
  writeFileSync(join(standIns, "open"), `#!/bin/bash\necho "open $*" >> "${log}"\n`);
  chmodSync(join(standIns, "curl"), 0o755);
  chmodSync(join(standIns, "open"), 0o755);

  if (options.installed) {
    const versionDir = join(serviceHome, "versions", options.installed);
    mkdirSync(join(versionDir, "node", "bin"), { recursive: true });
    mkdirSync(join(versionDir, "service"), { recursive: true });
    symlinkSync(versionDir, join(serviceHome, "current"));
    writeFileSync(join(versionDir, "service", "install.mjs"), "// stand-in for the installed service's installer\n");
    const repairExit = options.repairExit ?? 0;
    writeFileSync(
      join(versionDir, "node", "bin", "node"),
      `#!/bin/bash\necho "node $*" >> "${log}"\nexit ${repairExit}\n`,
    );
    chmodSync(join(versionDir, "node", "bin", "node"), 0o755);
  }

  const scriptPath = join(root, "install-service.sh");
  writeFileSync(
    scriptPath,
    renderBootstrapInstallScript({ version: VERSION, tarballUrl: TARBALL_URL, tarballSha256: SHA256, port: Number(PORT) }),
  );

  const run = async (env: Record<string, string> = {}) => {
    const childEnv = {
      HOME: join(root, "home"),
      PATH: `${standIns}:/usr/bin:/bin:/usr/sbin:/sbin`,
      // A Terminal-like UTF-8 locale: under it, the bash 3.2 macOS ships folds
      // the byte after an unbraced variable into the variable's name.
      LANG: "C.UTF-8",
      OD_SERVICE_HOME: serviceHome,
      OD_PORT: PORT,
      ...env,
    };
    try {
      const result = await execFileAsync("bash", [scriptPath], { env: childEnv });
      return { code: 0, output: result.stdout + result.stderr };
    } catch (error) {
      const failure = error as { code?: number; stdout?: string; stderr?: string };
      return { code: failure.code ?? -1, output: (failure.stdout ?? "") + (failure.stderr ?? "") };
    }
  };
  const calls = (): string[] => readFileSync(log, "utf8").split("\n").filter(Boolean);

  return { run, calls, serviceHome };
}

afterEach(() => {
  while (roots.length) rmSync(roots.pop()!, { recursive: true, force: true });
});

describe("bootstrap install script", () => {
  onBash("does nothing but open the app when this version is installed and running", async () => {
    const mac = machine({ installed: VERSION });

    const result = await mac.run();

    expect(result.code).toBe(0);
    expect(result.output).toContain("已安装并且正在运行");
    expect(result.output).toContain("无需重复安装");
    expect(result.output).toContain(URL);
    expect(mac.calls()).toEqual([`health ${URL}/api/health`, `open ${URL}`]);
  });

  onBash("leaves the browser alone when asked to", async () => {
    const mac = machine({ installed: VERSION });

    const result = await mac.run({ OD_SERVICE_NO_OPEN: "1" });

    expect(result.code).toBe(0);
    expect(mac.calls()).toEqual([`health ${URL}/api/health`]);
  });

  onBash("restarts an installed service that is not running without downloading again", async () => {
    const mac = machine({ installed: VERSION, health: null });

    const result = await mac.run({ OD_SERVICE_NO_OPEN: "1" });

    expect(result.code).toBe(0);
    expect(result.output).toContain("已安装 v" + VERSION);
    expect(result.output).toContain("没有在运行，正在重新启动");
    expect(mac.calls()).toEqual([
      `health ${URL}/api/health`,
      `node ${mac.serviceHome}/current/service/install.mjs install --version ${VERSION}`,
    ]);
  });

  onBash("downloads when the installed copy cannot restart itself", async () => {
    const mac = machine({ installed: VERSION, health: null, repairExit: 1 });

    const result = await mac.run({ OD_SERVICE_NO_OPEN: "1" });

    expect(result.output).toContain("本地安装似乎不完整，改为重新下载安装");
    expect(result.code).toBe(22);
    const download = mac.calls().find((call) => call.startsWith("download "));
    expect(download).toContain(TARBALL_URL);
    expect(download).toContain("--connect-timeout 20");
  });

  onBash("says it is upgrading when an older version is installed", async () => {
    const mac = machine({ installed: OLDER_VERSION });

    const result = await mac.run({ OD_SERVICE_NO_OPEN: "1" });

    expect(result.output).toContain(`检测到已安装 v${OLDER_VERSION}，准备升级到 v${VERSION}`);
    expect(mac.calls().some((call) => call.startsWith("download "))).toBe(true);
  });

  onBash("installs from scratch when nothing is installed", async () => {
    const mac = machine({});

    const result = await mac.run({ OD_SERVICE_NO_OPEN: "1" });

    expect(result.output).toContain(`未检测到本地服务，开始安装 v${VERSION}`);
    expect(mac.calls().some((call) => call.startsWith("download "))).toBe(true);
  });

  it("still pins the package and needs no jq", () => {
    const script = renderBootstrapInstallScript({ version: VERSION, tarballUrl: TARBALL_URL, tarballSha256: SHA256 });

    expect(script).toContain(`TARBALL_URL="\${OD_SERVICE_TARBALL_URL:-${TARBALL_URL}}"`);
    expect(script).toContain(`EXPECTED_SHA256="\${OD_SERVICE_TARBALL_SHA256:-${SHA256}}"`);
    expect(script).not.toContain("jq");
  });

  // Holds on every platform, where running the script only catches it on a
  // Mac: bash 3.2 there reads `$VERSION，` as a variable named "VERSION" plus
  // the comma's first byte.
  it("braces every variable that touches a non-ASCII character", () => {
    const script = renderBootstrapInstallScript({ version: VERSION, tarballUrl: TARBALL_URL, tarballSha256: SHA256 });

    expect(script.match(/\$[A-Za-z_][A-Za-z0-9_]*(?=[^\x00-\x7F])/g)).toBeNull();
  });
});
