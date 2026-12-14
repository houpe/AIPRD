// Delivery package: prototype + PRD + flow + handoff + review sheet + bundle
// as one ZIP. Ported from onePRD's aiprd-files.ts (MIT).
import JSZip from 'jszip';
import type {
  RuleStatus,
  StudioBundle,
  StudioPresetId,
} from '@open-design/contracts/studio';
import { studioPresetPrompt } from '@open-design/contracts/studio';
import { reviewDocument } from './review.js';

const STATUS_LABEL: Record<RuleStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  question: '待确认',
};

function markdownPrd(bundle: StudioBundle): string {
  const rules = bundle.rules.map((rule) => {
    const anchor = rule.anchor ? `｜锚点 \`${rule.anchor}\`` : '｜仅文档';
    const acceptance = rule.acceptance ? `\n- 验收：${rule.acceptance}` : '\n- 验收：未写明';
    return `### ${rule.number}. ${rule.title}（${STATUS_LABEL[rule.status]}${anchor}）\n\n${rule.detail}${acceptance}`;
  });
  return [
    `# ${bundle.title} PRD`,
    '## 背景',
    bundle.background,
    '## 目标',
    bundle.goal,
    '## 需求规则',
    rules.join('\n\n'),
    '## 待确认',
    bundle.rules
      .filter((rule) => rule.status === 'question')
      .map((rule) => `- ${rule.title}`)
      .join('\n') || '无',
    '',
  ].join('\n\n');
}

function markdownFlow(bundle: StudioBundle): string {
  const byId = new Map(bundle.nodes.map((node) => [node.id, node.label]));
  const edges = bundle.edges.map(
    (edge) =>
      `- ${byId.get(edge.from) ?? edge.from} → ${byId.get(edge.to) ?? edge.to}（${edge.label}）`,
  );
  const nodes = bundle.nodes.map(
    (node) => `- ${node.label}：${node.ruleIds.join('、') || '无关联规则'}`,
  );
  const mermaid = bundle.nodes.map(
    (node, index) => `  n${index}["${node.label.replace(/"/gu, "'")}"]`,
  );
  const index = new Map(bundle.nodes.map((node, i) => [node.id, `n${i}`]));
  for (const edge of bundle.edges) {
    mermaid.push(
      `  ${index.get(edge.from) ?? 'n0'} -->|${edge.label.replace(/\|/gu, '/')}| ${index.get(edge.to) ?? 'n0'}`,
    );
  }
  return [
    '# 流程图',
    '```mermaid',
    'flowchart TD',
    ...mermaid,
    '```',
    '## 页面与规则',
    nodes.join('\n'),
    '## 连线',
    edges.join('\n') || '无',
    '',
  ].join('\n\n');
}

function markdownHandoff(bundle: StudioBundle): string {
  const rows = bundle.rules.map(
    (rule) =>
      `| ${rule.number} | \`${rule.id}\` | ${rule.title} | ${STATUS_LABEL[rule.status]} | ${rule.anchor ? `\`${rule.anchor}\`` : '—'} |`,
  );
  return [
    '# AI 编程交接说明',
    `交付包《${bundle.title}》：产品需求、可运行原型与评审资料的同一份事实。`,
    '## 文件',
    '- `prototype.html`：可直接在浏览器打开的原型源码，前端事实来源。',
    '- `PRD.md`：背景、目标、规则、验收与待确认项。',
    '- `flow.md`：页面流程与规则关联，含 mermaid 图。',
    '- `bundle.json`：同一份结构化内容，字段见 `packages/contracts/src/studio.ts`。',
    '- `review.html`：自包含评审单，内容已转义，原型在沙箱内预览。',
    ...(bundle.preset ? ['## 设计系统', studioPresetPrompt(bundle.preset as StudioPresetId)] : []),
    '## 实现约定',
    '- 每条规则有稳定 `id` 与 `anchor`；前端元素用 `data-aiprd="<anchor>"` 标注，`anchor` 为空表示只有文档、没有界面锚点。',
    '- `confirmed` 规则是实现依据，不要自行改写；`question` 是待产品经理确认的事实，不要补全。',
    '- 规则与锚点：',
    '| 编号 | 规则 id | 标题 | 状态 | 锚点 |',
    '|---|---|---|---|---|',
    ...rows,
    '## 流程',
    ...bundle.edges.map(
      (edge) =>
        `- ${bundle.nodes.find((node) => node.id === edge.from)?.label ?? edge.from} → ${bundle.nodes.find((node) => node.id === edge.to)?.label ?? edge.to}（${edge.label}）`,
    ),
    '## 请勿',
    '- 不要把原型脚本搬进应用主界面执行。',
    '- 不要在交付物中加入密钥、会话或本机路径。',
    '',
  ].join('\n');
}

export function reviewForBundle(bundle: StudioBundle): string {
  return reviewDocument({ title: bundle.title, pages: [bundle], issues: [] });
}

export async function buildStudioArchive(bundle: StudioBundle): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('prototype.html', bundle.html);
  zip.file('PRD.md', markdownPrd(bundle));
  zip.file('flow.md', markdownFlow(bundle));
  zip.file('handoff.md', markdownHandoff(bundle));
  zip.file('review.html', reviewForBundle(bundle));
  zip.file('bundle.json', JSON.stringify(bundle, null, 2));
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}

// Download filename safe for both `filename=` and a CJK `filename*=`.
export function archiveFilename(title: string): { ascii: string; utf8: string } {
  const stem = title.replace(/[\\/:*?"<>|\s]+/gu, '-').slice(0, 60) || 'studio';
  const utf8 = `${stem}.zip`;
  return { ascii: utf8.replace(/[^\x20-\x7e]/gu, '_').replace(/"/gu, '_'), utf8 };
}
