import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

type FeedModule = {
  compareVersions: (a: string, b: string) => number;
  selectUpdateCandidate: (
    metadata: Record<string, unknown>,
    config: Record<string, unknown>,
    preferPayload: boolean,
  ) => { ok: true; candidate: { version: string } } | { ok: false; error: { code: string } };
};
type ConfigModule = {
  resolveDesktopUpdaterConfig: (input: Record<string, unknown>) => Record<string, unknown> & { channel: string };
};

async function loadDesktopUpdater() {
  const feed = (await import(/* @vite-ignore */ new URL("../../../apps/desktop/src/main/updater/feed.ts", import.meta.url).href)) as FeedModule;
  const config = (await import(/* @vite-ignore */ new URL("../../../apps/desktop/src/main/updater/config.ts", import.meta.url).href)) as ConfigModule;
  return { ...feed, ...config };
}

const scriptPath = new URL("../../../.github/scripts/release/github-desktop-release.ts", import.meta.url).pathname;
const workflowPath = new URL("../../../.github/workflows/release-desktop.yml", import.meta.url).pathname;

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { force: true, recursive: true });
});

describe("release-desktop macOS-only packaging and metadata", () => {
  it("builds only mac-arm64 into houpe/AIPRD and downloads only the mac manifest in publish", () => {
    const workflow = readFileSync(workflowPath, "utf8");
    expect(workflow).toContain("DESKTOP_RELEASES_REPO: houpe/AIPRD");
    expect(workflow).toContain("target: mac-arm64");
    expect(workflow).not.toContain("target: win-x64");
    expect(workflow).toContain("for target in mac-arm64; do");
    expect(workflow).not.toContain("for target in mac-arm64 win-x64");
  });

  it("emits mac-only metadata that both old stable and onedesign clients accept as newer", async () => {
    const { compareVersions, selectUpdateCandidate, resolveDesktopUpdaterConfig } = await loadDesktopUpdater();
    const dir = mkdtempSync(join(tmpdir(), "od-release-macos-only-"));
    dirs.push(dir);
    const manifest = {
      target: "mac-arm64",
      assets: {
        dmg: {
          fileName: "onedesign-0.27.7-onedesign.12-mac-arm64.dmg",
          sha256: "a".repeat(64),
          size: 385315541,
        },
        payload: {
          fileName: "onedesign-0.27.7-onedesign.12-mac-arm64-payload.zip",
          sha256: "b".repeat(64),
          size: 398811077,
        },
      },
    };
    writeFileSync(join(dir, "manifest-mac-arm64.json"), JSON.stringify(manifest));
    const outPath = join(dir, "metadata.json");

    execFileSync(process.execPath, [
      scriptPath,
      "metadata",
      "--input-dir", dir,
      "--version", "0.27.7-onedesign.12",
      "--tag", "v0.27.7-onedesign.12",
      "--repo", "houpe/AIPRD",
      "--out", outPath,
    ], { stdio: "pipe" });

    const metadata = JSON.parse(readFileSync(outPath, "utf8"));
    expect(Object.keys(metadata.platforms)).toEqual(["mac"]);
    expect(metadata.platforms.mac.arch).toBe("arm64");
    expect(metadata.platforms.mac.artifacts.dmg.sha256).toBe("a".repeat(64));
    expect(metadata.platforms.mac.artifacts.dmg.url).toBe(
      "https://github.com/houpe/AIPRD/releases/download/v0.27.7-onedesign.12/onedesign-0.27.7-onedesign.12-mac-arm64.dmg",
    );
    expect(metadata.releaseVersion).toBe("0.27.7-onedesign.12");
    expect(metadata.channel).toBe("stable");

    for (const installed of ["0.27.6", "0.27.7", "0.27.7-onedesign.9", "0.27.7-onedesign.10"]) {
      const config = resolveDesktopUpdaterConfig({
        currentVersion: installed,
        arch: "arm64",
        env: {},
        platform: "darwin",
        source: "packaged",
      });
      const selected = selectUpdateCandidate(metadata, config, false);
      expect(selected.ok, `installed ${installed} (${config.channel}) must accept feed`).toBe(true);
      if (selected.ok) {
        expect(selected.candidate.version).toBe("0.27.7-onedesign.12");
        expect(compareVersions(selected.candidate.version, installed)).toBe(1);
      }
    }

    const winConfig = resolveDesktopUpdaterConfig({
      currentVersion: "0.27.7-onedesign.10",
      arch: "x64",
      env: {},
      platform: "win32",
      source: "packaged",
    });
    const winSelected = selectUpdateCandidate(metadata, winConfig, false);
    expect(winSelected.ok).toBe(false);
    if (!winSelected.ok) expect(winSelected.error.code).toBe("no-compatible-artifact");
  });
});
