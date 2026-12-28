// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

vi.mock('../src/providers/registry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/providers/registry')>();
  return { ...actual, openExternalTarget: vi.fn(async () => true) };
});

import { DingTalkLoginGate } from '../src/components/DingTalkLoginGate';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubStatus(loggedIn: boolean) {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/auth/dingtalk/status') {
      return new Response(JSON.stringify({ loggedIn }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  }) as unknown as typeof fetch);
}

it('renders the login screen when the daemon reports logged out', async () => {
  vi.stubGlobal('location', { hostname: 'od.example.com' });
  stubStatus(false);
  render(<DingTalkLoginGate><div>workspace ready</div></DingTalkLoginGate>);
  await waitFor(() => {
    expect(screen.getByRole('button')).toBeTruthy();
  });
  expect(screen.queryByText('workspace ready')).toBeNull();
});

it('renders the app immediately when already logged in', async () => {
  vi.stubGlobal('location', { hostname: 'od.example.com' });
  stubStatus(true);
  render(<DingTalkLoginGate><div>workspace ready</div></DingTalkLoginGate>);
  await waitFor(() => {
    expect(screen.getByText('workspace ready')).toBeTruthy();
  });
});

it('bypasses the gate on localhost in any environment', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  const fetchSpy = vi.fn(async () => new Response('{}', { status: 404 }));
  vi.stubGlobal('fetch', fetchSpy as unknown as typeof fetch);
  render(<DingTalkLoginGate><div>workspace ready</div></DingTalkLoginGate>);
  expect(screen.getByText('workspace ready')).toBeTruthy();
  expect(fetchSpy).not.toHaveBeenCalled();
  vi.unstubAllEnvs();
});

it('lets the app through when the daemon status request fails', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => {
    throw new TypeError('daemon offline');
  }) as unknown as typeof fetch);
  render(<DingTalkLoginGate><div>workspace ready</div></DingTalkLoginGate>);
  await waitFor(() => {
    expect(screen.getByText('workspace ready')).toBeTruthy();
  });
});

it('enforces the login gate on localhost in browser-service builds (NEXT_PUBLIC_ONEDESIGN_SERVICE=1)', async () => {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_ONEDESIGN_SERVICE', '1');
  stubStatus(false);
  render(<DingTalkLoginGate><div>workspace ready</div></DingTalkLoginGate>);
  await waitFor(() => {
    expect(screen.queryByText('workspace ready')).toBeNull();
  });
  expect(await screen.findByRole('button')).toBeTruthy();
  vi.unstubAllEnvs();
});
