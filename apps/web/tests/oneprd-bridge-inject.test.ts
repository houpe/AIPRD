import { describe, expect, it } from 'vitest';

import { buildSrcdoc } from '../src/runtime/srcdoc';

// 只在需求模式打开时注入，默认关闭时 srcdoc 字节保持不变。
describe('onePRD bridge injection', () => {
  const html = '<!doctype html><html><head><title>t</title></head><body><p>hi</p></body></html>';

  it('注入点选/定位桥', () => {
    expect(buildSrcdoc(html, { aiprdBridge: true })).toContain('__oneprdBridge');
  });

  it('默认不注入', () => {
    expect(buildSrcdoc(html)).not.toContain('__oneprdBridge');
  });

  it('没有 data-aiprd 的元素也能回退到 @ 选择器锚点', () => {
    const srcdoc = buildSrcdoc(html, { aiprdBridge: true });
    // 桥必须会用 nth-of-type 造选择器，并把锚点写回元素，手工标注才定位得到。
    expect(srcdoc).toContain('nth-of-type');
    expect(srcdoc).toContain("setAttribute('data-aiprd'");
  });
});
