import { describe, expect, it } from 'vitest';
import { emptyPrd } from '../src/oneprd/editor-model';
import { prdWordFilename, prdWordHtml } from '../src/oneprd/prd-export';

describe('prd-export', () => {
  it('Word HTML 转义标题并带上新增章节', () => {
    const prd = {
      ...emptyPrd('请假<b>申请'),
      background: '背景',
      goal: '目标',
      ideal: '理想态',
      testCases: '用例一\n用例二',
      risks: '风险一',
    };
    const html = prdWordHtml(prd);
    expect(html).toContain('请假&lt;b&gt;申请');
    expect(html).not.toContain('<b>申请');
    expect(html).toContain('AI 理想态');
    expect(html).toContain('理想态');
    expect(html).toContain('用例一<br>用例二');
    expect(html).toContain('风险一');
  });

  it('文件名去掉非法字符并兜底 PRD', () => {
    expect(prdWordFilename('请假/申请')).toBe('请假-申请.doc');
    expect(prdWordFilename('')).toBe('PRD.doc');
  });
});
