import { readdir } from "node:fs/promises";
import path from "node:path";

import type { ToolPackConfig } from "../config/index.js";
import { pathExists } from "./fs.js";

/**
 * Entry page of the pinned offline draw.io client under a web `public`
 * directory (`public/drawio/<version>-local/index.html`), or null when the
 * client is not there.
 *
 * Only a `<version>-local` directory counts. An interrupted extraction leaves
 * an `install-XXXXXX` temporary directory beside it that carries no entry page.
 */
export async function findOfflineDrawioEntry(webPublicRoot: string): Promise<string | null> {
  const root = path.join(webPublicRoot, "drawio");
  let entries: string[];
  try {
    entries = await readdir(root);
  } catch {
    return null;
  }
  for (const name of entries) {
    if (!name.endsWith("-local")) continue;
    const entry = path.join(root, name, "index.html");
    if (await pathExists(entry)) return entry;
  }
  return null;
}

/**
 * A desktop package must carry the offline draw.io client its flowchart views
 * load. `scripts/postinstall.mjs` only warns when the pinned client cannot be
 * downloaded, so nothing else stops a package from building and shipping
 * without it: that happened on 2026-12-29 when GitHub downloads stalled, and
 * the package was caught only by a hand-written check after the build.
 * Browser-service builds leave draw.io out on purpose and never call this.
 */
export async function assertOfflineDrawioPresent(config: ToolPackConfig): Promise<void> {
  const webPublicRoot = path.join(config.workspaceRoot, "apps", "web", "public");
  if (await findOfflineDrawioEntry(webPublicRoot)) return;
  throw new Error(
    `The offline draw.io client is missing from ${path.join(webPublicRoot, "drawio")}. `
    + "A desktop package without it loses every flowchart view, so the build stops here. "
    + "Restore it with `node scripts/drawio.ts` in the workspace "
    + "(set DRAWIO_WAR to a local draw.war when the download is unavailable), then build again.",
  );
}
