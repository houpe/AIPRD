// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../src/i18n';
import { OneprdPagesPanel } from '../src/oneprd/OneprdPagesPanel';
import {
  deliveriesToIterations,
  emptyPageMeta,
  groupPages,
  htmlPageDocs,
  movePage,
  planPageOpen,
  readPageMeta,
  sortPages,
  writePageMeta,
  type PageDoc,
} from '../src/oneprd/page-library';

const doc = (path: string, title = path, mtime = 0): PageDoc => ({ path, title, mtime });

const delivery = (
  id: string,
  name: string,
  versionOf: Record<string, string>,
  createdAt = 1,
) => ({
  id,
  name,
  createdAt,
  pages: Object.entries(versionOf).map(([path, versionId]) => ({
    path,
    versionId,
    title: path,
  })),
});

describe('page library grouping and order', () => {
  it('keeps declared order first and appends unknown pages', () => {
    const meta = { ...emptyPageMeta(), order: ['b.html', 'a.html'] };
    const sorted = sortPages([doc('a.html'), doc('b.html'), doc('c.html')], meta);
    expect(sorted.map((page) => page.path)).toEqual(['b.html', 'a.html', 'c.html']);
  });

  it('groups loose pages first, then declared folders, and searches by title', () => {
    const meta = {
      ...emptyPageMeta(),
      folders: [{ id: 'f1', name: '后台' }],
      folderOf: { 'a.html': 'f1' },
    };
    const groups = groupPages([doc('a.html', '甲'), doc('b.html', '乙')], meta, '');
    expect(groups[0]!.folder).toBeNull();
    expect(groups[0]!.pages.map((page) => page.path)).toEqual(['b.html']);
    expect(groups[1]!.folder?.name).toBe('后台');
    expect(groups[1]!.pages.map((page) => page.path)).toEqual(['a.html']);

    const filtered = groupPages([doc('a.html', '甲'), doc('b.html', '乙')], meta, '甲');
    expect(filtered).toHaveLength(1);
    expect(filtered[0]!.pages.map((page) => page.path)).toEqual(['a.html']);
  });

  it('moves a page within its order and ignores boundary moves', () => {
    const meta = { ...emptyPageMeta(), order: ['a', 'b', 'c'] };
    expect(movePage(meta, ['a', 'b', 'c'], 'b', -1).order).toEqual(['b', 'a', 'c']);
    expect(movePage(meta, ['a', 'b', 'c'], 'a', -1)).toBe(meta);
    expect(movePage(meta, ['a', 'b', 'c'], 'c', 1)).toBe(meta);
  });

  it('keeps grouping and order isolated per project', () => {
    writePageMeta('proj-1', { ...emptyPageMeta(), order: ['index.html'] });
    expect(readPageMeta('proj-1').order).toEqual(['index.html']);
    expect(readPageMeta('proj-2')).toEqual(emptyPageMeta());
    expect(readPageMeta('proj-2').order).not.toEqual(['index.html']);
  });
});

describe('frozen iterations never masquerade as the latest version', () => {
  it('opens the frozen delivery document at the page number', () => {
    const plan = planPageOpen(
      'proj',
      { path: 'index.html', versionId: 'v2', pageNumber: 2 },
      { deliveryId: 'd1' },
    );
    expect(plan).toMatchObject({ kind: 'frozen', versionId: 'v2' });
    expect(plan.kind === 'frozen' ? plan.url : '').toBe(
      '/api/projects/proj/oneprd/deliveries/d1/review.html#page=2',
    );
  });

  it('never puts the page path or version into the frozen URL', () => {
    const plan = planPageOpen(
      'proj',
      { path: 'admin/users.html', versionId: 'v2', pageNumber: 1 },
      { deliveryId: 'd1' },
    );
    const url = plan.kind === 'frozen' ? plan.url : '';
    expect(url).not.toContain('path=');
    expect(url).not.toContain('versionId=');
  });

  it('refuses a frozen page with no version or no page number', () => {
    const delivery = { deliveryId: 'd1' };
    expect(planPageOpen('proj', { path: 'index.html', versionId: '', pageNumber: 1 }, delivery)).toEqual({
      kind: 'blocked',
      path: 'index.html',
    });
    expect(planPageOpen('proj', { path: 'index.html', pageNumber: 1 }, delivery).kind).toBe('blocked');
    expect(planPageOpen('proj', { path: 'index.html', versionId: 'v2' }, delivery)).toEqual({
      kind: 'blocked',
      path: 'index.html',
    });
  });

  it('opens the latest file only when no iteration is active', () => {
    expect(planPageOpen('proj', { path: 'index.html' }, null)).toEqual({
      kind: 'latest',
      path: 'index.html',
    });
  });

  it('keeps each delivery page on its own frozen version', () => {
    const iterations = deliveriesToIterations([
      delivery('d2', '第二次', { 'index.html': 'v9' }, 2),
      delivery('d1', '第一次', { 'index.html': 'v3' }, 1),
    ]);
    expect(iterations[0]!.pages[0]!.versionId).toBe('v9');
    expect(iterations[1]!.pages[0]!.versionId).toBe('v3');
  });
});

describe('OneprdPagesPanel', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => cleanup());

  const files = [
    { name: 'index.html', path: 'index.html', kind: 'html', mtime: 3 },
    { name: 'admin/users.html', path: 'admin/users.html', kind: 'html', mtime: 2 },
  ];

  it('renders only html pages, filters by search, and opens the latest file', () => {
    const onOpenPage = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <OneprdPagesPanel
          projectId="p1"
          files={files}
          onOpenPage={onOpenPage}
          onOpenFrozenUrl={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(screen.getByTestId('oneprd-page-index.html')).toBeTruthy();
    expect(screen.getByTestId('oneprd-page-admin/users.html')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('搜索页面'), {
      target: { value: 'users' },
    });
    expect(screen.queryByTestId('oneprd-page-index.html')).toBeNull();
    expect(screen.getByTestId('oneprd-page-admin/users.html')).toBeTruthy();

    fireEvent.change(screen.getByPlaceholderText('搜索页面'), { target: { value: '' } });
    fireEvent.click(screen.getByTestId('oneprd-open-admin/users.html'));
    expect(onOpenPage).toHaveBeenCalledWith('admin/users.html');
  });

  it('filters to a frozen iteration and opens its frozen delivery page', () => {
    const onOpenPage = vi.fn();
    const onOpenFrozenUrl = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <OneprdPagesPanel
          projectId="p1"
          files={files}
          deliveries={[delivery('d1', '第一轮', { 'index.html': 'v3' })]}
          onOpenPage={onOpenPage}
          onOpenFrozenUrl={onOpenFrozenUrl}
        />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByTestId('oneprd-iteration-select'), {
      target: { value: 'd1' },
    });
    expect(screen.queryByTestId('oneprd-page-admin/users.html')).toBeNull();
    expect(screen.getByTestId('oneprd-page-index.html')).toBeTruthy();

    fireEvent.click(screen.getByTestId('oneprd-open-index.html'));
    expect(onOpenPage).not.toHaveBeenCalled();
    expect(onOpenFrozenUrl).toHaveBeenCalledTimes(1);
    expect(onOpenFrozenUrl.mock.calls[0]![0]).toBe(
      '/api/projects/p1/oneprd/deliveries/d1/review.html#page=1',
    );
  });

  it('keeps the frozen page number when search filters the list', () => {
    const onOpenFrozenUrl = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <OneprdPagesPanel
          projectId="p1"
          files={files}
          deliveries={[delivery('d1', '第一轮', { 'admin/users.html': 'v1', 'index.html': 'v2' })]}
          onOpenPage={vi.fn()}
          onOpenFrozenUrl={onOpenFrozenUrl}
        />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByTestId('oneprd-iteration-select'), {
      target: { value: 'd1' },
    });
    fireEvent.change(screen.getByPlaceholderText('搜索页面'), { target: { value: 'index' } });
    expect(screen.queryByTestId('oneprd-page-admin/users.html')).toBeNull();

    fireEvent.click(screen.getByTestId('oneprd-open-index.html'));
    expect(onOpenFrozenUrl.mock.calls[0]![0]).toBe(
      '/api/projects/p1/oneprd/deliveries/d1/review.html#page=2',
    );
  });

  it('keeps the frozen page order instead of sorting it', () => {
    render(
      <I18nProvider initial="zh-CN">
        <OneprdPagesPanel
          projectId="p1"
          files={files}
          deliveries={[delivery('d1', '第一轮', { 'b.html': 'v1', 'a.html': 'v2' })]}
          onOpenPage={vi.fn()}
          onOpenFrozenUrl={vi.fn()}
        />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByTestId('oneprd-iteration-select'), {
      target: { value: 'd1' },
    });
    const rows = screen
      .getAllByTestId(/^oneprd-page-/)
      .map((row) => row.getAttribute('data-testid'));
    expect(rows).toEqual(['oneprd-page-b.html', 'oneprd-page-a.html']);
  });

  it('opens the right frozen version when one path appears twice', () => {
    const onOpenFrozenUrl = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <OneprdPagesPanel
          projectId="p1"
          files={files}
          deliveries={[
            {
              id: 'd1',
              name: '双版',
              createdAt: 1,
              pages: [
                { path: 'index.html', versionId: 'v1', title: '首页' },
                { path: 'index.html', versionId: 'v2', title: '首页' },
              ],
            },
          ]}
          onOpenPage={vi.fn()}
          onOpenFrozenUrl={onOpenFrozenUrl}
        />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByTestId('oneprd-iteration-select'), {
      target: { value: 'd1' },
    });
    fireEvent.click(screen.getAllByTestId('oneprd-open-index.html')[1]!);
    expect(onOpenFrozenUrl.mock.calls[0]![0]).toBe(
      '/api/projects/p1/oneprd/deliveries/d1/review.html#page=2',
    );
  });

  it('blocks a frozen page whose version is missing instead of opening the latest', () => {
    const onOpenPage = vi.fn();
    const onOpenFrozenUrl = vi.fn();
    render(
      <I18nProvider initial="zh-CN">
        <OneprdPagesPanel
          projectId="p1"
          files={files}
          deliveries={[delivery('d2', '缺版本', { 'index.html': '' })]}
          onOpenPage={onOpenPage}
          onOpenFrozenUrl={onOpenFrozenUrl}
        />
      </I18nProvider>,
    );

    fireEvent.change(screen.getByTestId('oneprd-iteration-select'), {
      target: { value: 'd2' },
    });
    const row = screen.getByTestId('oneprd-page-index.html');
    fireEvent.click(within(row).getByTestId('oneprd-open-index.html'));
    expect(onOpenFrozenUrl).not.toHaveBeenCalled();
    expect(onOpenPage).not.toHaveBeenCalled();
  });

  it('reads only html pages from the file list', () => {
    const docs = htmlPageDocs([
      ...files,
      { name: 'notes.md', path: 'notes.md', kind: 'document' },
      { name: 'styles.css', path: 'styles.css', kind: 'code' },
    ]);
    expect(docs.map((page) => page.path)).toEqual(['index.html', 'admin/users.html']);
    expect(docs[0]!.title).toBe('index');
  });
});
