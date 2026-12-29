import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { startServer } from '../src/server.js';

// The loopback host opposite the one the app is served from is reserved for
// preview iframes, and browser requests from it are refused. The app's own
// pages must not be left reachable there: they load, and then every API call
// they make fails with 403 and nothing on screen says why.
describe('app opened on the loopback host reserved for previews', () => {
  let baseUrl = '';
  let server: http.Server;

  beforeAll(async () => {
    const started = await startServer({ port: 0, returnServer: true }) as {
      url: string;
      server: http.Server;
    };
    baseUrl = started.url;
    server = started.server;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  const reservedOrigin = () => {
    const url = new URL(baseUrl);
    url.hostname = url.hostname === '127.0.0.1' ? 'localhost' : '127.0.0.1';
    return url.origin;
  };
  const navigation = { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate', 'Sec-Fetch-Site': 'none' };

  it('sends a page navigation on the reserved host to the host the app is served from', async () => {
    const res = await fetch(`${reservedOrigin()}/projects/project-a/conversations/abc?tab=prd`, {
      headers: navigation,
      redirect: 'manual',
    });

    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`${baseUrl}/projects/project-a/conversations/abc?tab=prd`);
  });

  it('keeps refusing API calls made from the reserved host', async () => {
    const res = await fetch(`${reservedOrigin()}/api/health`, {
      headers: { 'Sec-Fetch-Dest': 'empty', 'Sec-Fetch-Mode': 'cors', 'Sec-Fetch-Site': 'same-origin' },
      redirect: 'manual',
    });

    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Powered preview origin cannot access this API route' });
  });

  it('serves the app on its own host as before', async () => {
    const res = await fetch(`${baseUrl}/settings`, { headers: navigation, redirect: 'manual' });

    expect(res.status).not.toBe(302);
  });

  it('does not redirect preview files or requests it cannot tell from a preview frame', async () => {
    const powered = await fetch(`${reservedOrigin()}/projects/project-a/powered/page.html`, {
      headers: { 'Sec-Fetch-Dest': 'document', 'Sec-Fetch-Mode': 'navigate' },
      redirect: 'manual',
    });
    expect(powered.status).not.toBe(302);

    const noMetadata = await fetch(`${reservedOrigin()}/settings`, { redirect: 'manual' });
    expect(noMetadata.status).not.toBe(302);
  });
});
