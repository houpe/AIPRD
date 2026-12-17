import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

import { restoreHomeWorkingDir } from "../../src/main/runtime.js";

const SECRET = Buffer.from("test-desktop-auth-secret");

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { "Content-Type": "application/json" },
    status,
  });
}

describe("restoreHomeWorkingDir", () => {
  it("restores the first existing absolute recent directory", async () => {
    const root = await mkdtemp(join(tmpdir(), "od-restore-working-dir-"));
    const folder = join(root, "workspace");
    const file = join(root, "not-a-dir");
    await mkdir(folder);
    await writeFile(file, "x");
    try {
      const fetchImpl = vi.fn(async () =>
        jsonResponse({ dirs: ["relative/path", file, `  ${folder}  `] }));
      const registerDesktopAuth = vi.fn(async () => true);
      const mintToken = vi.fn((_secret: Buffer, baseDir: string) => `token:${baseDir}`);

      const result = await restoreHomeWorkingDir({
        apiBaseUrl: "http://127.0.0.1:4310/",
        desktopAuthSecret: SECRET,
        fetchImpl: fetchImpl as typeof fetch,
        mintToken,
        registerDesktopAuth,
      });

      expect(fetchImpl).toHaveBeenCalledWith("http://127.0.0.1:4310/api/recent-dirs");
      expect(result).toEqual({
        baseDir: folder,
        ok: true,
        token: `token:${folder}`,
      });
      expect(registerDesktopAuth).toHaveBeenCalledTimes(1);
      expect(mintToken).toHaveBeenCalledWith(SECRET, folder);
    } finally {
      await rm(root, { force: true, recursive: true });
    }
  });

  it("reports a canceled restore when no recent directory is usable", async () => {
    const result = await restoreHomeWorkingDir({
      apiBaseUrl: "http://127.0.0.1:4310",
      desktopAuthSecret: SECRET,
      fetchImpl: vi.fn(async () => jsonResponse({ dirs: ["relative/path", "/missing/od-dir"] })) as typeof fetch,
      registerDesktopAuth: vi.fn(async () => true),
    });

    expect(result).toEqual({ canceled: true, ok: false });
  });

  it("surfaces daemon and transport failures", async () => {
    const httpFailure = await restoreHomeWorkingDir({
      apiBaseUrl: "http://127.0.0.1:4310",
      desktopAuthSecret: SECRET,
      fetchImpl: vi.fn(async () => jsonResponse({}, 503)) as typeof fetch,
    });
    const transportFailure = await restoreHomeWorkingDir({
      apiBaseUrl: "http://127.0.0.1:4310",
      desktopAuthSecret: SECRET,
      fetchImpl: vi.fn(async () => {
        throw new Error("daemon offline");
      }) as typeof fetch,
    });

    expect(httpFailure).toEqual({ ok: false, reason: "daemon returned HTTP 503" });
    expect(transportFailure).toEqual({ ok: false, reason: "daemon offline" });
  });
});
