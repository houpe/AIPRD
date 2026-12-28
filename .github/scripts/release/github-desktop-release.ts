// Helpers for the release-desktop workflow: collect tools-pack build outputs
// into GitHub Release assets, then generate the updater metadata.json feed that
// the desktop app polls from this repository's latest GitHub Release.
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";

type Target = "mac-arm64" | "mac-x64" | "win-x64";
type ArtifactKey = "dmg" | "payload" | "installer";

type AssetSpec = { key: ArtifactKey; sourceField: string; suffix: string };
type CollectedAsset = { fileName: string; sha256: string; size: number };
type ReleaseManifest = { target: Target; assets: Partial<Record<ArtifactKey, CollectedAsset>> };
type ParsedVersion = {
  baseVersion: string;
  channel: "stable" | "onedesign";
  releaseNumber?: number;
  releaseVersion: string;
};

const TARGET_SPECS: Record<Target, { assets: AssetSpec[] }> = {
  "mac-arm64": {
    assets: [
      { key: "dmg", sourceField: "dmgPath", suffix: "mac-arm64.dmg" },
      { key: "payload", sourceField: "payloadPath", suffix: "mac-arm64-payload.zip" },
    ],
  },
  "mac-x64": {
    assets: [
      { key: "dmg", sourceField: "dmgPath", suffix: "mac-x64.dmg" },
      { key: "payload", sourceField: "payloadPath", suffix: "mac-x64-payload.zip" },
    ],
  },
  "win-x64": {
    assets: [
      { key: "installer", sourceField: "installerPath", suffix: "win-x64-setup.exe" },
      { key: "payload", sourceField: "payloadPath", suffix: "win-x64-payload.7z" },
    ],
  },
};

const TARGETS: Target[] = ["mac-arm64", "mac-x64", "win-x64"];

const PLATFORM_BY_TARGET: Record<Target, { key: "mac" | "macIntel" | "win"; arch: "arm64" | "x64"; platform: "darwin" | "win32" }> = {
  "mac-arm64": { key: "mac", arch: "arm64", platform: "darwin" },
  "mac-x64": { key: "macIntel", arch: "x64", platform: "darwin" },
  "win-x64": { key: "win", arch: "x64", platform: "win32" },
};

function argValue(args: string[], name: string): string {
  const at = args.indexOf(name);
  const value = at >= 0 ? args[at + 1] : undefined;
  if (value == null || value.length === 0) throw new Error(`missing required argument ${name}`);
  return value;
}

function isTarget(value: string): value is Target {
  return (TARGETS as string[]).includes(value);
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest("hex");
}

function parseVersion(version: string): ParsedVersion {
  const one = /^(\d+\.\d+\.\d+)-onedesign\.([1-9]\d*)$/.exec(version);
  if (one?.[1] != null && one[2] != null) {
    return {
      baseVersion: one[1],
      channel: "onedesign",
      releaseNumber: Number(one[2]),
      releaseVersion: version,
    };
  }
  if (/^\d+\.\d+\.\d+$/.test(version)) {
    return { baseVersion: version, channel: "stable", releaseVersion: version };
  }
  throw new Error(`unsupported release version: ${version}`);
}

async function collect(args: string[]): Promise<void> {
  const buildPath = resolve(argValue(args, "--build-json"));
  const target = argValue(args, "--target");
  const version = argValue(args, "--version");
  const outDir = resolve(argValue(args, "--out-dir"));
  if (!isTarget(target)) throw new Error(`unsupported target: ${target}`);
  const build = JSON.parse(await readFile(buildPath, "utf8")) as Record<string, unknown>;
  await mkdir(outDir, { recursive: true });
  const manifest: ReleaseManifest = { target, assets: {} };
  for (const spec of TARGET_SPECS[target].assets) {
    const sourcePath = build[spec.sourceField];
    if (typeof sourcePath !== "string" || sourcePath.length === 0) {
      throw new Error(`tools-pack build output is missing ${spec.sourceField} for ${target}`);
    }
    const fileName = `onedesign-${version}-${spec.suffix}`;
    const destination = join(outDir, fileName);
    await copyFile(sourcePath, destination);
    const info = await stat(destination);
    manifest.assets[spec.key] = {
      fileName,
      sha256: await sha256File(destination),
      size: info.size,
    };
  }
  await writeFile(join(outDir, `manifest-${target}.json`), `${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  console.log(`collected ${target} release assets in ${outDir}`);
}

async function metadata(args: string[]): Promise<void> {
  const inputDir = resolve(argValue(args, "--input-dir"));
  const version = argValue(args, "--version");
  const parsed = parseVersion(version);
  const tag = argValue(args, "--tag");
  const repo = argValue(args, "--repo");
  const outPath = resolve(argValue(args, "--out"));
  const manifests = new Map<Target, ReleaseManifest>();
  for (const entry of await readdir(inputDir)) {
    const match = /^manifest-(.+)\.json$/.exec(entry);
    if (!match || !isTarget(match[1] ?? "")) continue;
    const manifest = JSON.parse(await readFile(join(inputDir, entry), "utf8")) as ReleaseManifest;
    manifests.set(manifest.target, manifest);
  }
  const baseUrl = `https://github.com/${repo}/releases/download/${encodeURIComponent(tag)}/`;
  const platforms: Record<string, unknown> = {};
  for (const target of TARGETS) {
    const manifest = manifests.get(target);
    if (manifest == null) continue;
    const platform = PLATFORM_BY_TARGET[target];
    const artifacts: Record<string, { name: string; sha256: string; size: number; url: string }> = {};
    for (const [key, asset] of Object.entries(manifest.assets)) {
      if (asset == null) continue;
      artifacts[key] = {
        name: asset.fileName,
        sha256: asset.sha256,
        size: asset.size,
        url: `${baseUrl}${encodeURIComponent(asset.fileName)}`,
      };
    }
    platforms[platform.key] = {
      arch: platform.arch,
      artifacts,
      channel: "stable",
      enabled: true,
      platform: platform.platform,
      platformKey: platform.key,
      releaseVersion: parsed.releaseVersion,
    };
  }
  // Top-level channel stays "stable" even for x.y.z-onedesign.N releases: clients installed from
  // plain 0.27.x run update channel "stable" and reject channel "onedesign" metadata, whereas
  // "onedesign" clients accept "stable" metadata. Both read `releaseVersion` (which keeps the
  // full 0.27.7-onedesign.N string) and compareVersions on it, so every installed client updates.
  const feedChannel = "stable";
  const metadata = {
    baseVersion: parsed.baseVersion,
    channel: feedChannel,
    generatedAt: new Date().toISOString(),
    platforms,
    ...(parsed.releaseNumber == null ? {} : { releaseNumber: parsed.releaseNumber }),
    releaseVersion: parsed.releaseVersion,
    version: 1,
    versionTag: tag,
  };
  await mkdir(dirname(outPath), { recursive: true });
  await writeFile(outPath, `${JSON.stringify(metadata, null, 2)}\n`, "utf8");
  console.log(`wrote release metadata for ${version} to ${outPath}`);
}

const [command, ...rest] = process.argv.slice(2);
if (command === "collect") await collect(rest);
else if (command === "metadata") await metadata(rest);
else throw new Error(`usage: github-desktop-release.ts <collect|metadata> [options]`);
