// PRD 文档的 Word 导出：生成 Word 兼容的单文件 HTML（.doc），章节与「复制 Markdown」一致。
import type { ProjectPrd } from '@open-design/contracts/studio';
import { PRD_EXTRAS, PRD_LABELS, PRD_STATUS_LABEL } from '@open-design/contracts/studio';

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, (ch) =>
    ch === '&' ? '&amp;' : ch === '<' ? '&lt;' : ch === '>' ? '&gt;' : ch === '"' ? '&quot;' : '&#39;',
  );

const multiline = (value: string | undefined) => escapeHtml(value || '—').replace(/\r?\n/g, '<br>');

/** Word 文件名：去掉文件系统非法字符，标题为空时退回 PRD。 */
export function prdWordFilename(title: string): string {
  const stem = title.replace(/[\\/:*?"<>|]+/gu, '-').trim().slice(0, 60) || 'PRD';
  return `${stem}.doc`;
}

export function prdWordHtml(prd: ProjectPrd): string {
  const rules = prd.rules
    .map(
      (rule) =>
        `<h3>${rule.number}. ${escapeHtml(rule.title || '未命名需求')}（${PRD_STATUS_LABEL[rule.status]}）</h3>` +
        `<p>${multiline(rule.detail)}</p>` +
        `<p><b>验收标准：</b>${rule.acceptance ? multiline(rule.acceptance) : '未写明'}</p>`,
    )
    .join('');
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(prd.title || 'PRD')}</title>` +
    '<style>body{font-family:"PingFang SC","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.7;color:#222}' +
    'h1{font-size:24px}h2{font-size:18px;margin-top:24px}h3{font-size:15px;margin-bottom:4px}</style></head><body>' +
    `<h1>${escapeHtml(prd.title || '未命名 PRD')}</h1>` +
    `<h2>背景</h2><p>${multiline(prd.background)}</p>` +
    `<h2>目标</h2><p>${multiline(prd.goal)}</p>` +
    `<h2>需求</h2>${rules || '<p>暂无需求</p>'}` +
    `<h2>AI 理想态</h2><p>${multiline(prd.ideal)}</p>` +
    `<h2>测试集</h2><p>${multiline(prd.testCases)}</p>` +
    `<h2>风险</h2><p>${multiline(prd.risks)}</p>` +
    PRD_EXTRAS.map((key) => prd[key] ? '<h2>' + PRD_LABELS[key] + '</h2><p>' + multiline(prd[key]) + '</p>' : '').join('') +
    '</body></html>';
}
