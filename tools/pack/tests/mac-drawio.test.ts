import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path, { join } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { assertOfflineDrawioPresent, findOfflineDrawioEntry } from "@/mac/drawio.js";

const created: string[] = [];

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "tools-pack-drawio-"));
  created.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(created.splice(0).map((dir) => rm(dir, { force: true, recursive: true })));
});

describe("findOfflineDrawioEntry", () => {
  it("finds the pinned client by its entry page", async () => {
    const publicRoot = await tempDir();
    await mkdir(join(publicRoot, "drawio", "32.8.8-local"), { recursive: true });
    await writeFile(join(publicRoot, "drawio", "32.8.8-local", "index.html"), "<html></html>");
    expect(await findOfflineDrawioEntry(publicRoot)).toBe(
      join(publicRoot, "drawio", "32.8.8-local", "index.html"),
    );
  });

  it("does not mistake an interrupted extraction for a client", async () => {
    const publicRoot = await tempDir();
    await mkdir(join(publicRoot, "drawio", "install-bJxjmY", "js"), { recursive: true });
    await writeFile(join(publicRoot, "drawio", "install-bJxjmY", "js", "app.min.js"), "");
    expect(await findOfflineDrawioEntry(publicRoot)).toBeNull();
  });

  it("is null when there is no drawio directory or no entry page inside it", async () => {
    const publicRoot = await tempDir();
    expect(await findOfflineDrawioEntry(publicRoot)).toBeNull();
    await mkdir(join(publicRoot, "drawio", "32.8.8-local"), { recursive: true });
    expect(await findOfflineDrawioEntry(publicRoot)).toBeNull();
  });
});

describe("assertOfflineDrawioPresent", () => {
  it("passes when the client is in the workspace's web public directory", async () => {
    const workspaceRoot = await tempDir();
    const publicRoot = join(workspaceRoot, "apps", "web", "public");
    await mkdir(join(publicRoot, "drawio", "32.8.8-local"), { recursive: true });
    await writeFile(join(publicRoot, "drawio", "32.8.8-local", "index.html"), "<html></html>");
    await expect(assertOfflineDrawioPresent({ workspaceRoot } as never)).resolves.toBeUndefined();
  });

  it("stops the desktop build and says how to restore the client", async () => {
    const workspaceRoot = await tempDir();
    const failure = await assertOfflineDrawioPresent({ workspaceRoot } as never).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(Error);
    const message = (failure as Error).message;
    expect(message).toContain(join(workspaceRoot, "apps", "web", "public", "drawio"));
    expect(message).toContain("node scripts/drawio.ts");
    expect(message).toContain("DRAWIO_WAR");
  });
});
