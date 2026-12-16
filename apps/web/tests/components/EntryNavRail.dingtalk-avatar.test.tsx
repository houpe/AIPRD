// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { WorkspaceCollabContext } from '@open-design/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { EntryNavRail, resetWorkspaceDirectoryCache } from '../../src/components/EntryNavRail';
import { I18nProvider } from '../../src/i18n';

const AVATAR_URL = 'https://example.com/dingtalk-avatar.png';

function teamContext(): WorkspaceCollabContext {
  return {
    workspaceId: 'ws-team',
    workspaceType: 'team',
    workspaceMemberId: 'wm-1',
    role: 'owner',
    memberStatus: 'active',
    lifecycleState: 'active',
    billingState: 'active',
    planId: 'team_plus',
    displayName: 'Leaf',
    seatSummary: { seatLimit: 5, usedSeats: 1, availableSeats: 4, isSeatFull: false },
    permissions: { canInviteMembers: true, canViewWorkspaceSettings: true },
  } as unknown as WorkspaceCollabContext;
}

function renderRail() {
  return render(
    <I18nProvider initial="zh-CN">
      <EntryNavRail
        view="home"
        onViewChange={() => {}}
        onNewProject={() => {}}
        open
        context={teamContext()}
        billing={null}
      />
    </I18nProvider>,
  );
}

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/auth/dingtalk/status')) {
        return Response.json({
          loggedIn: true,
          user: { nick: '小明', avatarUrl: AVATAR_URL },
        });
      }
      if (url.includes('/messages?')) {
        return Response.json({ messages: [], nextCursor: null, unreadCount: 0 });
      }
      return Response.json({ items: [] });
    }),
  );
}

beforeEach(() => {
  localStorage.clear();
  resetWorkspaceDirectoryCache();
  stubFetch();
});

afterEach(() => {
  cleanup();
  resetWorkspaceDirectoryCache();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('EntryNavRail DingTalk avatar', () => {
  it('uses the DingTalk nickname and avatar across the workspace and account surfaces', async () => {
    renderRail();

    await waitFor(() => {
      expect(screen.getByTestId('entry-nav-account')).toHaveAttribute('aria-label', '小明');
    });

    const workspaceImg = document.querySelector('.entry-nav-rail__team-avatar img');
    expect(workspaceImg).toHaveAttribute('src', AVATAR_URL);

    const accountImg = document.querySelector('.entry-nav-rail__account-avatar img');
    expect(accountImg).toHaveAttribute('src', AVATAR_URL);

    fireEvent.click(screen.getByTestId('entry-nav-account'));
    const menuImg = document.querySelector('.entry-nav-rail__account-head-avatar img');
    expect(menuImg).toHaveAttribute('src', AVATAR_URL);
  });

  it('falls back to the initial when the DingTalk image fails to load', async () => {
    renderRail();

    await waitFor(() => {
      expect(document.querySelector('.entry-nav-rail__account-avatar img')).toBeTruthy();
    });

    const accountImg = document.querySelector('.entry-nav-rail__account-avatar img') as HTMLImageElement;
    fireEvent.error(accountImg);
    expect(accountImg.style.display).toBe('none');
    expect(document.querySelector('.entry-nav-rail__account-avatar')?.textContent).toContain('小');

    fireEvent.click(screen.getByTestId('entry-nav-account'));
    const headImg = document.querySelector('.entry-nav-rail__account-head-avatar img') as HTMLImageElement;
    fireEvent.error(headImg);
    expect(headImg.style.display).toBe('none');
    expect(document.querySelector('.entry-nav-rail__account-head-avatar')?.textContent).toContain('小');
  });
});
