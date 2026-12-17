// @vitest-environment jsdom
import { createElement } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { collectPreviewCss, OneprdShareDialog, openShareUrl } from '../src/oneprd/OneprdShareDialog';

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
      if (url === '/api/oneprd/share/projects') {
        return json({ projects: [{ id: 7, name: '侯鹏' }] });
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
});
