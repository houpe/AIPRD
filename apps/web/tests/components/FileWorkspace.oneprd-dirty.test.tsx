// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FileWorkspace } from '../../src/components/FileWorkspace';
import { navigate } from '../../src/router';
import type { OpenTabsState, ProjectFile } from '../../src/types';

// FileViewer 测试桩：只暴露「上抛 onePRD 脏状态」的按钮，隔离掉真实预览/iframe。
vi.mock('../../src/components/FileViewer', async () => {
  const React = await import('react');
  const FileViewer = ({ file, onOneprdDirtyChange }: {
    file: ProjectFile;
    onOneprdDirtyChange?: (fileName: string, dirty: boolean) => void;
  }) => React.createElement(
    'div',
    { 'data-testid': `viewer-${file.name}` },
    React.createElement(
      'button',
      { type: 'button', 'data-testid': `dirty-${file.name}`, onClick: () => onOneprdDirtyChange?.(file.name, true) },
      `dirty ${file.name}`,
    ),
    React.createElement(
      'button',
      { type: 'button', 'data-testid': `clean-${file.name}`, onClick: () => onOneprdDirtyChange?.(file.name, false) },
      `clean ${file.name}`,
    ),
  );
  return {
    FileViewer,
    LiveArtifactViewer: () => null,
    fileViewerSourceAuthorizationScopeKey: () => '',
  };
});

vi.mock('../../src/providers/registry', async () => {
  const actual = await vi.importActual<typeof import('../../src/providers/registry')>('../../src/providers/registry');
  return {
    ...actual,
    fetchProjectFileText: vi.fn(),
    uploadProjectFiles: vi.fn(),
    writeProjectBase64File: vi.fn(),
    writeProjectTextFile: vi.fn(),
    fetchProjectFolders: vi.fn().mockResolvedValue([]),
  };
});

vi.mock('../../src/components/DesignFilesPanel', () => ({ DesignFilesPanel: () => null }));
vi.mock('../../src/components/DesignBrowserPanel', () => ({
  DesignBrowserPanel: () => null,
  labelFromUrl: () => '',
  normalizeBrowserAddress: (value: string) => value,
}));
vi.mock('../../src/components/workspace/TerminalViewer', () => ({ TerminalViewer: () => null }));

function file(name: string): ProjectFile {
  return {
    name,
    path: name,
    type: 'file',
    size: 100,
    mtime: 1700000000,
    kind: name.endsWith('.html') ? 'html' : 'text',
    mime: name.endsWith('.html') ? 'text/html' : 'text/plain',
  };
}

function renderWorkspace(tabsState: OpenTabsState, onTabs = vi.fn()) {
  const props: React.ComponentProps<typeof FileWorkspace> = {
    projectId: 'project-1',
    projectKind: 'prototype',
    files: tabsState.tabs.map(file),
    liveArtifacts: [],
    onRefreshFiles: vi.fn(),
    isDeck: false,
    tabsState,
    onTabsStateChange: onTabs,
  };
  render(<FileWorkspace {...props} />);
  return onTabs;
}

const single = (name: string): OpenTabsState => ({ tabs: [name], active: name });

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('FileWorkspace onePRD 草稿退出保护', () => {
  it('关闭含脏草稿的标签页被取消时保留标签、不提交标签变更', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    const onTabs = renderWorkspace(single('index.html'));
    await act(async () => { fireEvent.click(screen.getByTestId('dirty-index.html')); });
    onTabs.mockClear();
    fireEvent.click(within(screen.getByRole('tab', { name: /index\.html/ })).getByRole('button'));
    expect(confirm).toHaveBeenCalled();
    expect(onTabs).not.toHaveBeenCalled();
  });

  it('关闭含脏草稿的标签页被确认后真正移除标签', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const onTabs = renderWorkspace(single('index.html'));
    await act(async () => { fireEvent.click(screen.getByTestId('dirty-index.html')); });
    onTabs.mockClear();
    fireEvent.click(within(screen.getByRole('tab', { name: /index\.html/ })).getByRole('button'));
    expect(confirm).toHaveBeenCalled();
    expect(onTabs).toHaveBeenCalledWith({ tabs: [], active: null });
  });

  it('脏草稿时应用内导航先被拦截，确认后才放行', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    renderWorkspace(single('index.html'));
    await act(async () => { fireEvent.click(screen.getByTestId('dirty-index.html')); });

    const target = { kind: 'home', view: 'projects' } as const;
    const onCancel = vi.fn();
    const onCommit = vi.fn();
    navigate(target, { onCancel, onCommit });
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith('guard_rejected'));
    expect(onCommit).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    const onCommitAllowed = vi.fn();
    navigate(target, { onCommit: onCommitAllowed });
    await waitFor(() => expect(onCommitAllowed).toHaveBeenCalled());
  });

  it('脏草稿时浏览器离开被 beforeunload 拦截，清理脏状态后放行', async () => {
    vi.stubGlobal('confirm', vi.fn(() => true));
    renderWorkspace(single('index.html'));
    await act(async () => { fireEvent.click(screen.getByTestId('dirty-index.html')); });

    const blocked = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);

    await act(async () => { fireEvent.click(screen.getByTestId('clean-index.html')); });
    const allowed = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(allowed);
    expect(allowed.defaultPrevented).toBe(false);
  });

  it('同项目内切换文件标签不触发离开确认', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    renderWorkspace({ tabs: ['index.html', 'about.html'], active: 'index.html' });
    await act(async () => { fireEvent.click(screen.getByTestId('dirty-index.html')); });

    fireEvent.click(screen.getByRole('tab', { name: /about\.html/ }));
    expect(confirm).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.getByRole('tab', { name: /about\.html/ })).toHaveAttribute('aria-selected', 'true'));
  });
});
