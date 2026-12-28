// @vitest-environment jsdom

import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FileWorkspace } from '../../src/components/FileWorkspace';
import { fetchProjectFileText, writeProjectTextFile } from '../../src/providers/registry';
import { navigate } from '../../src/router';
import type { OpenTabsState, ProjectFile } from '../../src/types';

const write = vi.hoisted(() => vi.fn(async () => true));
vi.mock('../../src/components/FileViewer', async () => {
  const React = await import('react');
  const { useAutosave } = await import('../../src/oneprd/useAutosave');
  function FileViewer({ file, oneprdRequest }: {
    file: ProjectFile;
    oneprdRequest?: { view: 'doc' | 'flow'; nodeId?: string };
  }) {
    const [dirty, setDirty] = React.useState(false);
    useAutosave(file.name, dirty, dirty, write);
    return <div data-testid={'viewer-' + file.name} data-oneprd-view={oneprdRequest?.view ?? ''}>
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

function renderWorkspace(
  tabsState: OpenTabsState,
  onTabs = vi.fn(),
  overrides: Partial<React.ComponentProps<typeof FileWorkspace>> = {},
) {
  const props: React.ComponentProps<typeof FileWorkspace> = {
    projectId: 'project-1',
    projectKind: 'prototype',
    files: tabsState.tabs.map(file),
    liveArtifacts: [],
    onRefreshFiles: vi.fn(),
    isDeck: false,
    tabsState,
    onTabsStateChange: onTabs,
    ...overrides,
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
  it('从工作台进入页面概览，点击原标签可以返回页面', async () => {
    vi.mocked(fetchProjectFileText).mockResolvedValueOnce('<button>提交</button>');
    renderWorkspace(single('index.html'));
    fireEvent.click(await screen.findByRole('button', { name: /页面概览|Page overview/ }));
    const canvas = await screen.findByRole('region', { name: '画布' });
    await waitFor(() => expect(canvas.querySelector('iframe[title="index.html"]')).toBeTruthy());
    const tab = screen.getByRole('tab', { name: /index\.html/ });
    expect(tab.getAttribute('aria-selected')).toBe('false');
    fireEvent.click(tab);
    expect(screen.queryByRole('region', { name: '画布' })).toBeNull();
    expect(tab.getAttribute('aria-selected')).toBe('true');
  });

  it('工作台仅在 PRD 目录打开原富文本文档，切换画布后可返回', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/pages')) return Response.json({ pages: [] });
      if (url.includes('oneprd-doc2.json')) return Response.json({
        articles: ['<h1>已有需求</h1><p>原型正文</p>'],
        articlePages: ['index.html'],
      });
      return new Response(null, { status: 404 });
    }));
    vi.mocked(fetchProjectFileText).mockResolvedValue('<button>提交</button>');
    const errors = vi.spyOn(console, 'error');
    try {
      renderWorkspace(single('index.html'));
      fireEvent.click(await screen.findByRole('tab', { name: /文档目录|PRD/ }));
      fireEvent.click(screen.getByRole('button', { name: /页面概览|Page overview/ }));
      await waitFor(() => expect(document.querySelectorAll('.live-board iframe')).toHaveLength(1));
      expect(screen.queryByText('文档2')).toBeNull();
      fireEvent.click(screen.getByRole('tab', { name: /文档目录|PRD/ }));
      expect(screen.queryByRole('region', { name: '画布' })).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: 'index' }));
      expect(await screen.findByText('原型正文')).toBeTruthy();
      expect(screen.getAllByLabelText('文档正文')).toHaveLength(1);
      expect(errors.mock.calls.some(call => String(call[0]).includes('same key'))).toBe(false);
    } finally {
      errors.mockRestore();
    }
  });

  it('点击文档目录和具体文档时不折叠聊天栏', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/pages')) return Response.json({ pages: [] });
      if (url.includes('oneprd-project.json')) {
        return Response.json({ html: '<h1>基础信息</h1><p>项目背景</p>' });
      }
      return new Response(null, { status: 404 });
    }));
    vi.mocked(fetchProjectFileText).mockResolvedValue('<button>提交</button>');
    const onFocus = vi.fn();
    renderWorkspace({ tabs: ['index.html'], active: '__oneprd_doc__' }, vi.fn(), { onFocusModeChange: onFocus });
    fireEvent.click(await screen.findByRole('tab', { name: /文档目录|PRD/ }));
    const nav = await screen.findByRole('navigation');
    fireEvent.click(await within(nav).findByRole('button', { name: 'index' }));
    fireEvent.click(within(nav).getByRole('button', { name: /基础信息|Basics/ }));
    fireEvent.click(screen.getByTestId('design-files-tab'));
    expect(onFocus).not.toHaveBeenCalledWith(true);
  });

  it('基础信息切到项目目录前自动保存正文', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/pages')) return Response.json({ pages: [] });
      if (url.includes('oneprd-project.json')) return Response.json({ html: '<h1>基础信息</h1><p>原正文</p>' });
      return new Response(null, { status: 404 });
    }));
    vi.mocked(writeProjectTextFile).mockResolvedValueOnce(file('oneprd-project.json'));
    renderWorkspace(single('index.html'));
    fireEvent.click(await screen.findByRole('tab', { name: /文档目录|PRD/ }));
    expect(screen.getByRole('button', { name: /新建文档|New document/ })).toBeTruthy();
    const editor = await screen.findByLabelText('文档正文');
    await waitFor(() => expect(editor.textContent).toContain('原正文'));
    editor.querySelector('p')!.textContent = '待保存内容';
    fireEvent.input(editor);
    await waitFor(() => expect(
      screen.queryAllByRole('status').some(node => /未保存|Unsaved/.test(node.textContent || '')),
    ).toBe(true));
    fireEvent.click(screen.getByRole('tab', { name: /项目目录|Design Files/ }));
    await waitFor(() => expect(writeProjectTextFile).toHaveBeenCalled());
    expect(confirm).not.toHaveBeenCalled();
    const saved = JSON.parse(vi.mocked(writeProjectTextFile).mock.calls[0]![2]);
    expect(saved.html).toContain('待保存内容');
  });

  it('关闭标签时保存失败保留标签且不弹保存 toast', async () => {
    write.mockResolvedValueOnce(false);
    const onTabs = renderWorkspace(single('index.html'));
    fireEvent.click(await screen.findByTestId('dirty-index.html'));
    onTabs.mockClear();
    fireEvent.click(within(screen.getByRole('tab', { name: /index\.html/ })).getByRole('button'));
    await waitFor(() => expect(document.querySelector('.od-toast')).toBeNull());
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

  it('从流程图视图新建空白页面并直接进入流程编辑', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = String(url);
      if (path.endsWith('/oneprd/pages')) return Response.json({ pages: [] });
      return new Response(null, { status: 404 });
    }));
    let writtenName = '';
    vi.mocked(writeProjectTextFile).mockImplementation(async (_projectId, name) => {
      writtenName = String(name);
      return file(writtenName);
    });
    const onRefreshFiles = vi.fn();
    function Harness() {
      const [tabs, setTabs] = useState<OpenTabsState>({ tabs: ['index.html'], active: '__oneprd_flow__' });
      const [files, setFiles] = useState(() => [file('index.html')]);
      return <FileWorkspace
        projectId="project-1"
        projectKind="prototype"
        files={files}
        liveArtifacts={[]}
        onRefreshFiles={async () => {
          onRefreshFiles();
          setFiles([file('index.html'), file(writtenName)]);
        }}
        isDeck={false}
        tabsState={tabs}
        onTabsStateChange={setTabs}
      />;
    }
    render(<Harness />);
    fireEvent.click(await screen.findByRole('button', { name: /新建流程图|New flow/ }));
    await waitFor(() => expect(writeProjectTextFile).toHaveBeenCalled());
    const [projectId, name, content] = vi.mocked(writeProjectTextFile).mock.calls[0]!;
    expect(projectId).toBe('project-1');
    expect(name).toBe(writtenName);
    expect(name).toMatch(/^(流程图|flowchart)(-\d+)?\.html$/);
    expect(content).toContain('<!DOCTYPE html>');
    await waitFor(() => expect(onRefreshFiles).toHaveBeenCalled());
    const viewer = await screen.findByTestId('viewer-' + writtenName);
    expect(viewer.getAttribute('data-oneprd-view')).toBe('flow');
  });
});
