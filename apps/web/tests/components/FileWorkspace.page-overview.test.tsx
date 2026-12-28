// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FileWorkspace } from '../../src/components/FileWorkspace';
import type { OpenTabsState, ProjectFile } from '../../src/types';

vi.mock('../../src/providers/registry', async () => {
  const actual = await vi.importActual<typeof import('../../src/providers/registry')>(
    '../../src/providers/registry',
  );
  return {
    ...actual,
    fetchProjectFileText: vi.fn().mockResolvedValue(''),
    uploadProjectFiles: vi.fn(),
    writeProjectBase64File: vi.fn(),
    writeProjectTextFile: vi.fn(),
    fetchProjectFolders: vi.fn().mockResolvedValue([]),
  };
});

function htmlFile(name: string): ProjectFile {
  return { name, path: name, type: 'file', size: 100, mtime: 1, mime: 'text/html' } as ProjectFile;
}

const FILES = [htmlFile('index.html'), htmlFile('other.html')];
const TABS: OpenTabsState = { tabs: ['index.html'], active: 'index.html' };

function workspace(
  openRequest?: { name: string; nonce: number },
  onTabsStateChange = vi.fn(),
  activeConversationId?: string,
) {
  return (
    <FileWorkspace
      projectId="project-1"
      activeConversationId={activeConversationId}
      projectKind="prototype"
      files={FILES}
      liveArtifacts={[]}
      onRefreshFiles={vi.fn()}
      isDeck={false}
      tabsState={TABS}
      onTabsStateChange={onTabsStateChange}
      openRequest={openRequest}
    />
  );
}

// The host re-announces the active file on route restore and after an agent
// turn (OPEND-2588). That request has nothing to open, so it must not close
// the page overview the user just opened.
describe('FileWorkspace page overview vs host open requests', () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it('stays open when the host re-announces the file that is already active', async () => {
    const { rerender } = render(workspace());
    fireEvent.click(screen.getByRole('button', { name: /页面概览|Page overview/ }));
    await waitFor(() => expect(document.querySelector('.live-canvas')).not.toBeNull());

    rerender(workspace({ name: 'index.html', nonce: 7 }));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.querySelector('.live-canvas')).not.toBeNull();
  });

  it('still closes when the host opens a different file', async () => {
    const onTabsStateChange = vi.fn();
    const { rerender } = render(workspace(undefined, onTabsStateChange));
    fireEvent.click(screen.getByRole('button', { name: /页面概览|Page overview/ }));
    await waitFor(() => expect(document.querySelector('.live-canvas')).not.toBeNull());

    rerender(workspace({ name: 'other.html', nonce: 7 }, onTabsStateChange));

    await waitFor(() => expect(document.querySelector('.live-canvas')).toBeNull());
    expect(onTabsStateChange).toHaveBeenCalledWith(expect.objectContaining({ active: 'other.html' }));
  });

  // The conversation attaches a few seconds after the page loads. That is the
  // same workspace settling, so the overview must survive it.
  it('stays open while the conversation is still attaching, closes on a real switch', async () => {
    const { rerender } = render(workspace(undefined));
    fireEvent.click(screen.getByRole('button', { name: /页面概览|Page overview/ }));
    await waitFor(() => expect(document.querySelector('.live-canvas')).not.toBeNull());

    rerender(workspace(undefined, vi.fn(), 'conversation-1'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('.live-canvas')).not.toBeNull();

    rerender(workspace(undefined, vi.fn(), 'conversation-2'));
    await waitFor(() => expect(document.querySelector('.live-canvas')).toBeNull());
  });
});
