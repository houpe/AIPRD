// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FileWorkspace } from '../../src/components/FileWorkspace';
import { fetchProjectFileText, writeProjectTextFile } from '../../src/providers/registry';
import { navigate } from '../../src/router';
import type { OpenTabsState, ProjectFile } from '../../src/types';

const write = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../src/components/FileViewer', async () => {
  const React = await import('react');
  const { useAutosave } = await import('../../src/oneprd/useAutosave');
  function FileViewer({ file }: { file: ProjectFile }) {
    const [dirty, setDirty] = React.useState(false);
    useAutosave(file.name, dirty, dirty, write);
    return <div data-testid={'viewer-' + file.name}>
      <button data-testid={'dirty-' + file.name} onClick={() => setDirty(true)}>编辑</button>
      <button data-testid={'clean-' + file.name} onClick={() => setDirty(false)}>撤销</button>
    </div>;
  }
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
  it('从工作台进入画布2，点击原标签可以返回页面', async () => {
    vi.mocked(fetchProjectFileText).mockResolvedValueOnce('<button>提交</button>');
    renderWorkspace(single('index.html'));
    fireEvent.click(await screen.findByRole('button', { name: '画布2' }));
    const canvas = await screen.findByRole('region', { name: '画布2' });
    await waitFor(() => expect(canvas.querySelector('iframe[title="index.html"]')).toBeTruthy());
    const tab = screen.getByRole('tab', { name: /index\.html/ });
    expect(tab.getAttribute('aria-selected')).toBe('false');
    fireEvent.click(tab);
    expect(screen.queryByRole('region', { name: '画布2' })).toBeNull();
    expect(tab.getAttribute('aria-selected')).toBe('true');
  });

  it('从 PRD 和流程图打开画布2、文档2 时只挂载一个视图', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/pages') ? Response.json({ pages: [] }) : new Response(null, { status: 404 })));
    vi.mocked(fetchProjectFileText).mockResolvedValue('<button>提交</button>');
    const errors = vi.spyOn(console, 'error');
    try {
      renderWorkspace(single('index.html'));
      for (const name of [/PRD/, /流程图|Flow/]) {
        fireEvent.click(await screen.findByRole('tab', { name }));
        fireEvent.click(screen.getByRole('button', { name: '画布2' }));
        await waitFor(() => expect(document.querySelectorAll('.live-board iframe')).toHaveLength(1));
        fireEvent.click(screen.getByRole('button', { name: '文档2' }));
        expect(screen.queryByRole('region', { name: '画布2' })).toBeNull();
        expect(screen.getAllByRole('region', { name: '文档2' })).toHaveLength(1);
      }
      expect(errors.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false);
    } finally {
      errors.mockRestore();
    }
  });

  it('无标题文档切到流程图前自动保存正文', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/pages') ? Response.json({ pages: [] }) : new Response(null, { status: 404 })));
    vi.mocked(writeProjectTextFile).mockResolvedValueOnce(file('oneprd-documents.json'));
    renderWorkspace(single('index.html'));
    fireEvent.click(await screen.findByRole('tab', { name: /PRD/ }));
    const create = await screen.findByRole('button', { name: /新建文档|New document/ });
    await waitFor(() => expect(create.hasAttribute('disabled')).toBe(false));
    fireEvent.click(create);
    fireEvent.change(await screen.findByPlaceholderText('Markdown'), { target: { value: '待保存内容' } });
    const flow = screen.getByRole('tab', { name: /流程图|Flow/ });
    fireEvent.click(flow);
    await waitFor(() => expect(screen.queryByPlaceholderText('Markdown')).toBeNull());
    expect(confirm).not.toHaveBeenCalled();
    expect(JSON.parse(vi.mocked(writeProjectTextFile).mock.calls[0]![2])[0]).toMatchObject({ body: '待保存内容' });
  });

  it('关闭标签时保存失败保留标签并显示文件名', async () => {
    write.mockResolvedValueOnce(false);
    const onTabs = renderWorkspace(single('index.html'));
    fireEvent.click(await screen.findByTestId('dirty-index.html'));
    onTabs.mockClear();
    fireEvent.click(within(screen.getByRole('tab', { name: /index\.html/ })).getByRole('button'));
    expect((await screen.findByRole('alert')).textContent).toContain('index.html');
    expect(onTabs).not.toHaveBeenCalled();
  });

  it('关闭标签时保存成功才真正移除标签', async () => {
    const confirm = vi.fn(() => true);
    vi.stubGlobal('confirm', confirm);
    const onTabs = renderWorkspace(single('index.html'));
    await act(async () => { fireEvent.click(screen.getByTestId('dirty-index.html')); });
    onTabs.mockClear();
    fireEvent.click(within(screen.getByRole('tab', { name: /index\.html/ })).getByRole('button'));
    await waitFor(() => expect(onTabs).toHaveBeenCalledWith({ tabs: [], active: null }));
    expect(write).toHaveBeenCalledTimes(1);
    expect(confirm).not.toHaveBeenCalled();
  });

  it('离开项目时保存失败保留草稿，重试成功后放行', async () => {
    write.mockResolvedValueOnce(false);
    renderWorkspace(single('index.html'));
    await act(async () => { fireEvent.click(screen.getByTestId('dirty-index.html')); });

    const target = { kind: 'home', view: 'projects' } as const;
    const onCancel = vi.fn();
    const onCommit = vi.fn();
    navigate(target, { onCancel, onCommit });
    await waitFor(() => expect(onCancel).toHaveBeenCalledWith('guard_rejected'));
    expect(onCommit).not.toHaveBeenCalled();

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
