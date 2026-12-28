import { describe, expect, it } from 'vitest';

import {
  COPIED_PAGE_INLINE_SCRIPT,
  composeCopiedPageHtml,
  copiedPageFilePath,
  isCopiedPageCapture,
} from '../../src/components/copied-page';

describe('copied-page helpers', () => {
  it('writes under copied-pages and never overwrites an existing page', () => {
    const files = [
      { name: 'copied-pages/旧系统-首页.html' },
      { name: 'copied-pages/旧系统-首页-2.html' },
    ];
    expect(copiedPageFilePath([], '旧系统 首页', 'https://old.example.com')).toBe('copied-pages/旧系统-首页.html');
    expect(copiedPageFilePath(files, '旧系统 首页', 'https://old.example.com')).toBe('copied-pages/旧系统-首页-3.html');
    expect(copiedPageFilePath([], '', 'https://old.example.com')).toBe('copied-pages/old-example-com.html');
    expect(copiedPageFilePath([], '', 'not a url')).toBe('copied-pages/page.html');
  });

  it('guards capture payloads and merges a snapshot into one self-contained html', () => {
    expect(isCopiedPageCapture({ title: 't', url: 'https://a', html: '<html></html>' })).toBe(true);
    expect(isCopiedPageCapture({ title: 't', url: 'https://a', html: '' })).toBe(false);
    expect(isCopiedPageCapture(null)).toBe(false);
    const composed = composeCopiedPageHtml({
      title: '旧系统',
      url: 'https://old.example.com/',
      html: '<html><head><link rel="stylesheet" href="https://old/a.css"><title>x</title></head><body onclick="go()"><script>alert(1)</script><div>hi</div></body></html>',
      css: '.a{color:red}',
    });
    expect(composed.html).toContain('<div>hi</div>');
    expect(composed.html).toContain('<style>');
    expect(composed.html).toContain('.a{color:red}');
    expect(composed.html).not.toContain('alert(1)');
    expect(composed.html).not.toContain('onclick');
    expect(composed.html).not.toContain('a.css');
    expect(composed.title).toBe('旧系统');
  });

  it('inline capture script uses computed styles and is safe to inject', () => {
    expect(COPIED_PAGE_INLINE_SCRIPT).toContain('getComputedStyle');
    expect(COPIED_PAGE_INLINE_SCRIPT).not.toContain('</script>');
    expect(() => new Function(COPIED_PAGE_INLINE_SCRIPT)).not.toThrow();
  });

  it('inline capture script carries the fixed dead-css and hidden-dom pruning rules', () => {
    expect(COPIED_PAGE_INLINE_SCRIPT).toContain("display === 'none'");
    expect(COPIED_PAGE_INLINE_SCRIPT).toContain('matchingPseudoSelectors');
    expect(COPIED_PAGE_INLINE_SCRIPT).toContain('(?:min-|max-)?(?:block|inline)-size');
    expect(COPIED_PAGE_INLINE_SCRIPT).toContain("data-cpb");
  });
});
