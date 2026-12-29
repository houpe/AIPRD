import { createHash } from 'node:crypto';
import { parseHostHeader } from '../origin-validation.js';

export function projectPoweredPreviewHostname(projectId: string): string {
  return `od-${createHash('sha256').update(projectId).digest('hex').slice(0, 32)}.localhost`;
}

interface PoweredPreviewOriginRequest {
  method: string;
  /** Full pathname, including the /api prefix. */
  path: string;
  headers: {
    host?: unknown;
    origin?: unknown;
    referer?: unknown;
    'sec-fetch-site'?: unknown;
    'sec-fetch-dest'?: unknown;
  };
}

function header(value: unknown): string {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first : '';
}

function headerUrl(value: unknown): URL | null {
  try {
    return new URL(header(value));
  } catch {
    return null;
  }
}

function isProjectPreviewHost(hostname: string | undefined): boolean {
  return Boolean(hostname?.startsWith('od-') && hostname.endsWith('.localhost'));
}

const POWERED_PREVIEW_PATH_RE = /^\/projects\/[^/]+\/powered\//u;

export interface AppShellOnReservedHostInput {
  method: string;
  /** Request URL: the path and its query. */
  url: string;
  headers: {
    host?: unknown;
    'sec-fetch-dest'?: unknown;
  };
  daemonPort: number | null | undefined;
  /** Loopback hostname the app is served from. */
  reportHost: string;
}

/**
 * Where to send a person who opened the app itself on the loopback host that
 * is reserved for preview iframes; null for every other request.
 *
 * The reserved host serves the app's pages like any other, and then refuses
 * every API call made from them as coming from the preview origin. The app
 * loads and nothing in it works, sign-in included, with nothing on screen to
 * say why (2026-12-29: a user who typed `localhost` instead of `127.0.0.1`
 * saw every request fail with 403).
 *
 * Only a top-level page navigation is redirected. API calls stay refused,
 * preview frames keep their host, and a request without Fetch Metadata is
 * left alone, since it cannot be told apart from a preview frame.
 */
export function appShellOnReservedHostRedirect(input: AppShellOnReservedHostInput): string | null {
  const { daemonPort, reportHost } = input;
  if (!daemonPort || input.method !== 'GET') return null;
  if (header(input.headers['sec-fetch-dest']) !== 'document') return null;
  const reservedHost = reportHost === '127.0.0.1'
    ? 'localhost'
    : reportHost === 'localhost'
      ? '127.0.0.1'
      : null;
  if (!reservedHost) return null;
  const target = parseHostHeader(input.headers.host);
  if (!target || target.hostname !== reservedHost || target.port !== String(daemonPort)) return null;
  const pathname = input.url.split('?', 1)[0] ?? input.url;
  if (pathname.startsWith('/api/') || POWERED_PREVIEW_PATH_RE.test(pathname)) return null;
  return `http://${reportHost}:${daemonPort}${input.url}`;
}

/**
 * Project preview hosts are reserved for GETs of that project's powered
 * files. Check both the target and browser source before any API exception;
 * a preview cannot regain daemon access by targeting the normal loopback host.
 * The hostname hash names an origin, rather than granting project authority.
 */
export function projectPoweredPreviewOriginDecision(
  request: PoweredPreviewOriginRequest,
  daemonPort: number | null | undefined,
): 'allow' | 'reject' | null {
  const target = parseHostHeader(request.headers.host);
  const origin = headerUrl(request.headers.origin);
  const referer = headerUrl(request.headers.referer);
  const targetIsPreview = isProjectPreviewHost(target?.hostname);
  const sourceIsPreview = isProjectPreviewHost(origin?.hostname)
    || isProjectPreviewHost(referer?.hostname);
  if (!targetIsPreview) return sourceIsPreview ? 'reject' : null;
  if (!daemonPort || target?.port !== String(daemonPort) || request.method !== 'GET') {
    return 'reject';
  }
  const match = /^\/api\/projects\/([^/]+)\/powered\/.+$/u.exec(request.path);
  if (!match) return 'reject';
  let projectId: string;
  try {
    projectId = decodeURIComponent(match[1]!);
  } catch {
    return 'reject';
  }
  const expectedHost = projectPoweredPreviewHostname(projectId);
  if (target.hostname !== expectedHost) return 'reject';
  const expectedOrigin = new URL(`http://${expectedHost}:${daemonPort}`).origin;
  const originHeader = header(request.headers.origin);
  if (originHeader && originHeader !== expectedOrigin) return 'reject';
  if (sourceIsPreview && referer && referer.origin !== expectedOrigin) return 'reject';
  const site = header(request.headers['sec-fetch-site']);
  const destination = header(request.headers['sec-fetch-dest']);
  if (site && site !== 'same-origin' && destination !== 'document' && destination !== 'iframe') {
    return 'reject';
  }
  return 'allow';
}
