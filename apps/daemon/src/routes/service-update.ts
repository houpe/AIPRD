import type { Express, Request, Response } from 'express';

import { DEFAULT_SERVICE_UPDATE_METADATA_URL } from '@open-design/contracts';

import { isLocalSameOrigin } from '../origin-validation.js';
import { createServiceUpdater } from '../service-update.js';

/**
 * Browser-service self-update HTTP surface (`/api/service-update/*`).
 *
 * Shares the exact handler contract with `od service-update …`. Outside
 * `OD_SERVICE_MODE=1` (Electron desktop, dev `od`), GET status responds with
 * `supported: false` and POST actions are no-ops returning the same status so
 * browser probes never throw.
 */
export function registerServiceUpdateRoutes(
  app: Express,
  deps: {
    getResolvedPort: () => number;
    getCurrentVersion: () => string | Promise<string>;
  },
): void {
  const serviceHome = process.env.OD_SERVICE_HOME?.trim() || null;
  const updater = createServiceUpdater({
    enabled: process.env.OD_SERVICE_MODE === '1',
    serviceHome,
    getCurrentVersion: deps.getCurrentVersion,
    metadataUrl: process.env.OD_SERVICE_UPDATE_METADATA_URL?.trim() || DEFAULT_SERVICE_UPDATE_METADATA_URL,
  });

  const guardLocal = (req: Request, res: Response): boolean => {
    if (isLocalSameOrigin(req, deps.getResolvedPort())) return true;
    res.status(403).json({ error: 'cross-origin request rejected' });
    return false;
  };

  app.get('/api/service-update/status', async (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json(await updater.status());
  });

  for (const [action, run] of [
    ['check', () => updater.check()],
    ['download', () => updater.download()],
    ['apply', () => updater.apply()],
    ['rollback', () => updater.rollback()],
  ] as const) {
    app.post(`/api/service-update/${action}`, async (req, res) => {
      if (!guardLocal(req, res)) return;
      res.json(await run());
    });
  }
}
