// @vitest-environment jsdom
// 预览区顶部六个文字入口：同一可滚动组，只有当前一项选中。
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ComponentProps } from 'react';
import {
  buildWorkspacePermissions,
  buildWorkspaceSeatSummary,
  type WorkspaceCollabContext,
} from '@open-design/contracts';

import { FileViewer } from '../src/components/FileViewer';
import { CollabProvider, type CollabContextValue } from '../src/collab/collab-context';
import { I18nProvider } from '../src/i18n';
import { OneprdTabs } from '../src/oneprd/OneprdTabs';
import type { ProjectFile } from '../src/types';

vi.mock('../src/analytics/provider', () => ({
  useAnalytics: () => ({ track: vi.fn(), newRequestId: vi.fn(() => 'req-1') }),
}));

const context = {
  workspaceId: 'ws-1',
  workspaceType: 'personal',
  teamId: null,
  workspaceMemberId: 'wm-1',
  role: 'owner',
  memberStatus: 'active',
  lifecycleState: 'active',
  billingState: 'active',
  planId: null,
  providerMode: 'platform_credits',
  seatSummary: buildWorkspaceSeatSummary({ seatLimit: 5, usedSeats: 1 }),
  permissions: buildWorkspacePermissions({ role: 'member', lifecycleState: 'active' }),
} as unknown as WorkspaceCollabContext;

function htmlFile(): ProjectFile {
  return {
    name: 'index.html',
    path: 'index.html',
    type: 'file',
    size: 1024,
    mtime: 1710000000,
    kind: 'html',
    mime: 'text/html',
    artifactManifest: {
      version: 1,
      kind: 'html',
      title: 'Page',
      entry: 'index.html',
      renderer: 'html',
      exports: ['html'],
    },
  } as ProjectFile;
}

const oneprd = {
  title: '计数器',
  background: '',
  goal: '',
  rules: [
    { id: 'r1', number: 1, title: '加一', detail: '', acceptance: '', status: 'confirmed', anchor: 'a1' },
    { id: 'r2', number: 2, title: '重置', detail: '', acceptance: '', status: 'draft', anchor: 'a2' },
    { id: 'r3', number: 3, title: '文档规则', detail: '', acceptance: '', status: 'draft', anchor: '' },
  ],
  nodes: [],
  edges: [],
  pending: false,
};

function stubFetch() {
  const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/workspace/context')) return json({ context });
      if (url.endsWith('/versions')) {
        return json({
          file: { name: 'index.html' },
          versions: [
            {
              id: 'v1',
              fileName: 'index.html',
              version: 1,
              label: 'v1',
              createdAt: 1,
              source: 'manual',
              prompt: null,
              size: 1,
              mime: 'text/html',
              kind: 'html',
              current: true,
            },
          ],
          prdBase: { versionId: 'v1', digest: 'd1' },
        });
      }
      if (url.includes('/versions/v1')) return json({ version: { id: 'v1', version: 1 }, content: '', oneprd });
      return json({ deployments: [] });
    }),
  );
}

const props: ComponentProps<typeof FileViewer> = {
  projectKind: 'prototype',
  projectId: 'p1',
  file: htmlFile(),
  liveHtml: '<html><body>hi</body></html>',
};

function renderViewer() {
  const collab: CollabContextValue = {
    workspaceContext: context,
    workspaceContextLoading: false,
    enabled: false,
    member: null,
    present: [],
    publishedVersion: null,
    syncState: null,
    viewerOnly: false,
    writerAuthority: 'allowed',
    isOwner: true,
    isEffectiveOwner: true,
    isSharedNonOwner: false,
    ownerDisplayName: null,
    ownerRole: null,
    downloadPending: false,
    reportChange: () => {},
    requestPublish: () => {},
    refreshPresence: () => {},
    checkStatusNow: () => {},
  };
  return render(
    <I18nProvider initial="zh-CN">
      <CollabProvider value={collab}>
        <FileViewer {...props} />
      </CollabProvider>
    </I18nProvider>,
  );
}

beforeEach(() => stubFetch());
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('五个文字入口在同一个可滚动组里，不再显示源码', async () => {
  renderViewer();
  const group = await screen.findByRole('tablist', { name: 'View mode' });
  const labels = Array.from(group.querySelectorAll('button')).map((node) =>
    (node.textContent ?? '').replace('✓', '').trim(),
  );
  expect(labels).toHaveLength(5);
  expect(labels[0]).toBe('预览');
  expect(labels[1]).toContain('需求标注');
  expect(labels[2]).toBe('PRD 文档');
  expect(labels[3]).toBe('流程图');
  expect(labels[4]).toBe('版本历史');
  expect(screen.queryByRole('tab', { name: '源码' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '代码' })).toBeNull();
}, 20000);

it('只有当前一项选中，计数用小圆形数字跟着清单走', async () => {
  renderViewer();
  const preview = await screen.findByRole('tab', { name: '预览' });
  expect(preview.getAttribute('aria-selected')).toBe('true');

  // 打开文件就能看到计数（只有带锚点的两条规则算角标）。
  const rulesTab = await screen.findByRole('tab', { name: /需求标注\s*2/ });
  expect(rulesTab.querySelector('.oneprd-tabbar__count')?.textContent).toBe('2');

  fireEvent.click(rulesTab);
  // 需求操作条挂在顶部工具条的槽位里，画布上不再另占一行。
  const actions = await screen.findByTestId('oneprd-actions');
  expect(screen.getByTestId('oneprd-actions-slot').contains(actions)).toBe(true);
  expect(screen.getByRole('button', { name: '点选元素' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '同步到对话' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '保存' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: /需求标注/ }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('tab', { name: '预览' }).getAttribute('aria-selected')).toBe('false');

  // 文档已有内容时标签显示完成徽标，但不改变标签名称。
  expect(screen.getByTestId('oneprd-tab-done-doc')).toBeTruthy();
  expect(screen.queryByTestId('oneprd-tab-done-flow')).toBeNull();

  // 切回预览：操作条和抽屉收起，预览成为唯一选中项。
  fireEvent.click(screen.getByRole('tab', { name: '预览' }));
  await waitFor(() => expect(screen.queryByTestId('oneprd-actions')).toBeNull());
  expect(screen.queryByTestId('oneprd-actions-slot')).toBeNull();
  expect(screen.getByRole('tab', { name: '预览' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('tab', { name: /需求标注/ }).getAttribute('aria-pressed')).toBe('false');
}, 20000);

it('文档与流程图已有内容时显示完成徽标，且不改变标签名称', () => {
  render(
    <I18nProvider initial="zh-CN">
      <OneprdTabs
        mode="preview"
        active={false}
        view="rules"
        count={2}
        status={{ doc: true, flow: true }}
        sourceLabel="源码"
        onMode={() => {}}
        onView={() => {}}
      />
    </I18nProvider>,
  );
  expect(screen.getByTestId('oneprd-tab-done-doc')).toBeTruthy();
  expect(screen.getByTestId('oneprd-tab-done-flow')).toBeTruthy();
  expect(screen.getByRole('tab', { name: 'PRD 文档' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '流程图' })).toBeTruthy();
});
