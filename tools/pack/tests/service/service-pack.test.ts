import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

import { describe, expect, it } from "vitest";

import { WORKSPACE_ROOT } from "@/config/index.js";
import {
  buildServiceFeedMetadata,
  collectDaemonExternalDependencies,
  collectDaemonWorkspaceDependencies,
  shouldIncludeServiceWebOutEntry,
} from "@/mac/service/layout.js";
import {
  renderBootstrapInstallScript,
  renderLaunchdPlist,
  renderLoginForwarderScript,
} from "@/mac/service/scripts.js";
import { bundleServiceRuntimeScripts } from "@/mac/service/build.js";

const execFileAsync = promisify(execFile);

describe("mac browser-service packaging helpers", () => {
  it("omits top-level draw.io from service web assets but keeps other static paths", () => {
    expect(shouldIncludeServiceWebOutEntry("drawio")).toBe(false);
    expect(shouldIncludeServiceWebOutEntry("drawio/32.8.8-local/index.html")).toBe(false);
    expect(shouldIncludeServiceWebOutEntry("index.html")).toBe(true);
    expect(shouldIncludeServiceWebOutEntry("_next/static/chunks/a.js")).toBe(true);
    expect(shouldIncludeServiceWebOutEntry("drawio-extra/asset.svg")).toBe(true);
  });

  it("collects transitive workspace dependencies of daemon excluding daemon itself", async () => {
    const deps = await collectDaemonWorkspaceDependencies(WORKSPACE_ROOT);
    const names = deps.map((d) => d.name);
    expect(names).toContain("@open-design/contracts");
    expect(names).toContain("@open-design/sidecar");
    expect(names).not.toContain("@open-design/daemon");
    expect(names).not.toContain("@open-design/desktop");
    expect(new Set(names).size).toBe(names.length);
    expect([...names].sort()).toEqual(names);

    const external = await collectDaemonExternalDependencies(WORKSPACE_ROOT);
    expect(external["better-sqlite3"]).toBeDefined();
    expect(external["express"]).toBeDefined();
    expect(external["@open-design/contracts"]).toBeUndefined();
  });

  it("renders valid launchd plist, login forwarder, and pinned bootstrap script", async () => {
    const plist = renderLaunchdPlist({
      label: "com.onedesign.service",
      nodePath: "/tmp/svc/runtime/node",
      supervisorPath: "/tmp/svc/runtime/supervisor.mjs",
      serviceHome: "/tmp/svc",
      dataDir: "/tmp/data&dir",
      port: 7456,
      logPath: "/tmp/svc/logs/service.log",
    });
    expect(plist).toContain("<string>com.onedesign.service</string>");
    expect(plist).toContain("/tmp/data&amp;dir");
    expect(plist).toContain("<key>KeepAlive</key>\n  <true/>");
    if (process.platform === "darwin") {
      // Validate XML plist syntax with macOS plutil.
      const dir = await mkdtemp(join(tmpdir(), "plist-lint-"));
      try {
        const p = join(dir, "svc.plist");
        await writeFile(p, plist, "utf8");
        await execFileAsync("plutil", ["-lint", p]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }

    const forwarder = renderLoginForwarderScript(7456);
    const bootstrap = renderBootstrapInstallScript({
      version: "0.27.7-onedesign.2",
      tarballUrl: "https://github.com/houpe/AIPRD/releases/download/onedesign-service-latest/a.tar.gz",
      tarballSha256: "b".repeat(64),
    });
    expect(bootstrap).toContain('EXPECTED_SHA256="b'.slice(0, 15));
    expect(bootstrap).not.toContain("jq");
    for (const script of [forwarder, bootstrap]) {
      const dir = await mkdtemp(join(tmpdir(), "sh-syntax-"));
      try {
        const p = join(dir, "s.sh");
        await writeFile(p, script, { encoding: "utf8", mode: 0o755 });
        await execFileAsync("/bin/sh", ["-n", p]);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    }
  });

  it("builds service-metadata.json with immutable versioned URLs", () => {
    const meta = buildServiceFeedMetadata({
      version: "0.27.7-onedesign.12",
      tarFileName: "onedesign-0.27.7-onedesign.12-mac-arm64-service.tar.gz",
      tarSha256: "a".repeat(64),
      tarSize: 12345,
    });
    expect(meta.releaseVersion).toBe("0.27.7-onedesign.12");
    expect(meta.service.url).toBe(
      "https://github.com/houpe/AIPRD/releases/download/e2e/onedesign-0.27.7-onedesign.12-mac-arm64-service.tar.gz",
    );
  });

  it("bundles standalone supervisor.mjs and install.mjs that run under plain Node", async () => {
    const bundled = await bundleServiceRuntimeScripts(WORKSPACE_ROOT);
    const dir = await mkdtemp(join(tmpdir(), "svc-runtime-"));
    try {
      const supPath = join(dir, "supervisor.mjs");
      const instPath = join(dir, "install.mjs");
      await writeFile(supPath, bundled.supervisor, "utf8");
      await writeFile(instPath, bundled.install, "utf8");
      await execFileAsync(process.execPath, ["--check", supPath]);
      await execFileAsync(process.execPath, ["--check", instPath]);

      const { stdout } = await execFileAsync(process.execPath, [instPath, "help"]);
      expect(stdout).toContain("Usage: node install.mjs");
      // status exits 1 when no daemon is listening.
      let code = 0;
      try {
        await execFileAsync(process.execPath, [instPath, "status", "--port", "1"]);
      } catch (err) {
        code = (err as { code?: number }).code ?? 0;
      }
      expect(code).toBe(1);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});
