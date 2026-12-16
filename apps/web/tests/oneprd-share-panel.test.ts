// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { collectPreviewCss, openShareUrl } from '../src/oneprd/OneprdShareDialog';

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
});
