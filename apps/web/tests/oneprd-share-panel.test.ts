// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { collectPreviewCss, OneprdShareDialog, openShareUrl, type SharePayload } from '../src/oneprd/OneprdShareDialog';

describe('onePRD share panel helpers', () => {
  it('takes the preview rules and the current theme, nothing else', () => {
    document.head.innerHTML = [
      '<style>.pv-x{color:red}.other{color:blue}',
      '@media (max-width:1px){.oneprd-y{display:none}.nope{color:green}}',
      '@media print{.nope{color:black}}</style>',
    ].join('');
    const css = collectPreviewCss(document);
    expect(css.startsWith(':root{')).toBe(true);
    expect(css).toContain('.pv-x');
    expect(css).toContain('.oneprd-y');
    expect(css).toContain('@media (max-width:1px)');
    expect(css).not.toContain('.other');
    // A kept @media block travels whole; only the block without preview rules is dropped.
    expect(css).not.toContain('.nope { color: black; }');
    expect(css).not.toContain('@media print');
  });

  it('only opens https share links (or loopback http for local testing)', () => {
    const open = vi.spyOn(window, 'open').mockImplementation(() => null);
    openShareUrl('javascript:alert(1)');
    openShareUrl('http://evil.example/s/abc/');
    openShareUrl('not a url');
    expect(open).not.toHaveBeenCalled();
    openShareUrl('https://axure.houpe.top/s/abc/');
    openShareUrl('http://127.0.0.1:7855/s/abc/');
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith('http://127.0.0.1:7855/s/abc/', '_blank', 'noopener,noreferrer');
    open.mockRestore();
  });

  it('reuses the remembered project directory when creating a new share', async () => {
    localStorage.setItem('od.oneprdShare.projectId', '7');
    const bodies: Array<{ project_id?: number | null }> = [];
    const json = (body: unknown) => new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/oneprd/share/config') return json({ loggedIn: true });
      if (url === '/api/oneprd/share/projects' || (url.endsWith('/oneprd/share') && (init?.method ?? 'GET') === 'GET')) {
        // No share on the host for this project yet: the first-time flow.
        return json(url.endsWith('/oneprd/share') ? { shared: null } : { projects: [{ id: 7, name: '侯鹏' }] });
      }
      if (url.includes('/oneprd/share')) {
        const body = JSON.parse(String(init?.body || '{}')) as { project_id?: number | null };
        bodies.push(body);
        const projectId = body.project_id ?? null;
        return json({
          short_id: 's1',
          name: 'p',
          url: 'https://axure.houpe.top/s/s1/',
          access_code: '1234',
          views: 0,
          viewers: 0,
          project_id: projectId,
          project_name: projectId ? '侯鹏' : null,
          updated_at: null,
          created_at: null,
          created: bodies.length === 1,
        });
      }
      return json({});
    }));
    try {
      render(createElement(OneprdShareDialog, {
        projectId: 'p1',
        path: 'index.html',
        onClose: () => {},
      }));
      fireEvent.click(await screen.findByRole('button', { name: /生成并复制链接/ }));
      const select = await screen.findByLabelText('项目目录') as HTMLSelectElement;
      await waitFor(() => expect(select.value).toBe('7'));
      expect(bodies).toHaveLength(2);
      expect(bodies[0]).not.toHaveProperty('project_id');
      expect(bodies[1]).toMatchObject({ project_id: 7 });
      expect(localStorage.getItem('od.oneprdShare.projectId')).toBe('7');
    } finally {
      cleanup();
      localStorage.clear();
      vi.unstubAllGlobals();
    }
  });

  const existingShare: SharePayload = {
    short_id: 's1',
    name: 'p',
    url: 'https://axure.houpe.top/s/s1/',
    access_code: '2468',
    views: 3,
    viewers: 1,
    project_id: null,
    project_name: null,
    updated_at: '2026-12-29T10:00:00Z',
    created_at: null,
  };

  /** The daemon and the share host as the dialog sees them. */
  function shareHost(shared: SharePayload | null, answerToShare: SharePayload) {
    const uploads: Array<Record<string, unknown>> = [];
    const json = (body: unknown) => new Response(JSON.stringify(body), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url === '/api/oneprd/share/config') return json({ loggedIn: true });
      if (url === '/api/oneprd/share/projects') return json({ projects: [] });
      if (url.endsWith('/oneprd/share') && (init?.method ?? 'GET') === 'GET') return json({ shared });
      if (url.endsWith('/oneprd/share')) {
        uploads.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
        return json(answerToShare);
      }
      return json({});
    }));
    return uploads;
  }

  const openDialog = async () => {
    const view = render(createElement(OneprdShareDialog, { projectId: 'p1', path: 'index.html', onClose: () => {} }));
    await screen.findByRole('dialog', { name: '分享' });
    return view;
  };

  it('shows a project that was already shared its link, and does not upload again when nothing changed', async () => {
    const uploads = shareHost(existingShare, { ...existingShare, hash: 'h1', unchanged: true });
    try {
      await openDialog();
      await screen.findByText('https://axure.houpe.top/s/s1/');
      expect(screen.queryByRole('button', { name: /生成并复制链接/ })).toBeNull();
      expect(screen.getByRole('status').textContent).toContain('这个项目已经分享过');
      fireEvent.click(screen.getByRole('button', { name: /更新分享/ }));
      await screen.findByText(/内容没有变化，分享已是最新/);
      // One request, marked "only if changed"; the directory is left alone.
      expect(uploads).toHaveLength(1);
      expect(uploads[0]).toMatchObject({ onlyIfChanged: true });
      expect(uploads[0]).not.toHaveProperty('project_id');
      expect(screen.getByText('2468')).toBeTruthy();
    } finally {
      cleanup();
      localStorage.clear();
      vi.unstubAllGlobals();
    }
  });

  it('uploads and says so when the project changed since its last share', async () => {
    shareHost(existingShare, { ...existingShare, created: false, hash: 'h2', updated_at: '2026-12-29T11:00:00Z' });
    try {
      await openDialog();
      await screen.findByText('https://axure.houpe.top/s/s1/');
      fireEvent.click(screen.getByRole('button', { name: /更新分享/ }));
      await screen.findByText(/已更新到最新版本，链接和密码不变/);
      expect(screen.queryByText(/内容没有变化/)).toBeNull();
    } finally {
      cleanup();
      localStorage.clear();
      vi.unstubAllGlobals();
    }
  });

  it('offers a first share to a project that has none on the share host', async () => {
    shareHost(null, { ...existingShare, created: true });
    try {
      await openDialog();
      fireEvent.click(await screen.findByRole('button', { name: /生成并复制链接/ }));
      await screen.findByText(/已创建分享/);
      expect(screen.queryByRole('button', { name: /更新分享/ })).toBeNull();
    } finally {
      cleanup();
      localStorage.clear();
      vi.unstubAllGlobals();
    }
  });

  it('has no switch: link access is what a share is, not a setting to turn off', async () => {
    shareHost(existingShare, existingShare);
    try {
      await openDialog();
      await screen.findByText('https://axure.houpe.top/s/s1/');
      expect(screen.queryByText('链接访问')).toBeNull();
      expect(screen.queryByRole('switch')).toBeNull();
      expect(screen.queryByRole('checkbox')).toBeNull();
    } finally {
      cleanup();
      localStorage.clear();
      vi.unstubAllGlobals();
    }
  });
});
