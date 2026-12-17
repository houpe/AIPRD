import http from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { registerDingTalkAuthRoutes } from '../src/routes/dingtalk-auth.js';

const GOOD_TOKEN = ['good', 'token'].join('-');

type Harness = {
  baseUrl: string;
  dataDir: string;
  setNow: (value: number) => void;
  setRemote: (next: (token: string) => Response) => void;
  remoteCalls: () => number;
  close: () => Promise<void>;
};

async function startHarness(startNow: number): Promise<Harness> {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'dingtalk-auth-'));
  let now = startNow;
  let remoteImpl: (token: string) => Response = () => new Response('{}', { status: 401 });
  let calls = 0;
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/auth/me')) {
      calls += 1;
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const auth = headers.authorization ?? headers.Authorization ?? '';
      return remoteImpl(auth.replace(/^Bearer\s+/i, ''));
    }
    throw new Error(`unexpected fetch ${url}`);
  }) as typeof fetch;

  const app = express();
  app.use(express.json());
  let port = 0;
  registerDingTalkAuthRoutes(app, {
    dataDir,
    getResolvedPort: () => port,
    authServerUrl: 'http://auth.test',
    fetch: fetchImpl,
    now: () => now,
  });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('no port');
  port = address.port;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    dataDir,
    setNow: (value) => {
      now = value;
    },
    setRemote: (next) => {
      remoteImpl = next;
    },
    remoteCalls: () => calls,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(dataDir, { recursive: true, force: true });
    },
  };
}

async function postJson(url: string, body: unknown): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

describe('dingtalk auth routes', () => {
  let harness: Harness;

  beforeEach(async () => {
    harness = await startHarness(1_700_000_000_000);
  });

  afterEach(async () => {
    await harness.close();
  });

  it('reports logged out before any session exists', async () => {
    const res = await fetch(`${harness.baseUrl}/api/auth/dingtalk/status`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ loggedIn: false });
  });

  it('starts a login with a desktop state bound to the auth server URL', async () => {
    const res = await postJson(`${harness.baseUrl}/api/auth/dingtalk/start`, {});
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string };
    expect(body.url).toMatch(/^http:\/\/auth\.test\/auth\/dingtalk\/start\?state=[0-9a-f]{32}$/);
  });

  it('passes a loopback return origin and completes the browser login back to it', async () => {
    const res = await postJson(`${harness.baseUrl}/api/auth/dingtalk/start`, {
      returnOrigin: 'http://127.0.0.1:53944',
    });
    const url = new URL(((await res.json()) as { url: string }).url);
    expect(url.searchParams.get('returnOrigin')).toBe('http://127.0.0.1:53944');
    harness.setRemote(() =>
      new Response(
        JSON.stringify({
          user: { sub: 'union-1', nick: '小明', avatarUrl: null },
          expiresAt: 1_700_000_000_000 + 30 * 24 * 3600 * 1000,
        }),
        { status: 200 },
      ),
    );

    const complete = await fetch(
      `${harness.baseUrl}/api/auth/dingtalk/complete?token=${GOOD_TOKEN}&state=${url.searchParams.get('state')}`,
      { redirect: 'manual' },
    );
    expect(complete.status).toBe(302);
    expect(complete.headers.get('location')).toBe('http://127.0.0.1:53944/');
    const status = await fetch(`${harness.baseUrl}/api/auth/dingtalk/status`);
    expect(((await status.json()) as { loggedIn: boolean }).loggedIn).toBe(true);
  });

  it('ignores a non-loopback return origin', async () => {
    for (const returnOrigin of [
      'https://127.0.0.1:53944',
      'http://evil.example:53944',
      'http://127.0.0.1:53944/other',
      'http://user:pw@127.0.0.1:53944',
    ]) {
      const res = await postJson(`${harness.baseUrl}/api/auth/dingtalk/start`, { returnOrigin });
      const url = new URL(((await res.json()) as { url: string }).url);
      expect(url.searchParams.get('returnOrigin')).toBeNull();
    }
  });

  it('rejects a browser completion with an unknown state', async () => {
    const res = await fetch(`${harness.baseUrl}/api/auth/dingtalk/complete?token=${GOOD_TOKEN}&state=bogus`);
    expect(res.status).toBe(400);
    expect(res.headers.get('content-type')).toContain('text/html');
  });

  it('completes login only for a pending state and verifies with the auth server', async () => {
    const startRes = await postJson(`${harness.baseUrl}/api/auth/dingtalk/start`, {});
    const state = new URL(((await startRes.json()) as { url: string }).url).searchParams.get('state')!;
    harness.setRemote((token) =>
      token === GOOD_TOKEN
        ? new Response(
            JSON.stringify({
              user: { sub: 'union-1', nick: '小明', avatarUrl: null },
              expiresAt: 1_700_000_000_000 + 30 * 24 * 3600 * 1000,
            }),
            { status: 200 },
          )
        : new Response('{}', { status: 401 }),
    );

    const bad = await postJson(`${harness.baseUrl}/api/auth/dingtalk/complete`, {
      token: GOOD_TOKEN,
      state: 'not-a-real-state',
    });
    expect(bad.status).toBe(400);

    const ok = await postJson(`${harness.baseUrl}/api/auth/dingtalk/complete`, {
      token: GOOD_TOKEN,
      state,
    });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { user: { sub: string } }).user.sub).toBe('union-1');

    // state 是一次性的
    const replay = await postJson(`${harness.baseUrl}/api/auth/dingtalk/complete`, {
      token: GOOD_TOKEN,
      state,
    });
    expect(replay.status).toBe(400);

    const status = await fetch(`${harness.baseUrl}/api/auth/dingtalk/status`);
    expect(((await status.json()) as { loggedIn: boolean }).loggedIn).toBe(true);
  });

  it('clears the local session on logout', async () => {
    const startRes = await postJson(`${harness.baseUrl}/api/auth/dingtalk/start`, {});
    const state = new URL(((await startRes.json()) as { url: string }).url).searchParams.get('state')!;
    harness.setRemote(() =>
      new Response(
        JSON.stringify({
          user: { sub: 'union-1', nick: '小明', avatarUrl: 'https://example.com/avatar.png' },
          expiresAt: 1_700_000_000_000 + 30 * 24 * 3600 * 1000,
        }),
        { status: 200 },
      ),
    );
    await postJson(`${harness.baseUrl}/api/auth/dingtalk/complete`, { token: GOOD_TOKEN, state });

    const logout = await postJson(`${harness.baseUrl}/api/auth/dingtalk/logout`, {});
    expect(logout.status).toBe(200);
    expect(await logout.json()).toEqual({ loggedIn: false });

    const status = await fetch(`${harness.baseUrl}/api/auth/dingtalk/status`);
    expect(await status.json()).toEqual({ loggedIn: false });
  });

  it('clears the local session when the auth server rejects a re-verification', async () => {
    const startRes = await postJson(`${harness.baseUrl}/api/auth/dingtalk/start`, {});
    const state = new URL(((await startRes.json()) as { url: string }).url).searchParams.get('state')!;
    harness.setRemote(() =>
      new Response(
        JSON.stringify({
          user: { sub: 'union-1', nick: '小明', avatarUrl: null },
          expiresAt: 1_700_000_000_000 + 30 * 24 * 3600 * 1000,
        }),
        { status: 200 },
      ),
    );
    await postJson(`${harness.baseUrl}/api/auth/dingtalk/complete`, { token: GOOD_TOKEN, state });
    const before = harness.remoteCalls();

    // 5 分钟内不重复远端校验
    await fetch(`${harness.baseUrl}/api/auth/dingtalk/status`);
    expect(harness.remoteCalls()).toBe(before);

    harness.setNow(1_700_000_000_000 + 6 * 60 * 1000);
    harness.setRemote(() => new Response('{}', { status: 401 }));
    const res = await fetch(`${harness.baseUrl}/api/auth/dingtalk/status`);
    expect(await res.json()).toEqual({ loggedIn: false });
  });

  it('keeps the cached session when the auth server is temporarily unreachable', async () => {
    const startRes = await postJson(`${harness.baseUrl}/api/auth/dingtalk/start`, {});
    const state = new URL(((await startRes.json()) as { url: string }).url).searchParams.get('state')!;
    harness.setRemote(() =>
      new Response(
        JSON.stringify({
          user: { sub: 'union-1', nick: '小明', avatarUrl: null },
          expiresAt: 1_700_000_000_000 + 30 * 24 * 3600 * 1000,
        }),
        { status: 200 },
      ),
    );
    await postJson(`${harness.baseUrl}/api/auth/dingtalk/complete`, { token: GOOD_TOKEN, state });

    harness.setNow(1_700_000_000_000 + 6 * 60 * 1000);
    harness.setRemote(() => {
      throw new TypeError('fetch failed');
    });
    const res = await fetch(`${harness.baseUrl}/api/auth/dingtalk/status`);
    expect(((await res.json()) as { loggedIn: boolean }).loggedIn).toBe(true);
  });

  it('rejects an expired local session even without asking the auth server', async () => {
    const startRes = await postJson(`${harness.baseUrl}/api/auth/dingtalk/start`, {});
    const state = new URL(((await startRes.json()) as { url: string }).url).searchParams.get('state')!;
    harness.setRemote(() =>
      new Response(
        JSON.stringify({
          user: { sub: 'union-1', nick: '小明', avatarUrl: null },
          expiresAt: 1_700_000_000_000 + 1000,
        }),
        { status: 200 },
      ),
    );
    await postJson(`${harness.baseUrl}/api/auth/dingtalk/complete`, { token: GOOD_TOKEN, state });

    harness.setNow(1_700_000_000_000 + 2000);
    const res = await fetch(`${harness.baseUrl}/api/auth/dingtalk/status`);
    expect(await res.json()).toEqual({ loggedIn: false });
  });
});
