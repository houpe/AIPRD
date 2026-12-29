// onePRD delivery routes: export one frozen version, freeze an iteration
// (multi-page), read its review page and publish it after explicit
// confirmation. Registration is wired by the project router so these handlers
// reuse its project lookup and permission gates.
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import type { ProjectPrd } from '@open-design/contracts/studio';
import { listFiles, readProjectFile } from '../../projects.js';
import { listProjectFileVersions, readProjectFileVersion } from '../../project-file-versions.js';
import { archiveFilename, buildStudioArchive } from '../../studio/export.js';
import { publishReviewHtml } from '../../studio/publish.js';
import { previewDocument, type PreviewDocPage } from '../../studio/preview-document.js';
import { viewerShareDocument } from '../../studio/preview-share.js';
import {
  forgetShareRecord,
  forgetShareRecordsFor,
  readShareRecord,
  saveShareRecord,
  sharePageHash,
} from '../../studio/oneprd-share-record.js';
import { readFile } from 'node:fs/promises';
import {
  AxureShareError,
  DEFAULT_AXURE_BASE,
  axureShareFetch,
  readAxureShareConfig,
  startAxureLogin,
  type AxureShareConfig,
} from '../../integrations/axureshare.js';
import {
  DeliveryError,
  buildVersionBundle,
  createDelivery,
  deliveryReviewHtml,
  listDeliveries,
  readDelivery,
  summarizeDelivery,
  type DeliverySummary,
  type FrozenPage,
} from '../../oneprd-delivery.js';

export interface PrdRoutesContext {
  projectsRoot: string;
  /** Daemon data dir: AxureShare token lives in <dataDir>/oneprd-share.json. */
  dataDir: string;
  /** Directory holding the prebuilt preview viewer (apps/web/public/oneprd-share). */
  viewerDir?: string | undefined;
  getProject: (projectId: string) => Promise<{ name?: string; metadata?: unknown } | null | undefined>;
  resolveProjectDir: (projectId: string, metadata?: unknown) => string;
  authorizeRead: (req: Request, res: Response, projectId: string) => Promise<boolean>;
  /** Review pages open as browser navigations, so their workspace scope rides in the query. */
  authorizeReadNavigation?: (req: Request, res: Response, projectId: string) => Promise<boolean>;
  authorizeWrite: (req: Request, res: Response, projectId: string) => Promise<boolean>;
  sendApiError: (res: Response, status: number, code: string, message: string) => unknown;
  /** Test seam; production publishing goes through publishReviewHtml. */
  publish?: (destination: string, html: string) => Promise<string>;
}

const STATUS: Record<string, number> = {
  BAD_INPUT: 400,
  UNBUNDLEABLE: 400,
  DELIVERY_NOT_FOUND: 404,
  DELIVERY_STORE_CORRUPT: 500,
};

export function registerPrdRoutes(app: Express, ctx: PrdRoutesContext): void {
  const fail = (res: Response, error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    if (error instanceof DeliveryError) {
      return ctx.sendApiError(res, STATUS[error.code] ?? 400, error.code, message);
    }
    const code = (error as NodeJS.ErrnoException | undefined)?.code;
    if (code === 'ENOENT') return ctx.sendApiError(res, 404, 'NOT_FOUND', message);
    if (code === 'EINVAL') return ctx.sendApiError(res, 400, 'BAD_INPUT', message);
    // Version-store reads throw ECORRUPT when the saved demand data cannot be
    // trusted; never hand back a silent empty rule list in that case.
    if (code === 'ECORRUPT') return ctx.sendApiError(res, 400, 'ONEPRD_CORRUPT', message);
    if (code === 'ECONFLICT') return ctx.sendApiError(res, 409, 'CONFLICT', message);
    console.error('[oneprd]', message);
    return ctx.sendApiError(res, 500, 'INTERNAL', message);
  };

  const projectFor = async (projectId: string) => {
    const project = await ctx.getProject(projectId);
    if (!project) return null;
    return { ...project, dir: ctx.resolveProjectDir(projectId, project.metadata) };
  };

  const assetReader = (project: { metadata?: unknown }, projectId: string) =>
    async (projectPath: string) => {
      try {
        const file = await readProjectFile(ctx.projectsRoot, projectId, projectPath, project.metadata);
        return { mime: file.mime, size: file.size, read: async () => file.buffer };
      } catch (error) {
        if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
        throw error;
      }
    };

  const frozenPage = async (
    projectId: string,
    metadata: unknown,
    page: { path: string; versionId: string },
  ): Promise<FrozenPage> => {
    const detail = await readProjectFileVersion(
      ctx.projectsRoot,
      projectId,
      page.path,
      page.versionId,
      metadata,
    );
    const prd = detail.oneprd as ProjectPrd | undefined;
    const bundle = await buildVersionBundle({
      entryPath: page.path,
      html: detail.content,
      ...(prd ? { prd } : {}),
      readAsset: assetReader({ metadata }, projectId),
    });
    return {
      path: page.path,
      versionId: page.versionId,
      version: detail.version.version,
      title: bundle.title,
      bundle,
    };
  };

  // 没有需求记录的版本打出来的是一份空清单：分享页要和预览页一样显示「还没有保存的 PRD 信息」。
  const blankPrd = (prd: ProjectPrd) => !prd.rules.length && !prd.nodes.length && !prd.edges.length
    && ![prd.background, prd.goal, prd.ideal, prd.testCases, prd.risks].some((value) => value?.trim());

  const sharePage = async (projectId: string, metadata: unknown, pagePath: string): Promise<PreviewDocPage> => {
    const versions = await listProjectFileVersions(ctx.projectsRoot, projectId, pagePath, metadata);
    const latest = versions.find((item) => item.current)
      ?? [...versions].sort((a, b) => b.version - a.version)[0];
    if (latest) {
      const page = await frozenPage(projectId, metadata, { path: pagePath, versionId: latest.id });
      const prd = page.bundle as unknown as ProjectPrd;
      return {
        path: page.path, title: page.title, html: page.bundle.html,
        ...(page.version === undefined ? {} : { version: page.version }),
        prd: blankPrd(prd) ? null : prd,
      };
    }
    const detail = await readProjectFile(ctx.projectsRoot, projectId, pagePath, metadata);
    const bundle = await buildVersionBundle({
      entryPath: pagePath,
      html: detail.buffer.toString('utf8'),
      readAsset: assetReader({ metadata }, projectId),
    });
    return { path: pagePath, title: bundle.title, html: bundle.html, prd: null };
  };

  const readPages = (raw: unknown): { path: string; versionId: string }[] => {
    if (!Array.isArray(raw) || raw.length === 0) {
      throw new DeliveryError('pages 必须是非空数组。', 'BAD_INPUT');
    }
    return raw.map((row) => {
      const pagePath = typeof row?.path === 'string' ? row.path.trim() : '';
      const versionId = typeof row?.versionId === 'string' ? row.versionId.trim() : '';
      if (!pagePath || !versionId) {
        throw new DeliveryError('每页都需要 path 和 versionId。', 'BAD_INPUT');
      }
      return { path: pagePath, versionId };
    });
  };

  // Deliveries frozen before the version number was stored only know the
  // version id; resolve it from the manifest while the file still has one.
  const fillVersions = async (
    projectId: string,
    metadata: unknown,
    deliveries: DeliverySummary[],
  ): Promise<DeliverySummary[]> =>
    Promise.all(deliveries.map(async (delivery) => ({
      ...delivery,
      pages: await Promise.all(delivery.pages.map(async (page) => {
        if (page.version !== undefined) return page;
        try {
          const versions = await listProjectFileVersions(ctx.projectsRoot, projectId, page.path, metadata);
          const saved = versions.find((entry) => entry.id === page.versionId);
          return saved ? { ...page, version: saved.version } : page;
        } catch {
          return page;
        }
      })),
    })));

  // Review pages open as browser navigations, where the workspace scope rides
  // in the query instead of the usual headers.
  const authorizeNavigation = ctx.authorizeReadNavigation ?? ctx.authorizeRead;

  // Standalone preview: every HTML page of the project with its latest saved
  // onePRD record, so the browser viewer can list pages and show one at a time.
  app.get('/api/projects/:id/oneprd/pages', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await authorizeNavigation(req, res, projectId)) return;
      const files = await listFiles(ctx.projectsRoot, projectId, { metadata: project.metadata });
      const previewFiles = files.filter((file) => {
        const pagePath = String(file.path ?? file.name);
        return /\.html?$/i.test(pagePath) || /\.sketch\.json$/i.test(pagePath);
      });
      const markdownFiles = files
        .map((file) => String(file.path ?? file.name))
        .filter((filePath) => /\.md$/iu.test(filePath))
        .sort((a, b) => a.localeCompare(b))
        .map((filePath) => ({
          path: filePath,
          title: filePath.split('/').pop()?.replace(/\.md$/iu, '') || filePath,
        }));
      const pages = await Promise.all(previewFiles.map(async (file) => {
        const pagePath = String(file.path ?? file.name);
        if (/\.sketch\.json$/i.test(pagePath)) {
          const fallbackTitle = pagePath.split('/').pop()?.replace(/\.sketch\.json$/i, '') || pagePath;
          try {
            const detail = await readProjectFile(ctx.projectsRoot, projectId, pagePath, project.metadata);
            return {
              path: pagePath,
              title: fallbackTitle,
              kind: 'sketch' as const,
              prd: null,
              sketchText: detail.buffer.toString('utf8'),
            };
          } catch {
            return { path: pagePath, title: fallbackTitle, kind: 'sketch' as const, prd: null, sketchText: '' };
          }
        }
        const fallbackTitle = pagePath.split('/').pop()?.replace(/\.html?$/i, '') || pagePath;
        try {
          const versions = await listProjectFileVersions(ctx.projectsRoot, projectId, pagePath, project.metadata);
          const latest = versions.find((item) => item.current)
            ?? [...versions].sort((a, b) => b.version - a.version)[0];
          if (!latest) return { path: pagePath, title: fallbackTitle, prd: null };
          const detail = await readProjectFileVersion(
            ctx.projectsRoot,
            projectId,
            pagePath,
            latest.id,
            project.metadata,
          );
          const prd = detail.oneprd ?? null;
          return {
            path: pagePath,
            title: prd?.title?.trim() || fallbackTitle,
            kind: 'html' as const,
            version: detail.version.version,
            prd,
          };
        } catch {
          return { path: pagePath, title: fallbackTitle, kind: 'html' as const, prd: null };
        }
      }));
      pages.sort((a, b) => a.path.localeCompare(b.path));
      res.setHeader('Cache-Control', 'no-store');
      res.json({
        project: { id: projectId, name: project.name?.trim() || projectId },
        pages,
        markdownFiles,
      });
    } catch (error) {
      fail(res, error);
    }
  });

  app.get('/api/projects/:id/oneprd/deliveries', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeRead(req, res, projectId)) return;
      const deliveries = await listDeliveries(project.dir);
      res.json({ deliveries: await fillVersions(projectId, project.metadata, deliveries) });
    } catch (error) {
      fail(res, error);
    }
  });

  app.get('/api/projects/:id/oneprd/deliveries/:deliveryId', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeRead(req, res, projectId)) return;
      const delivery = await readDelivery(project.dir, String(req.params.deliveryId));
      // The detail keeps its original contract, frozen bundles included; the
      // browser reads the list summary instead of downloading them.
      res.json(delivery);
    } catch (error) {
      fail(res, error);
    }
  });

  app.get('/api/projects/:id/oneprd/deliveries/:deliveryId/review.html', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await authorizeNavigation(req, res, projectId)) return;
      const delivery = await readDelivery(project.dir, String(req.params.deliveryId));
      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
      res.type('text/html').send(deliveryReviewHtml(delivery));
    } catch (error) {
      fail(res, error);
    }
  });

  app.post('/api/projects/:id/oneprd/deliveries', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeWrite(req, res, projectId)) return;
      const body = req.body ?? {};
      const pages = readPages(body.pages);
      // Read every page before writing anything: one unreadable version stops
      // the whole freeze instead of quietly degrading to the latest content.
      const frozen: FrozenPage[] = [];
      for (const page of pages) {
        frozen.push(await frozenPage(projectId, project.metadata, page));
      }
      const issues = Array.isArray(body.issues)
        ? body.issues.filter((issue: unknown): issue is string => typeof issue === 'string')
        : [];
      const delivery = await createDelivery(project.dir, {
        name: typeof body.name === 'string' ? body.name : undefined,
        issues,
        pages: frozen,
      });
      // Summary only: the frozen bundles stay on disk, the browser gets the
      // same shape the list returns.
      res.json(summarizeDelivery(delivery));
    } catch (error) {
      fail(res, error);
    }
  });

  app.post('/api/projects/:id/oneprd/export', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeRead(req, res, projectId)) return;
      const body = req.body ?? {};
      const pagePath = typeof body.path === 'string' ? body.path.trim() : '';
      const versionId = typeof body.versionId === 'string' ? body.versionId.trim() : '';
      if (!pagePath || !versionId) {
        return ctx.sendApiError(res, 400, 'BAD_INPUT', 'path 和 versionId 必填。');
      }
      const page = await frozenPage(projectId, project.metadata, { path: pagePath, versionId });
      const zip = await buildStudioArchive(page.bundle);
      const name = archiveFilename(page.bundle.title);
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${name.ascii}"; filename*=UTF-8''${encodeURIComponent(name.utf8)}`,
      );
      res.send(zip);
    } catch (error) {
      fail(res, error);
    }
  });

  app.get('/api/projects/:id/oneprd/review.html', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeRead(req, res, projectId)) return;
      const pagePath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
      const versionId = typeof req.query.versionId === 'string' ? req.query.versionId.trim() : '';
      if (!pagePath || !versionId) {
        return ctx.sendApiError(res, 400, 'BAD_INPUT', 'path 和 versionId 必填。');
      }
      // Export current page: the saved version being viewed, no freeze needed.
      const page = await frozenPage(projectId, project.metadata, { path: pagePath, versionId });
      const html = deliveryReviewHtml({
        id: `${page.path}@${page.versionId}`,
        name: page.title,
        createdAt: 0,
        issues: [],
        pages: [page],
      });
      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts');
      res.type('text/html').send(html);
    } catch (error) {
      fail(res, error);
    }
  });

  app.post('/api/projects/:id/oneprd/deliveries/:deliveryId/publish', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeWrite(req, res, projectId)) return;
      const body = req.body ?? {};
      const destination = typeof body.destination === 'string' ? body.destination.trim() : '';
      if (!destination) return ctx.sendApiError(res, 400, 'BAD_INPUT', 'destination 必填。');
      // Scope and destination were shown in the UI; publishing needs its
      // second confirmation, never the destination alone.
      if (body.confirm !== true) {
        return ctx.sendApiError(res, 400, 'CONFIRM_REQUIRED', '发布前需要二次确认。');
      }
      const delivery = await readDelivery(project.dir, String(req.params.deliveryId));
      const publish = ctx.publish ?? publishReviewHtml;
      let url: string;
      try {
        url = await publish(destination, deliveryReviewHtml(delivery));
      } catch {
        // Presigned destinations carry the signature in the query string, so
        // the upstream message is never echoed back or logged.
        console.error('[oneprd] publish failed');
        return ctx.sendApiError(
          res,
          502,
          'PUBLISH_FAILED',
          '发布失败：目标地址未接受写入或凭据已失效。',
        );
      }
      res.json({ url });
    } catch (error) {
      fail(res, error);
    }
  });

  // ── onePRD 分享到 AxureShare ────────────────────────────────────────────
  const shareFail = (res: Response, error: unknown) => {
    if (error instanceof AxureShareError) {
      const status = error.status >= 400 && error.status < 500 ? 400 : 502;
      return ctx.sendApiError(res, status, 'AXURE_SHARE_FAILED', error.message);
    }
    return fail(res, error);
  };

  const shareConfig = async (res: Response) => {
    const cfg = await readAxureShareConfig(ctx.dataDir);
    if (!cfg) {
      ctx.sendApiError(res, 401, 'AXURE_LOGIN_REQUIRED', '请先登录 AxureShare');
      return null;
    }
    return cfg;
  };

  app.get('/api/oneprd/share/config', async (_req, res) => {
    const cfg = await readAxureShareConfig(ctx.dataDir);
    res.json({
      loggedIn: Boolean(cfg),
      baseUrl: cfg?.baseUrl ?? DEFAULT_AXURE_BASE,
      username: cfg?.username ?? null,
    });
  });

  app.post('/api/oneprd/share/auth/start', async (_req, res) => {
    try {
      // 目标服务只认环境变量/默认值：不接受请求体指定，避免把授权和后续上传导向别处。
      res.json(await startAxureLogin(ctx.dataDir, DEFAULT_AXURE_BASE));
    } catch (error) {
      shareFail(res, error);
    }
  });

  app.get('/api/oneprd/share/projects', async (_req, res) => {
    try {
      const cfg = await shareConfig(res);
      if (!cfg) return;
      res.json(await axureShareFetch(cfg, '/api/projects'));
    } catch (error) {
      shareFail(res, error);
    }
  });

  // The record says what a project last shared. Only the host knows whether
  // that share still exists (it can be revoked from another machine) and
  // whether its access code changed, so a link is never shown from the record
  // alone.
  const liveShare = async (cfg: AxureShareConfig, shortId: string): Promise<Record<string, unknown> | undefined> => {
    const listed = await axureShareFetch(cfg, '/api/oneprd/shares') as { shares?: unknown };
    const shares = Array.isArray(listed?.shares) ? listed.shares : [];
    return shares.find((share) => !!share && typeof share === 'object'
      && (share as { short_id?: unknown }).short_id === shortId) as Record<string, unknown> | undefined;
  };
  // The share is made or found by then; a record that cannot be written is not
  // worth failing the request over.
  const remember = async (write: () => Promise<void>): Promise<void> => {
    try {
      await write();
    } catch (error) {
      console.warn('[oneprd] share record not saved', error instanceof Error ? error.message : error);
    }
  };

  app.get('/api/projects/:id/oneprd/share', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeRead(req, res, projectId)) return;
      const cfg = await shareConfig(res);
      if (!cfg) return;
      const record = await readShareRecord(ctx.dataDir, projectId);
      if (!record) return res.json({ shared: null });
      const live = await liveShare(cfg, record.shortId);
      if (!live) {
        await remember(() => forgetShareRecord(ctx.dataDir, projectId));
        return res.json({ shared: null });
      }
      res.json({ shared: { ...live, hash: record.hash } });
    } catch (error) {
      shareFail(res, error);
    }
  });

  app.post('/api/projects/:id/oneprd/share', async (req, res) => {
    const projectId = String(req.params.id);
    try {
      const project = await projectFor(projectId);
      if (!project) return ctx.sendApiError(res, 404, 'PROJECT_NOT_FOUND', 'project not found');
      if (!await ctx.authorizeRead(req, res, projectId)) return;
      const cfg = await shareConfig(res);
      if (!cfg) return;
      const css = typeof req.body?.css === 'string' ? req.body.css.slice(0, 400_000) : '';
      const initialPath = typeof req.body?.path === 'string' ? req.body.path.trim() : '';
      const files = await listFiles(ctx.projectsRoot, projectId, { metadata: project.metadata });
      const htmlPages: PreviewDocPage[] = [];
      const sketchPages: Array<{ path: string; title: string; kind: 'sketch'; prd: null; sketchText: string }> = [];
      const markdownFiles: Array<{ path: string; title: string }> = [];
      const markdownRaw: Record<string, string> = {};
      for (const file of files) {
        const pagePath = String(file.path ?? file.name);
        if (/\.html?$/i.test(pagePath)) {
          htmlPages.push(await sharePage(projectId, project.metadata, pagePath));
        } else if (/\.sketch\.json$/i.test(pagePath)) {
          const fallbackTitle = pagePath.split('/').pop()?.replace(/\.sketch\.json$/i, '') || pagePath;
          const sketch = await readProjectFile(ctx.projectsRoot, projectId, pagePath, project.metadata)
            .then((detail) => detail.buffer.toString('utf8')).catch(() => '');
          sketchPages.push({ path: pagePath, title: fallbackTitle, kind: 'sketch', prd: null, sketchText: sketch });
        } else if (/\.md$/iu.test(pagePath)) {
          markdownFiles.push({
            path: pagePath,
            title: pagePath.split('/').pop()?.replace(/\.md$/iu, '') || pagePath,
          });
          markdownRaw[pagePath] = await readProjectFile(ctx.projectsRoot, projectId, pagePath, project.metadata)
            .then((detail) => detail.buffer.toString('utf8')).catch(() => '');
        }
      }
      htmlPages.sort((a, b) => a.path.localeCompare(b.path));
      markdownFiles.sort((a, b) => a.path.localeCompare(b.path));
      if (htmlPages.length === 0) {
        return ctx.sendApiError(res, 400, 'BAD_INPUT', '这个项目还没有可以分享的 HTML 页面。');
      }
      let projectDocRaw: string | null = null;
      let projectDocHtml = '';
      try {
        const doc = await readProjectFile(ctx.projectsRoot, projectId, 'oneprd-project.json', project.metadata);
        const raw = doc.buffer.toString('utf8');
        const parsed = JSON.parse(raw) as { html?: unknown };
        if (typeof parsed.html === 'string') {
          projectDocRaw = raw;
          projectDocHtml = parsed.html;
        }
      } catch {
        // 没有基础信息文档时，分享页里显示占位提示。
      }
      const projectLabel = project.name?.trim() || projectId;
      // 页面功能说明文档（oneprd-doc2.json）：预览页「文档汇总」按文章列出，分享页一并带上。
      const linkedDocsRaw = await readProjectFile(ctx.projectsRoot, projectId, 'oneprd-doc2.json', project.metadata)
        .then((file) => file.buffer.toString('utf8'))
        .catch(() => '');
      // 优先用预构建的真实预览组件（阅读/画布/脑图都与应用一致）；没有构建产物时退回静态克隆页。
      let html = '';
      if (ctx.viewerDir) {
        const viewerJs = await readFile(path.join(ctx.viewerDir, 'viewer.js'), 'utf8').catch(() => '');
        const viewerCss = await readFile(path.join(ctx.viewerDir, 'viewer.css'), 'utf8').catch(() => '');
        if (viewerJs && viewerCss) {
          html = viewerShareDocument({
            projectId,
            projectName: projectLabel,
            payload: {
              project: { id: projectId, name: projectLabel },
              pages: [
                ...htmlPages.map((page) => ({
                  path: page.path, title: page.title,
                  ...(page.version === undefined ? {} : { version: page.version }),
                  prd: page.prd,
                })),
                ...sketchPages,
              ],
              markdownFiles,
            },
            raw: {
              ...Object.fromEntries(htmlPages.map((page) => [page.path, page.html])),
              ...(linkedDocsRaw ? { 'oneprd-doc2.json': linkedDocsRaw } : {}),
              ...markdownRaw,
            },
            projectDoc: projectDocRaw,
            viewerJs,
            viewerCss,
            initialPath,
          });
        }
      }
      if (!html) {
        html = previewDocument({
          projectName: projectLabel,
          pages: htmlPages,
          projectDoc: projectDocHtml,
          css,
          initialPath: initialPath || undefined,
        });
      }
      const form = new FormData();
      form.set('name', projectLabel.slice(0, 120));
      form.set('source_key', projectId);
      // 显式传 null/'' 表示移出项目目录
      if (req.body?.project_id === null || req.body?.project_id === '') form.set('project_id', '');
      else if (typeof req.body?.project_id === 'number') form.set('project_id', String(req.body.project_id));
      const hash = sharePageHash(html);
      // The page is the one the host already holds: nothing to upload.
      if (req.body?.onlyIfChanged === true) {
        const record = await readShareRecord(ctx.dataDir, projectId);
        if (record?.hash === hash) {
          const live = await liveShare(cfg, record.shortId);
          if (live) {
            await remember(() => saveShareRecord(ctx.dataDir, projectId, { ...record, share: live }));
            return res.json({ ...live, hash, unchanged: true });
          }
          await remember(() => forgetShareRecord(ctx.dataDir, projectId));
        }
      }
      form.set('file', new Blob([html], { type: 'text/html; charset=utf-8' }), 'index.html');
      const uploaded = await axureShareFetch(cfg, '/api/oneprd/share', { method: 'POST', body: form }) as Record<string, unknown>;
      if (uploaded && typeof uploaded.short_id === 'string') {
        const record = { shortId: uploaded.short_id, hash, updatedAt: new Date().toISOString(), share: uploaded };
        await remember(() => saveShareRecord(ctx.dataDir, projectId, record));
      }
      res.json({ ...uploaded, hash });
    } catch (error) {
      shareFail(res, error);
    }
  });

  app.get('/api/oneprd/shares', async (_req, res) => {
    try {
      const cfg = await shareConfig(res);
      if (!cfg) return;
      res.json(await axureShareFetch(cfg, '/api/oneprd/shares'));
    } catch (error) {
      shareFail(res, error);
    }
  });

  app.post('/api/oneprd/shares/:shortId/access-code', async (req, res) => {
    try {
      const cfg = await shareConfig(res);
      if (!cfg) return;
      const shortId = encodeURIComponent(String(req.params.shortId));
      res.json(await axureShareFetch(cfg, `/api/oneprd/shares/${shortId}/access-code`, { method: 'POST' }));
    } catch (error) {
      shareFail(res, error);
    }
  });

  app.delete('/api/oneprd/shares/:shortId', async (req, res) => {
    try {
      const cfg = await shareConfig(res);
      if (!cfg) return;
      const shortId = encodeURIComponent(String(req.params.shortId));
      const removed = await axureShareFetch(cfg, `/api/oneprd/shares/${shortId}`, { method: 'DELETE' });
      // No project may go on showing a link that was just revoked.
      await remember(() => forgetShareRecordsFor(ctx.dataDir, new Set([String(req.params.shortId)])));
      res.json(removed);
    } catch (error) {
      shareFail(res, error);
    }
  });
}
