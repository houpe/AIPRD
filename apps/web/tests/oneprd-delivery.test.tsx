// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../src/i18n';
import { PrdDelivery } from '../src/oneprd/PrdDelivery';

type Call = { url: string; init?: RequestInit };

const calls: Call[] = [];
let responds: (url: string, init?: RequestInit) => unknown;

const ok = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
  blob: async () => new Blob(['zip']),
});

const renderDelivery = (versionId: string | null = 'v2') =>
  render(
    <PrdDelivery projectId="p1" path="pages/a.html" versionId={versionId} />,
  );

const oneprdCalls = () => calls.filter((call) => call.url.includes('/oneprd/'));
const oneprdPosts = () => oneprdCalls().filter((call) => call.init?.method === 'POST');

beforeEach(() => {
  calls.length = 0;
  responds = (url) => {
    if (url.includes('/files/')) {
      return ok({
        file: { name: 'pages/a.html' },
        versions: [
          { id: 'v1', version: 1, label: 'v1' },
          { id: 'v2', version: 2, label: 'v2' },
        ],
      });
    }
    if (url.includes('/oneprd/deliveries') && url.endsWith('/deliveries')) {
      return ok({ deliveries: [{ id: 'd0', name: '上一轮', pageCount: 1, pages: [] }] });
    }
    return ok({});
  };
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return responds(url, init) as never;
  }) as never;
  (URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => 'blob:zip');
  (URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('PrdDelivery', () => {
  it('offers the saved-version export and refuses to guess when nothing is saved', async () => {
    renderDelivery(null);
    const disabled = screen.getByRole('button', { name: 'Export current version ZIP' });
    expect((disabled as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Save the current version before exporting.')).toBeTruthy();
    cleanup();

    renderDelivery('v2');
    const enabled = screen.getByRole('button', { name: 'Export current version ZIP' });
    expect((enabled as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(enabled);
    await waitFor(() => expect(oneprdPosts()).toHaveLength(1));
    const [call] = oneprdPosts();
    expect(call!.url).toBe('/api/projects/p1/oneprd/export');
    expect(JSON.parse(String(call!.init!.body))).toEqual({ path: 'pages/a.html', versionId: 'v2' });
  });

  it('freezes the chosen version so a later edit cannot change the review', async () => {
    responds = (url) => {
      if (url.includes('/files/')) {
        return ok({
          file: { name: 'pages/a.html' },
          versions: [{ id: 'v1', version: 1 }, { id: 'v2', version: 2 }],
        });
      }
      if (url.endsWith('/deliveries') && url.includes('/oneprd/')) {
        return ok({ deliveries: [] });
      }
      return ok({ id: 'd1', name: '迭代一', createdAt: 1, pages: [] });
    };
    renderDelivery('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Freeze iteration' }));
    fireEvent.change(await screen.findByLabelText('Page 1 version'), { target: { value: 'v1' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '迭代一' } });
    fireEvent.change(screen.getByLabelText('Review notes'), { target: { value: '费率待确认' } });
    fireEvent.click(screen.getByRole('button', { name: 'Freeze' }));

    await waitFor(() => {
      const post = oneprdCalls().find((call) => call.init?.method === 'POST');
      expect(post).toBeTruthy();
    });
    const post = oneprdCalls().find((call) => call.init?.method === 'POST')!;
    expect(JSON.parse(String(post.init!.body))).toEqual({
      name: '迭代一',
      issues: ['费率待确认'],
      pages: [{ path: 'pages/a.html', versionId: 'v1' }],
    });
    expect(await screen.findByRole('link', { name: 'Open review page' })).toBeTruthy();
  });

  it('publishes only after the destination and the second confirmation are both set', async () => {
    responds = (url) => {
      if (url.includes('/files/')) return ok({ file: {}, versions: [] });
      if (url.endsWith('/deliveries') && url.includes('/oneprd/')) {
        return ok({ deliveries: [{ id: 'd1', name: '迭代一', pageCount: 1, pages: [] }] });
      }
      if (url.endsWith('/publish')) return ok({ url: 'https://cdn.example.com/review.html' });
      return ok({});
    };
    renderDelivery('v2');
    fireEvent.click(await screen.findByRole('button', { name: /迭代一/ }));

    const publish = screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement;
    expect(publish.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Destination'), {
      target: { value: 'https://cdn.example.com/review.html' },
    });
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('I confirm the scope and destination'));
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('https://cdn.example.com/review.html'));
    const post = oneprdCalls().find((call) => call.url.endsWith('/publish'))!;
    expect(JSON.parse(String(post.init!.body))).toEqual({
      destination: 'https://cdn.example.com/review.html',
      confirm: true,
    });
  });

  it('shows the daemon reason instead of pretending the export worked', async () => {
    responds = (url) => {
      if (url.includes('/files/')) return ok({ file: {}, versions: [] });
      if (url.endsWith('/deliveries')) return ok({ deliveries: [] });
      return ok({ error: { code: 'BAD_INPUT', message: '外部依赖无法内联：https://cdn.example.com/a.js' } }, 400);
    };
    renderDelivery('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Export current version ZIP' }));
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '外部依赖无法内联：https://cdn.example.com/a.js',
    );
  });

  it('freezes several pages in the chosen order with per-page versions', async () => {
    responds = (url) => {
      if (url.includes('/versions')) {
        return ok({
          file: { name: 'x' },
          versions: url.includes('b.html')
            ? [{ id: 'b1', version: 1 }, { id: 'b2', version: 2 }]
            : [{ id: 'v1', version: 1 }, { id: 'v2', version: 2 }],
        });
      }
      if (url.endsWith('/api/projects/p1/files')) {
        return ok({
          files: [
            { name: 'pages/a.html', path: 'pages/a.html', kind: 'html' },
            { name: 'pages/b.html', path: 'pages/b.html', kind: 'html' },
            { name: 'logo.svg', path: 'logo.svg', kind: 'image' },
          ],
        });
      }
      if (url.endsWith('/deliveries')) return ok({ deliveries: [] });
      return ok({ id: 'd1', name: 'x', createdAt: 1, pageCount: 2, pages: [] });
    };
    renderDelivery('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Freeze iteration' }));
    fireEvent.change(await screen.findByLabelText('Page 1 version'), { target: { value: 'v1' } });

    fireEvent.click(screen.getByRole('button', { name: 'Add page' }));
    fireEvent.change(await screen.findByLabelText('Page 2 file'), {
      target: { value: 'pages/b.html' },
    });
    await waitFor(() =>
      expect((screen.getByLabelText('Page 2 version') as HTMLSelectElement).value).toBe('b2'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Move page 2 up' }));
    fireEvent.click(screen.getByRole('button', { name: 'Freeze' }));

    await waitFor(() => expect(oneprdPosts()).toHaveLength(1));
    const [post] = oneprdPosts();
    expect(JSON.parse(String(post!.init!.body))).toEqual({
      name: '',
      issues: [],
      pages: [
        { path: 'pages/b.html', versionId: 'b2' },
        { path: 'pages/a.html', versionId: 'v1' },
      ],
    });
  });

  it('downloads the offline review page of the saved version without freezing', async () => {
    responds = (url) => {
      if (url.endsWith('/deliveries')) return ok({ deliveries: [] });
      if (url.includes('/oneprd/review.html')) return ok({});
      return ok({});
    };
    renderDelivery('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Download review page' }));
    await waitFor(() => expect(oneprdCalls().some((call) => call.url.includes('/review.html'))).toBe(true));
    const call = oneprdCalls().find((candidate) => candidate.url.includes('/review.html'))!;
    expect(call.url).toBe(
      '/api/projects/p1/oneprd/review.html?path=pages%2Fa.html&versionId=v2',
    );
    expect(call.init?.method ?? 'GET').toBe('GET');
  });

  it('downloads the whole frozen iteration as offline HTML', async () => {
    responds = (url) => {
      if (url.endsWith('/oneprd/deliveries')) {
        return ok({
          deliveries: [
            {
              id: 'd1',
              name: '迭代一',
              pageCount: 2,
              issues: [],
              pages: [
                { path: 'pages/a.html', versionId: 'v1', title: '首页' },
                { path: 'pages/b.html', versionId: 'b2', title: '列表' },
              ],
            },
          ],
        });
      }
      return ok({});
    };
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      downloads.push(this.download);
    });
    renderDelivery('v2');
    fireEvent.click(await screen.findByRole('button', { name: /迭代一/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Download offline review' }));

    await waitFor(() => expect(downloads).toEqual(['迭代一.review.html']));
    // 整轮离线包就是冻结交付的 review.html：两页都在里面，不退回只看当前页最新版本。
    expect(oneprdCalls().map((call) => call.url)).toContain(
      '/api/projects/p1/oneprd/deliveries/d1/review.html',
    );
    expect(oneprdCalls().some((call) => call.url.includes('/oneprd/review.html?path='))).toBe(false);
  });

  it('drops the confirmation when the destination changes', async () => {
    responds = (url) => {
      if (url.endsWith('/deliveries')) {
        return ok({ deliveries: [{ id: 'd1', name: '迭代一', pageCount: 1, pages: [] }] });
      }
      return ok({});
    };
    renderDelivery('v2');
    fireEvent.click(await screen.findByRole('button', { name: /迭代一/ }));
    const destination = screen.getByLabelText('Destination');
    fireEvent.change(destination, { target: { value: 'https://cdn.example.com/a.html' } });
    fireEvent.click(screen.getByLabelText('I confirm the scope and destination'));
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
    fireEvent.change(destination, { target: { value: 'https://cdn.example.com/b.html' } });
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  it('starts over when the viewed file or version changes', async () => {
    responds = (url) => {
      if (url.includes('/versions')) return ok({ file: {}, versions: [{ id: 'b2', version: 2 }] });
      if (url.endsWith('/api/projects/p1/files')) {
        return ok({
          files: [
            { name: 'pages/a.html', path: 'pages/a.html', kind: 'html' },
            { name: 'pages/b.html', path: 'pages/b.html', kind: 'html' },
          ],
        });
      }
      if (url.endsWith('/deliveries')) {
        return ok({ deliveries: [{ id: 'd1', name: '迭代一', pageCount: 1, pages: [] }] });
      }
      return ok({});
    };
    const view = renderDelivery('v2');
    fireEvent.click(await screen.findByRole('button', { name: /迭代一/ }));
    expect(screen.getByRole('button', { name: 'Publish' })).toBeTruthy();

    view.rerender(<PrdDelivery projectId="p1" path="pages/b.html" versionId="b2" />);
    await waitFor(() =>
      expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Freeze iteration' }));
    await waitFor(() =>
      expect((screen.getByLabelText('Page 1 file') as HTMLSelectElement).value).toBe(
        'pages/b.html',
      ),
    );
  });

  it('splits the review notes into one issue per line', async () => {
    responds = (url, init) => {
      if (url.includes('/files/')) return ok({ file: {}, versions: [{ id: 'v2', version: 2 }] });
      if (
        url.endsWith('/deliveries')
        && url.includes('/oneprd/')
        && init?.method !== 'POST'
      ) {
        return ok({ deliveries: [] });
      }
      return ok({ id: 'd1', name: '', createdAt: 1, issues: [], pages: [] });
    };
    renderDelivery('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Freeze iteration' }));
    await screen.findByLabelText('Page 1 version');
    fireEvent.change(screen.getByLabelText('Review notes'), {
      target: { value: '审批\n\n  退款  \n' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Freeze' }));

    await waitFor(() => expect(oneprdPosts()).toHaveLength(1));
    expect(JSON.parse(String(oneprdPosts()[0]!.init!.body)).issues).toEqual(['审批', '退款']);
  });

  it('refuses to freeze more than 50 issues instead of dropping lines silently', async () => {
    responds = (url) => {
      if (url.includes('/files/')) return ok({ file: {}, versions: [{ id: 'v2', version: 2 }] });
      return ok({ deliveries: [] });
    };
    renderDelivery('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Freeze iteration' }));
    await screen.findByLabelText('Page 1 version');
    const notes = screen.getByLabelText('Review notes');
    const lines = (count: number) =>
      Array.from({ length: count }, (_line, index) => `问题${index + 1}`).join('\n');

    fireEvent.change(notes, { target: { value: lines(51) } });
    expect((screen.getByRole('button', { name: 'Freeze' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/At most 50/)).toBeTruthy();

    fireEvent.change(notes, { target: { value: lines(50) } });
    expect((screen.getByRole('button', { name: 'Freeze' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('shows the frozen iteration scope from the delivery summary without refetching', async () => {
    responds = (url) => {
      if (url.endsWith('/oneprd/deliveries')) {
        return ok({
          deliveries: [
            {
              id: 'd1',
              name: '迭代一',
              pageCount: 2,
              issues: ['审批', '退款'],
              pages: [
                { path: 'pages/a.html', versionId: 'v1', title: '首页', version: 1 },
                { path: 'pages/b.html', versionId: 'b2', title: '列表', version: 2 },
              ],
            },
          ],
        });
      }
      return ok({});
    };
    renderDelivery('v2');
    fireEvent.click(await screen.findByRole('button', { name: /迭代一/ }));

    expect(await screen.findByText('退款')).toBeTruthy();
    expect(screen.getByText('首页')).toBeTruthy();
    expect(screen.getByText('pages/b.html')).toBeTruthy();
    expect(screen.getByText('v1')).toBeTruthy();
    expect(screen.getByText('v2')).toBeTruthy();
    expect(screen.queryByLabelText('Page 1 version')).toBeNull();
    // The list summary already carries the scope and the version numbers: the
    // detail fetch and the per-page version lookups must not happen.
    expect(calls.some((call) => call.url === '/api/projects/p1/oneprd/deliveries/d1')).toBe(false);
    expect(calls.some((call) => call.url.includes('/versions'))).toBe(false);
  });

  it('requires an https destination and shows its host before publishing', async () => {
    responds = (url) => {
      if (url.endsWith('/oneprd/deliveries')) {
        return ok({ deliveries: [{ id: 'd1', name: '迭代一', pageCount: 1, pages: [] }] });
      }
      return ok({});
    };
    renderDelivery('v2');
    fireEvent.click(await screen.findByRole('button', { name: /迭代一/ }));
    const destination = screen.getByLabelText('Destination');

    fireEvent.change(destination, { target: { value: 'http://cdn.example.com/a.html' } });
    expect(screen.getByText(/https:\/\//)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(
      true,
    );

    fireEvent.change(destination, { target: { value: 'https://cdn.example.com/a.html' } });
    expect(screen.getByText('cdn.example.com')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('I confirm the scope and destination'));
    expect((screen.getByRole('button', { name: 'Publish' }) as HTMLButtonElement).disabled).toBe(
      false,
    );
  });

  it('asks for versions of a nested path without escaping the separators', async () => {
    renderDelivery('v2');
    fireEvent.click(screen.getByRole('button', { name: 'Freeze iteration' }));
    await waitFor(() =>
      expect(calls.some((call) => call.url === '/api/projects/p1/files/pages/a.html/versions')).toBe(
        true,
      ),
    );
  });

  it('renders the host locale copy', async () => {
    render(
      <I18nProvider initial="zh-CN">
        <PrdDelivery projectId="p1" path="pages/a.html" versionId="v2" />
      </I18nProvider>,
    );
    expect(await screen.findByRole('heading', { name: '冻结与交付' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '导出当前版本 ZIP' })).toBeTruthy();
  });
});
