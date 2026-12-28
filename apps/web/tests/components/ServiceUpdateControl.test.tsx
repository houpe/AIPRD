// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ServiceUpdateStatus } from '@open-design/contracts';

import { HomeUpdateCheck } from '../../src/components/HomeUpdateCheck';
import { ServiceUpdateControl } from '../../src/components/ServiceUpdateControl';
import { I18nProvider } from '../../src/i18n';

function baseServiceStatus(overrides: Partial<ServiceUpdateStatus> = {}): ServiceUpdateStatus {
  return {
    supported: true,
    state: 'idle',
    currentVersion: '0.27.7-onedesign.1',
    availableVersion: null,
    downloadedVersion: null,
    progressPercent: null,
    canRollback: false,
    error: null,
    ...overrides,
  };
}

type RouteHandler = (init?: RequestInit) => unknown;

function stubServiceFetch(routes: Record<string, RouteHandler>) {
  const calls: Array<{ url: string; method: string }> = [];
  const spy = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = (init?.method ?? 'GET').toUpperCase();
    calls.push({ url, method });
    const key = `${method} ${url}`;
    const handler = routes[key] ?? routes[url];
    if (handler == null) {
      return new Response('not found', { status: 404 });
    }
    return new Response(JSON.stringify(handler(init)), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', spy);
  return { spy, calls };
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ServiceUpdateControl in browser service mode', () => {
  it('HomeUpdateCheck switches from external link to service updater when daemon reports supported=true', async () => {
    stubServiceFetch({
      'GET /api/service-update/status': () => baseServiceStatus(),
      'POST /api/service-update/check': () => baseServiceStatus({ state: 'not-available' }),
    });
    render(
      <I18nProvider initial="zh-CN">
        <HomeUpdateCheck />
      </I18nProvider>,
    );

    const button = await screen.findByTestId('home-service-update-button');
    expect(screen.queryByTestId('home-check-update-link')).toBeNull();

    fireEvent.click(button);
    expect(await screen.findByTestId('service-update-dialog')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByTestId('service-update-dialog').textContent).toContain('已经是最新版本');
    });
  });

  it('runs available -> download -> apply -> health watch -> reload flow', async () => {
    let healthVersion = '0.27.7-onedesign.1';
    const onReload = vi.fn();
    stubServiceFetch({
      'POST /api/service-update/download': () => baseServiceStatus({
        state: 'downloaded',
        availableVersion: '0.27.7-onedesign.2',
        downloadedVersion: '0.27.7-onedesign.2',
      }),
      'POST /api/service-update/apply': () => {
        healthVersion = '0.27.7-onedesign.2';
        return baseServiceStatus({
          state: 'applying',
          availableVersion: '0.27.7-onedesign.2',
        });
      },
      'GET /api/health': () => ({ ok: true, version: healthVersion }),
    });

    render(
      <I18nProvider initial="zh-CN">
        <ServiceUpdateControl
          initialStatus={baseServiceStatus({
            state: 'available',
            availableVersion: '0.27.7-onedesign.2',
          })}
          onReload={onReload}
        />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId('home-service-update-button'));
    const dialog = await screen.findByTestId('service-update-dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');

    fireEvent.click(await screen.findByTestId('service-update-download'));
    await screen.findByTestId('service-update-apply');

    fireEvent.click(screen.getByTestId('service-update-apply'));
    await waitFor(() => expect(onReload).toHaveBeenCalledTimes(1), { timeout: 5000 });
  });

  it('shows error reason and retry button on failed check', async () => {
    stubServiceFetch({
      'POST /api/service-update/check': () => baseServiceStatus({
        state: 'error',
        error: 'metadata request failed with HTTP 404',
      }),
    });
    render(
      <I18nProvider initial="zh-CN">
        <ServiceUpdateControl initialStatus={baseServiceStatus({ state: 'idle' })} />
      </I18nProvider>,
    );
    fireEvent.click(screen.getByTestId('home-service-update-button'));
    await screen.findByTestId('service-update-retry');
    expect(screen.getByRole('alert').textContent).toContain('metadata request failed with HTTP 404');
  });
});
