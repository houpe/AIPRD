// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type {
  OpenDesignHostUpdaterStatusListener,
  OpenDesignHostUpdaterStatusSnapshot,
} from '@open-design/host';
import { installMockOpenDesignHost } from '@open-design/host/testing';

import { HomeUpdateCheck } from '../../src/components/HomeUpdateCheck';
import { UpdateDialog } from '../../src/components/UpdateDialog';
import { I18nProvider } from '../../src/i18n';

function baseStatus(overrides: Partial<OpenDesignHostUpdaterStatusSnapshot> = {}): OpenDesignHostUpdaterStatusSnapshot {
  return {
    arch: 'arm64',
    capabilities: {
      canApplyInPlace: false,
      canDownload: true,
      canOpenInstaller: true,
      requiresManualInstall: true,
    },
    channel: 'onedesign',
    currentVersion: '0.27.7-onedesign.10',
    enabled: true,
    mode: 'package-launcher',
    platform: 'darwin',
    state: 'idle',
    supported: true,
    ...overrides,
  };
}

function mountDesktop(updaterOverrides: Record<string, unknown> = {}) {
  const listeners = new Set<OpenDesignHostUpdaterStatusListener>();
  const emitNow = (next: OpenDesignHostUpdaterStatusSnapshot) => {
    for (const listener of [...listeners]) listener(next);
  };
  const updater = {
    status: vi.fn(async () => baseStatus()),
    check: vi.fn(async () => {
      const next = baseStatus({ state: 'not-available' });
      emitNow(next);
      return next;
    }),
    subscribe: vi.fn((listener: OpenDesignHostUpdaterStatusListener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }),
    subscribeOpenDialog: vi.fn(() => () => {}),
    ...updaterOverrides,
  };
  const restore = installMockOpenDesignHost({ host: { updater } });
  return {
    updater,
    restore,
    emit: async (next: OpenDesignHostUpdaterStatusSnapshot) => {
      await act(async () => {
        for (const listener of [...listeners]) listener(next);
        await Promise.resolve();
      });
    },
  };
}

describe('HomeUpdateCheck', () => {
  let restoreHost: (() => void) | null = null;

  afterEach(() => {
    cleanup();
    restoreHost?.();
    restoreHost = null;
    window.localStorage.clear();
  });

  it('opens UpdateDialog and immediately checks on click from the home button', async () => {
    const desktop = mountDesktop();
    restoreHost = desktop.restore;
    render(
      <I18nProvider initial="zh-CN">
        <HomeUpdateCheck />
        <UpdateDialog />
      </I18nProvider>,
    );

    const button = await screen.findByTestId('home-check-update-button');
    expect(button.textContent).toContain('检查更新');
    expect(screen.queryByTestId('update-dialog')).toBeNull();

    fireEvent.click(button);
    const dialog = await screen.findByTestId('update-dialog');
    expect(dialog).toBeTruthy();
    await waitFor(() => expect(desktop.updater.check).toHaveBeenCalledWith({
      payload: { autoDownload: true, source: 'home-check-update' },
    }));
    await waitFor(() => expect(within(dialog).getByText(/已经是最新版本/)).toBeTruthy());
    await waitFor(() => expect(screen.getByTestId('home-update-status').textContent).toContain('已经是最新版本'));
  });

  it('shows available-update badge and opens dialog to existing download without restarting it', async () => {
    const desktop = mountDesktop();
    restoreHost = desktop.restore;
    render(
      <I18nProvider initial="zh-CN">
        <HomeUpdateCheck />
        <UpdateDialog />
      </I18nProvider>,
    );
    await screen.findByTestId('home-check-update-button');

    await desktop.emit(baseStatus({
      state: 'downloading',
      availableVersion: '0.27.7-onedesign.12',
      progress: { receivedBytes: 20, totalBytes: 100 },
    }));
    expect(screen.getByTestId('home-update-status').textContent).toContain('20%');

    fireEvent.click(screen.getByTestId('home-check-update-button'));
    expect(await screen.findByTestId('update-dialog')).toBeTruthy();
    expect(desktop.updater.check).not.toHaveBeenCalled();

    await desktop.emit(baseStatus({ state: 'error', error: { code: 'download-failed', message: 'offline' } }));
    expect(screen.getByTestId('home-update-status').textContent).toContain('更新下载未完成');
  });

  it('renders a direct link to the latest release when opened in a plain browser', () => {
    render(
      <I18nProvider initial="zh-CN">
        <HomeUpdateCheck />
      </I18nProvider>,
    );
    const link = screen.getByTestId('home-check-update-link') as HTMLAnchorElement;
    expect(link.getAttribute('href')).toBe('https://github.com/houpe/onedesign-releases/releases/latest');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.textContent).toContain('检查更新');
  });
});
