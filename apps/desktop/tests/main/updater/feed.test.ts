import { mkdir, writeFile } from "node:fs/promises";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SIDECAR_SOURCES } from "@open-design/sidecar-proto";
import { describe, expect, it } from "vitest";

import { resolveDesktopUpdaterConfig } from "../../../src/main/updater/config.js";
import { compareVersions, resolveInstalledOuterVersion, selectUpdateCandidate } from "../../../src/main/updater/feed.js";

function makeRoot(): string {
  return mkdtempSync(join(tmpdir(), "od-updater-feed-test-"));
}

describe("desktop updater feed", () => {
  it("resolves the installed outer version from the platform bundle layout", async () => {
    const root = makeRoot();
    try {
      const appRoot = join(root, "Open Design.app");
      await mkdir(join(appRoot, "Contents", "Resources"), { recursive: true });
      await writeFile(join(appRoot, "Contents", "Resources", "open-design-config.json"), '{"appVersion":"0.7.0"}\n');
      const macConfig = resolveDesktopUpdaterConfig({
        env: {},
        launcherLaunchPath: appRoot,
        platform: "darwin",
        source: SIDECAR_SOURCES.PACKAGED,
      });
      expect(await resolveInstalledOuterVersion(macConfig)).toBe("0.7.0");

      const winExe = join(root, "win-install", "Open Design Beta.exe");
      await mkdir(join(root, "win-install", "resources"), { recursive: true });
      await writeFile(winExe, "");
      await writeFile(join(root, "win-install", "resources", "open-design-config.json"), '{"appVersion":"0.8.0-beta.2"}\n');
      const winConfig = resolveDesktopUpdaterConfig({
        env: {},
        launcherLaunchPath: winExe,
        platform: "win32",
        source: SIDECAR_SOURCES.PACKAGED,
      });
      expect(await resolveInstalledOuterVersion(winConfig)).toBe("0.8.0-beta.2");

      const malformedExe = join(root, "broken-install", "Open Design.exe");
      await mkdir(join(root, "broken-install", "resources"), { recursive: true });
      await writeFile(malformedExe, "");
      await writeFile(join(root, "broken-install", "resources", "open-design-config.json"), "not json\n");
      const malformedConfig = resolveDesktopUpdaterConfig({
        env: {},
        launcherLaunchPath: malformedExe,
        platform: "win32",
        source: SIDECAR_SOURCES.PACKAGED,
      });
      expect(await resolveInstalledOuterVersion(malformedConfig)).toBeNull();
    } finally {
      rmSync(root, { force: true, recursive: true });
    }
  });

  it("compares stable and prerelease versions", () => {
    expect(compareVersions("1.0.1", "1.0.0")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("1.0.0-beta.2", "1.0.0-beta.1")).toBe(1);
    expect(compareVersions("1.0.0-beta-internal.2", "1.0.0-beta-internal.1")).toBe(1);
    expect(compareVersions("1.0.0-prerelease.10", "1.0.0-prerelease.2")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0-beta.9")).toBe(1);
    expect(compareVersions("1.0.0-beta.1", "1.0.0")).toBe(-1);
    expect(compareVersions("0.27.7-onedesign.6", "0.27.7-onedesign.5")).toBe(1);
    expect(compareVersions("0.27.7-onedesign.5", "0.27.7-onedesign.6")).toBe(-1);
    expect(compareVersions("0.27.7-onedesign.10", "0.27.7-onedesign.9")).toBe(1);
    expect(compareVersions("0.27.7", "0.27.7-onedesign.5")).toBe(-1);
    expect(compareVersions("0.27.7-onedesign.5", "0.27.7")).toBe(1);
    expect(compareVersions("0.28.0", "0.27.7-onedesign.5")).toBe(1);
    expect(compareVersions("0.27.6", "0.27.7-onedesign.5")).toBe(-1);
  });

  function onedesignMetadata(channel: "stable" | "onedesign", releaseVersion = "0.27.7-onedesign.12") {
    return {
      baseVersion: "0.27.7",
      channel,
      releaseNumber: Number(releaseVersion.split(".").pop()),
      releaseVersion,
      platforms: {
        mac: {
          enabled: true,
          arch: "arm64",
          artifacts: {
            dmg: {
              name: `onedesign-${releaseVersion}-mac-arm64.dmg`,
              url: `https://example.test/onedesign-${releaseVersion}-mac-arm64.dmg`,
              sha256: "a".repeat(64),
              size: 100,
            },
          },
        },
      },
    };
  }

  it("lets stable-channel clients read onedesign-labelled feed metadata and vice versa", () => {
    const plainClient = resolveDesktopUpdaterConfig({
      currentVersion: "0.27.7",
      env: {},
      platform: "darwin",
      arch: "arm64",
      source: SIDECAR_SOURCES.PACKAGED,
    });
    expect(plainClient.channel).toBe("stable");
    const fromPlainClient = selectUpdateCandidate(onedesignMetadata("onedesign"), plainClient, false);
    expect(fromPlainClient.ok).toBe(true);
    if (fromPlainClient.ok) {
      expect(fromPlainClient.candidate.version).toBe("0.27.7-onedesign.12");
      expect(compareVersions(fromPlainClient.candidate.version, plainClient.currentVersion)).toBe(1);
    }

    const countedClient = resolveDesktopUpdaterConfig({
      currentVersion: "0.27.7-onedesign.10",
      env: {},
      platform: "darwin",
      arch: "arm64",
      source: SIDECAR_SOURCES.PACKAGED,
    });
    expect(countedClient.channel).toBe("onedesign");
    // Feed with top-level channel "stable" and releaseVersion x.y.z-onedesign.N is readable by both channels.
    const stableLabelled = selectUpdateCandidate(onedesignMetadata("stable"), countedClient, false);
    expect(stableLabelled.ok).toBe(true);
    if (stableLabelled.ok) expect(stableLabelled.candidate.version).toBe("0.27.7-onedesign.12");
    const plainFromStableLabel = selectUpdateCandidate(onedesignMetadata("stable"), plainClient, false);
    expect(plainFromStableLabel.ok).toBe(true);
  });

  it("still rejects unrelated channels like beta against the oneDesign feed", () => {
    const betaClient = resolveDesktopUpdaterConfig({
      currentVersion: "0.27.7-beta.2",
      env: {},
      platform: "darwin",
      arch: "arm64",
      source: SIDECAR_SOURCES.PACKAGED,
    });
    const selected = selectUpdateCandidate(onedesignMetadata("stable"), betaClient, false);
    expect(selected.ok).toBe(false);
    if (!selected.ok) expect(selected.error.code).toBe("metadata-channel-mismatch");
  });
});
