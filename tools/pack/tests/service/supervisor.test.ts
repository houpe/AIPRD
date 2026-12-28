import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";

import { afterEach, describe, expect, it } from "vitest";

import {
  replaceSymlink,
  runSupervisor,
} from "@/mac/service/runtime/supervisor.js";

const V1 = "0.27.7-onedesign.1";
const V3 = "0.27.7-onedesign.3";
const V_BAD = "0.27.7-onedesign.4";

async function pickFreePort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const server = net.createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address != null && typeof address === "object") resolve(address.port);
        else reject(new Error("no port"));
      });
    });
  });
}

function goodDaemonSource(): string {
  return `
import http from 'node:http';
const port = Number(process.argv[process.argv.indexOf('--port') + 1]);
const version = process.env.OD_APP_VERSION || '';
const server = http.createServer((req, res) => {
  if (req.url === '/api/health') {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ ok: true, version }));
    return;
  }
  if (req.url === '/exit') {
    res.end(JSON.stringify({ exiting: true }));
    setTimeout(() => process.exit(0), 50);
    return;
  }
  res.statusCode = 404;
  res.end();
});
server.listen(port, '127.0.0.1');
process.on('SIGTERM', () => { server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 800).unref(); });
`;
}

function brokenDaemonSource(): string {
  return `setTimeout(() => process.exit(1), 60);\n`;
}

async function createFakeVersion(
  serviceHome: string,
  version: string,
  kind: "good" | "broken",
): Promise<string> {
  const dir = join(serviceHome, "versions", version);
  await mkdir(join(dir, "node", "bin"), { recursive: true });
  await mkdir(join(dir, "app", "apps", "daemon", "bin"), { recursive: true });
  await writeFile(join(dir, "release.json"), JSON.stringify({ version }), "utf8");
  await symlink(process.execPath, join(dir, "node", "bin", "node"));
  await writeFile(
    join(dir, "app", "apps", "daemon", "bin", "od.mjs"),
    kind === "good" ? goodDaemonSource() : brokenDaemonSource(),
    "utf8",
  );
  return dir;
}

async function fetchHealth(port: number): Promise<{ ok?: boolean; version?: string } | null> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(1000) });
    if (!res.ok) return null;
    return await res.json() as { ok?: boolean; version?: string };
  } catch {
    return null;
  }
}

async function waitUntil<T>(fn: () => Promise<T | null | false>, timeoutMs: number, label: string): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const value = await fn();
    if (value != null && value !== false) return value as T;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  throw new Error(`timed out waiting for: ${label}`);
}

describe("service supervisor process loop", () => {
  const cleanupRoots: string[] = [];

  afterEach(() => {
    while (cleanupRoots.length > 0) {
      const root = cleanupRoots.pop() as string;
      spawnSync("pkill", ["-f", root], { stdio: "ignore" });
    }
  });

  it("relaunches on symlink swap, prunes stale versions, and auto-rolls back a broken update", async () => {
    const root = await mkdtemp(join(tmpdir(), "od-supervisor-test-"));
    cleanupRoots.push(root);
    const serviceHome = join(root, "service-home");
    const dataDir = join(root, "data");
    await mkdir(join(serviceHome, "versions"), { recursive: true });
    await mkdir(dataDir, { recursive: true });

    const v0Dir = await createFakeVersion(serviceHome, "0.27.7-onedesign.0", "good");
    const v1Dir = await createFakeVersion(serviceHome, V1, "good");
    const v3Dir = await createFakeVersion(serviceHome, V3, "good");
    const badDir = await createFakeVersion(serviceHome, V_BAD, "broken");
    // Orphan older than running v1 (0.27.6) should be pruned; pre-downloaded newer v3 and broken v4 must survive.
    const orphanDir = await createFakeVersion(serviceHome, "0.27.6", "good");

    await replaceSymlink(v1Dir, join(serviceHome, "current"));
    await replaceSymlink(v0Dir, join(serviceHome, "previous"));

    const port = await pickFreePort();
    const ac = new AbortController();
    const logs: string[] = [];
    const supervisorPromise = runSupervisor({
      serviceHome,
      dataDir,
      port,
      healthTimeoutMs: 6000,
      maxBootFailures: 2,
      respawnDelayMs: 150,
      signal: ac.signal,
      logger: {
        log: (...args: unknown[]) => { logs.push(args.map(String).join(" ")); },
        error: (...args: unknown[]) => { logs.push(args.map(String).join(" ")); },
      },
    });

    try {
      // 1. v1 boots healthy and attempt failures reset to 0.
      await waitUntil(async () => {
        const h = await fetchHealth(port);
        return h?.version === V1 ? true : null;
      }, 10_000, "v1 healthy");
      // attempt.json confirmation and pruning happen in supervisor right after observing health.
      await waitUntil(async () => {
        const attempt = JSON.parse(await readFile(join(serviceHome, "attempt.json"), "utf8")) as { failures: number };
        if (attempt.failures !== 0) return null;
        let orphanGone = false;
        try { await readFile(join(orphanDir, "release.json")); } catch { orphanGone = true; }
        return orphanGone ? true : null;
      }, 5000, "boot confirmed (failures=0) and orphan pruned");
      // previous v0 kept, and pre-downloaded newer v3 / bad update payloads preserved.
      expect((await readFile(join(v0Dir, "release.json"), "utf8"))).toContain("0.27.7-onedesign.0");
      expect((await readFile(join(v3Dir, "release.json"), "utf8"))).toContain(V3);
      expect((await readFile(join(badDir, "release.json"), "utf8"))).toContain(V_BAD);

      // 2. Simulate in-app update: swap previous -> v1, current -> v3, then exit running daemon.
      await replaceSymlink(v1Dir, join(serviceHome, "previous"));
      await replaceSymlink(v3Dir, join(serviceHome, "current"));
      await fetch(`http://127.0.0.1:${port}/exit`, { method: "POST" }).catch(() => undefined);
      await waitUntil(async () => {
        const h = await fetchHealth(port);
        return h?.version === V3 ? true : null;
      }, 10_000, "v3 healthy after in-place restart");

      // 3. Simulate update to a broken version -> crashes before health -> auto-rollback to v3.
      await replaceSymlink(v3Dir, join(serviceHome, "previous"));
      await replaceSymlink(badDir, join(serviceHome, "current"));
      await fetch(`http://127.0.0.1:${port}/exit`, { method: "POST" }).catch(() => undefined);

      await waitUntil(async () => {
        const attempt = JSON.parse(await readFile(join(serviceHome, "attempt.json"), "utf8")) as { targetVersion: string };
        if (attempt.targetVersion !== V3) return null;
        if (await realpath(join(serviceHome, "current")) !== await realpath(v3Dir)) return null;
        const h = await fetchHealth(port);
        return h?.version === V3 ? true : null;
      }, 15_000, "rollback back to v3 healthy");
      expect(await realpath(join(serviceHome, "current"))).toBe(await realpath(v3Dir));
      expect(logs.some((line) => line.includes("rolling back to"))).toBe(true);
    } finally {
      ac.abort();
      await supervisorPromise;
      await rm(root, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
  }, 45_000);
});
