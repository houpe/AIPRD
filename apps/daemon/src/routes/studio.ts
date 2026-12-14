// Studio API: onePRD-style design workbench. Designs live under
// <RUNTIME_DATA_DIR>/studio/<uuid>/ (see ./storage.ts); a design is not a
// project, so these routes never create one.
import path from 'node:path';
import type { Express, RequestHandler } from 'express';
import {
  StudioError,
  parseStudioBundle,
  type StudioBundle,
  type StudioRevision,
} from '@open-design/contracts/studio';
import { buildStudioArchive, archiveFilename } from '../studio/export.js';
import { publishReviewHtml } from '../studio/publish.js';
import { reviewDocument } from '../studio/review.js';
import {
  STUDIO_STORAGE_LIMITS,
  listDesigns,
  readDesign,
  saveDesign,
} from '../studio/storage.js';

export interface RegisterStudioRoutesDeps {
  paths: { RUNTIME_DATA_DIR: string };
  http: {
    requireLocalDaemonRequest: RequestHandler;
    sendApiError: (...args: any[]) => any;
  };
}

const STATUS: Record<string, number> = {
  BAD_INPUT: 400,
  GENERATION_INCOMPLETE: 400,
  NOT_FOUND: 404,
  CONFLICT: 409,
};

export function registerStudioRoutes(app: Express, deps: RegisterStudioRoutesDeps): void {
  const root = path.join(deps.paths.RUNTIME_DATA_DIR, 'studio');
  const { requireLocalDaemonRequest, sendApiError } = deps.http;
  const fail = (res: any, error: unknown) => {
    const code = error instanceof StudioError ? error.code : 'BAD_INPUT';
    const message = error instanceof Error ? error.message : String(error);
    if (code === 'BAD_INPUT' && !(error instanceof StudioError)) {
      console.error('[studio]', message);
    }
    return sendApiError(res, STATUS[code] ?? 400, code, message);
  };
  const readBundles = (raw: unknown): StudioBundle[] => {
    if (!Array.isArray(raw) || raw.length === 0) throw new StudioError('pages is required', 'BAD_INPUT');
    return raw.map((page) => parseStudioBundle(page));
  };

  app.get('/api/studio/designs', requireLocalDaemonRequest, async (_req, res) => {
    try {
      res.json({ designs: await listDesigns(root) });
    } catch (error) {
      fail(res, error);
    }
  });

  app.get('/api/studio/designs/:id', requireLocalDaemonRequest, async (req, res) => {
    try {
      res.json(await readDesign(root, String(req.params.id)));
    } catch (error) {
      fail(res, error);
    }
  });

  // id: null creates a design; expected must equal the stored version count so
  // a stale editor cannot silently overwrite a newer version.
  app.post('/api/studio/designs', requireLocalDaemonRequest, async (req, res) => {
    try {
      const body = req.body ?? {};
      const saved = await saveDesign(root, {
        id: typeof body.id === 'string' && body.id ? body.id : null,
        expected: Number.isInteger(body.expected) ? body.expected : -1,
        revision: body.revision as StudioRevision,
      });
      res.json(saved);
    } catch (error) {
      fail(res, error);
    }
  });

  app.post('/api/studio/review', requireLocalDaemonRequest, async (req, res) => {
    try {
      const body = req.body ?? {};
      const pages = readBundles(body.pages);
      const title = typeof body.title === 'string' && body.title ? body.title : pages[0]!.title;
      const issues = Array.isArray(body.issues) ? body.issues.map(String) : [];
      res.json({ html: reviewDocument({ title, pages, issues }) });
    } catch (error) {
      fail(res, error);
    }
  });

  app.post('/api/studio/export', requireLocalDaemonRequest, async (req, res) => {
    try {
      const bundle = parseStudioBundle(req.body?.bundle);
      if (Buffer.byteLength(bundle.html) > STUDIO_STORAGE_LIMITS.fileBytes) {
        throw new StudioError('prototype html is too large to export', 'BAD_INPUT');
      }
      const zip = await buildStudioArchive(bundle);
      const name = archiveFilename(bundle.title);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${name.ascii}"; filename*=UTF-8''${encodeURIComponent(name.utf8)}`,
      );
      res.end(zip);
    } catch (error) {
      fail(res, error);
    }
  });

  app.post('/api/studio/publish', requireLocalDaemonRequest, async (req, res) => {
    try {
      const body = req.body ?? {};
      if (typeof body.destination !== 'string') {
        throw new StudioError('destination is required', 'BAD_INPUT');
      }
      const pages = readBundles(body.pages);
      const title = typeof body.title === 'string' && body.title ? body.title : pages[0]!.title;
      const issues = Array.isArray(body.issues) ? body.issues.map(String) : [];
      const url = await publishReviewHtml(body.destination, reviewDocument({ title, pages, issues }));
      res.json({ url });
    } catch (error) {
      fail(res, error);
    }
  });
}
