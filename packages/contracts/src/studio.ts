// Studio（onePRD 移植）的共享契约：一份设计 = 原型 HTML + 需求规则 + 流程图。
// 规则同时驱动 PRD、流程图和画布角标，因此三者必须写在同一个 Bundle 里。

export const STUDIO_LIMITS = { id: 120, short: 300, text: 20_000, html: 4_000_000, items: 1000 };

// 原生项目页把需求挂到项目文件版本上：HTML 归版本，这里只存规则和流程。
export type PrdBase = { versionId: string | null; digest: string };

export const PRD_EXTRAS = ['review', 'plan', 'events', 'experiment', 'activation'] as const;
export const PRD_CHAPTERS = ['background', 'goal', 'ideal', 'testCases', 'risks', ...PRD_EXTRAS] as const;
export type PrdExtra = typeof PRD_EXTRAS[number];
export type PrdChapter = typeof PRD_CHAPTERS[number];
export const PRD_LABELS: Record<PrdChapter, string> = {
  background: '背景', goal: '目标', ideal: 'AI 理想态', testCases: '测试集', risks: '风险',
  review: '专家评审', plan: '研发计划', events: '数据埋点', experiment: 'A/B 测试', activation: '用户激活',
};
export type PrdOptions = {
  approach?: 'explore' | 'clarify' | 'direct';
  outputs?: PrdExtra[];
};

export type PrdRun = PrdOptions & {
  mode: 'generate' | 'extract';
  section?: PrdChapter;
  path?: string;
  base?: PrdBase;
  preset?: StudioPresetId;
};

export type RuleStatus = 'draft' | 'confirmed' | 'question';

// anchor 是原型元素上的 data-aiprd 值；空串表示只进文档、不挂原型。
export type StudioRule = {
  id: string;
  number: number;
  title: string;
  detail: string;
  acceptance: string;
  acceptancePending?: boolean;
  status: RuleStatus;
  category?: 'interaction' | 'business' | 'exception' | 'question';
  anchor: string;
};

export type StudioBundle = Partial<Record<PrdExtra, string>> & {
  preset?: StudioPresetId;
  title: string;
  background: string;
  goal: string;
  /** AI 理想态：上线后理想的体验与结果。旧数据缺省为空串。 */
  ideal: string;
  /** 测试集：关键用例、边界与异常。 */
  testCases: string;
  /** 风险与未决问题。 */
  risks: string;
  html: string;
  rules: StudioRule[];
  nodes: { id: string; label: string; ruleIds: string[]; offset?: { x: number; y: number } }[];
  edges: { from: string; to: string; label: string }[];
};

// 模型提案只能建议草稿：confirmed 由人工确认，runId 由 daemon 事后写入。
export type ProjectPrd = Omit<StudioBundle, 'html'> & {
  drawio?: string;
  pending: boolean;
  runId?: string;
  suggestions?: StudioRule[];
};

export type StudioRevision = {
  at: number;
  prompt: string;
  summary: string;
  pending: boolean;
  bundle: StudioBundle;
};

export type StudioDesign = { id: string; versions: StudioRevision[] };
export type StudioDesignItem = { id: string; title: string; at: number; count: number };
export type StudioSaveInput = {
  id: string | null; // null 新建，expected = 0
  expected: number; // versions.length
  revision: StudioRevision;
};
export type StudioReviewInput = { title: string; pages: StudioBundle[]; issues: string[] };

export const STUDIO_PRESETS = [
  { id: 'ztocc-jt', label: '中通冷链 · 鲸天后台', description: '深青侧栏 · 业务表格与录单' },
  { id: 'ztocc-portal', label: '中通冷链 · 客户门户', description: '白色侧栏 · 客户自助服务' },
  { id: 'ztocc-web', label: '中通冷链 · 官网', description: '品牌导航 · 产品与行业展示' },
  { id: 'ztocc-mini', label: '中通冷链 · 小程序', description: '手机单列 · 小程序与 H5' },
] as const;

export type StudioPresetId = (typeof STUDIO_PRESETS)[number]['id'];

export function isStudioPreset(value: unknown): value is StudioPresetId {
  return STUDIO_PRESETS.some(({ id }) => id === value);
}

const LAYOUT: Record<StudioPresetId, string> = {
  'ztocc-jt':
    '品牌青顶栏 56px，深青侧栏 220px，内容内边距 16px。表头 #FAFAFA、居中加粗，表头和数据行均高 40px；窄屏横滚不隐藏列。',
  'ztocc-portal':
    '顶栏 68px，白色侧栏 210px，选中底色 #E4EEF6。表头白底、居中、字重 700、高 39px。',
  'ztocc-web':
    '品牌青横向导航高 68px，无后台侧栏。首页采用全幅主视觉，产品和行业分区清晰。只用已有真实素材，不虚构图片地址、业绩和承诺。',
  'ztocc-mini':
    '研发使用 uni-app + uni-ui。以 750rpx 为设计宽度，375px 视口下 2rpx = 1px；HTML 换算为响应式 CSS。单列、触屏操作、底部安全区，不套桌面导航和表格。',
};

export function studioPresetPrompt(id: StudioPresetId): string {
  const preset = STUDIO_PRESETS.find((item) => item.id === id);
  if (!preset) throw new Error('未知设计系统');
  const rules = [
    `设计系统：${preset.label}（ZTOCC）。`,
    '用 CSS 变量统一品牌青 #00BEBE（主操作、选中、链接）和深青 #00263C（结构、青底正文）。不引入其他品牌色、默认蓝或装饰渐变。',
    'Helvetica Neue、PingFang SC、Microsoft YaHei、sans-serif。正文 14px，辅助至少 12px。间距按 4px 递增。白卡片 1px 实线 #EBEEF5、圆角 8px、无阴影。',
    '图标用单色填充 SVG，禁止描边、表情或字符代替。Logo 只用对应端的官方原图（180×40，等比），无素材则省略，不仿制。',
    LAYOUT[id],
  ];
  if (id !== 'ztocc-mini') {
    rules.push(
      '研发使用 Vue 3 + @zto/ztocc-ui。常规控件高 32px、圆角 4px。按钮悬停 #4ED5CC，输入框内描边 #DCDFE6，聚焦时品牌青。',
    );
  }
  if (id === 'ztocc-jt' || id === 'ztocc-portal') {
    rules.push(
      '业务页底色 #F3F9FE，卡片内边距 12px。列表参考 ZheaderSearch、ZtableColumn、ZPagination，表单参考 ZmodelForm。工具条与分页置于表格卡片内，分页含总数、页码和每页条数，空态「暂无数据」。',
    );
  }
  rules.push('组件库是研发交接目标；交互原型仍为自包含 HTML，不加载外部依赖，不把设计规范写成业务需求。');
  return rules.join('\n');
}

export type StudioErrorCode = 'BAD_INPUT' | 'GENERATION_INCOMPLETE' | 'NOT_FOUND' | 'CONFLICT';

export class StudioError extends Error {
  readonly code: StudioErrorCode;

  constructor(message: string, code: StudioErrorCode = 'BAD_INPUT') {
    super(message);
    this.name = 'StudioError';
    this.code = code;
  }
}

const STATUSES: readonly RuleStatus[] = ['draft', 'confirmed', 'question'];

function fail(message: string, code: StudioErrorCode = 'BAD_INPUT'): never {
  throw new StudioError(message, code);
}

function readText(value: unknown, field: string, max = STUDIO_LIMITS.text): string {
  if (typeof value !== 'string') fail(`字段 ${field} 必须是文本。`);
  if (value.length > max) fail(`字段 ${field} 超过 ${max} 字符上限。`);
  return value;
}

/** Old stored records predate a chapter; absent means empty, present must be text. */
function readOptionalText(value: unknown, field: string, max = STUDIO_LIMITS.text): string {
  if (value === undefined || value === null) return '';
  return readText(value, field, max);
}

function readId(value: unknown, field: string): string {
  const text = readText(value, field, STUDIO_LIMITS.id).trim();
  if (text.length === 0) fail(`字段 ${field} 不能为空。`);
  return text;
}

function readList(value: unknown, field: string, max = STUDIO_LIMITS.items): unknown[] {
  if (!Array.isArray(value)) fail(`字段 ${field} 必须是数组。`);
  if (value.length > max) fail(`字段 ${field} 超过 ${max} 条上限。`);
  return value;
}

function readRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    fail(`字段 ${field} 必须是对象。`);
  }
  return value as Record<string, unknown>;
}

function readRule(raw: unknown, index: number, ids: Set<string>, numbers: Set<number>): StudioRule {
  const field = `rules[${index}]`;
  const row = readRecord(raw, field);
  const id = readId(row['id'], `${field}.id`);
  if (ids.has(id)) fail(`规则 id "${id}" 重复。`);
  ids.add(id);

  const number = row['number'];
  if (typeof number !== 'number' || !Number.isInteger(number) || number < 1) {
    fail(`${field}.number 必须是正整数。`);
  }
  if (numbers.has(number)) fail(`规则编号 ${number} 重复。`);
  numbers.add(number);

  const status = row['status'];
  if (typeof status !== 'string' || !STATUSES.includes(status as RuleStatus)) {
    fail(`${field}.status 只能是 draft、confirmed 或 question。`);
  }

  return {
    id,
    number,
    title: readText(row['title'], `${field}.title`, STUDIO_LIMITS.short),
    detail: readText(row['detail'], `${field}.detail`),
    acceptance: readText(row['acceptance'], `${field}.acceptance`),
    ...(row['acceptancePending'] === true ? { acceptancePending: true } : {}),
    status: status as RuleStatus,
    ...(row.category === 'interaction' || row.category === 'business' || row.category === 'exception' || row.category === 'question'
      ? { category: row.category } : {}),
    anchor: readText(row['anchor'], `${field}.anchor`, STUDIO_LIMITS.id).trim(),
  };
}

function readNode(
  raw: unknown,
  index: number,
  ruleIds: Set<string>,
  nodeIds: Set<string>,
): StudioBundle['nodes'][number] {
  const field = `nodes[${index}]`;
  const row = readRecord(raw, field);
  const id = readId(row['id'], `${field}.id`);
  if (nodeIds.has(id)) fail(`流程节点 id "${id}" 重复。`);
  nodeIds.add(id);

  const seen = new Set<string>();
  const refIds = readList(row['ruleIds'], `${field}.ruleIds`).map((ref, refIndex) => {
    const refId = readId(ref, `${field}.ruleIds[${refIndex}]`);
    if (!ruleIds.has(refId)) fail(`流程节点 "${id}" 引用了不存在的规则 "${refId}"。`);
    if (seen.has(refId)) fail(`流程节点 "${id}" 重复引用规则 "${refId}"。`);
    seen.add(refId);
    return refId;
  });

  let offset: { x: number; y: number } | undefined;
  if (row['offset'] !== undefined) {
    const point = readRecord(row['offset'], field + '.offset');
    const x = point['x'];
    const y = point['y'];
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) {
      fail(field + '.offset 必须是有效坐标。');
    }
    offset = { x, y };
  }
  return {
    id,
    ...(offset && { offset }),
    label: readText(row['label'], `${field}.label`, STUDIO_LIMITS.short),
    ruleIds: refIds,
  };
}

function readEdge(
  raw: unknown,
  index: number,
  nodeIds: Set<string>,
  keys: Set<string>,
): StudioBundle['edges'][number] {
  const field = `edges[${index}]`;
  const row = readRecord(raw, field);
  const from = readId(row['from'], `${field}.from`);
  const to = readId(row['to'], `${field}.to`);
  if (!nodeIds.has(from)) fail(`连线起点 "${from}" 不存在。`);
  if (!nodeIds.has(to)) fail(`连线终点 "${to}" 不存在。`);
  const label = readText(row['label'], `${field}.label`, STUDIO_LIMITS.short);
  const key = `${from}\u0000${to}\u0000${label}`;
  if (keys.has(key)) fail(`连线 ${from} → ${to} 重复。`);
  keys.add(key);
  return { from, to, label };
}

/** 校验并规范化一份设计。手改后的元素可能已从原型中消失，这里不检查锚点是否仍存在。 */
export function parseStudioBundle(raw: unknown): StudioBundle {
  const row = readRecord(raw, '方案');
  const html = readText(row['html'], 'html', STUDIO_LIMITS.html);
  if (html.trim().length === 0) fail('原型 HTML 不能为空。');

  const ruleIds = new Set<string>();
  const numbers = new Set<number>();
  const rules = readList(row['rules'], 'rules').map((item, index) =>
    readRule(item, index, ruleIds, numbers),
  );

  const nodeIds = new Set<string>();
  const nodes = readList(row['nodes'], 'nodes').map((item, index) =>
    readNode(item, index, ruleIds, nodeIds),
  );

  const edgeKeys = new Set<string>();
  const edges = readList(row['edges'], 'edges', STUDIO_LIMITS.items * 2).map((item, index) =>
    readEdge(item, index, nodeIds, edgeKeys),
  );

  const preset = row['preset'];
  return {
    title: readText(row['title'], 'title', STUDIO_LIMITS.short),
    background: readText(row['background'], 'background'),
    goal: readText(row['goal'], 'goal'),
    ideal: readOptionalText(row['ideal'], 'ideal'),
    testCases: readOptionalText(row['testCases'], 'testCases'),
    risks: readOptionalText(row['risks'], 'risks'),
    ...Object.fromEntries(PRD_EXTRAS.filter((key) => row[key] !== undefined)
      .map((key) => [key, readText(row[key], key)])),
    html,
    rules,
    nodes,
    edges,
    // 只按白名单保留预置；未知值静默丢弃，旧文件和模型伪造都不阻断。
    ...(isStudioPreset(preset) ? { preset } : {}),
  };
}

export function parseStudioRevision(raw: unknown): StudioRevision {
  const row = readRecord(raw, '版本');
  const at = row['at'];
  if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) fail('版本 at 必须是时间戳。');
  const summary = row['summary'];
  const prompt = readText(row['prompt'], 'prompt');
  const pending = row['pending'];
  if (typeof pending !== 'boolean') fail('字段 pending 必须是布尔值。');
  return {
    at,
    prompt,
    summary: typeof summary === 'string' ? readText(summary, 'summary') : '',
    pending,
    bundle: parseStudioBundle(row['bundle']),
  };
}

/** 从模型回答里取出 JSON：容忍代码围栏和前后说明文字。 */
export function extractStudioJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = (fenced?.[1] ?? trimmed).trim();
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  const candidate = start >= 0 && end > start ? body.slice(start, end + 1) : body;
  try {
    return JSON.parse(candidate);
  } catch {
    fail('模型返回的不是有效 JSON，请重试。', 'GENERATION_INCOMPLETE');
  }
}

/**
 * 生成结果是候选：模型不能自己确认需求，已确认规则沿用人工结论；
 * 旧规则编号保持不变，新规则接在最大编号之后；锚点是否命中交给运行时原型校验，
 * 找不到时由标注层提示重绑（单文件脚本渲染的页面无法静态扫描 data-aiprd）。
 */
export function finalizeStudioBundle(
  next: StudioBundle,
  current: StudioBundle | null,
): StudioBundle {
  const previous = new Map<string, StudioRule>();
  for (const rule of current?.rules ?? []) previous.set(rule.id, rule);

  const usedNumbers = new Set<number>();
  let nextNumber = Math.max(0, ...(current?.rules ?? []).map((rule) => rule.number)) + 1;

  const rules = next.rules.map((rule) => {
    const old = previous.get(rule.id);
    let number = old?.number ?? nextNumber++;
    if (usedNumbers.has(number)) number = nextNumber++;
    usedNumbers.add(number);

    // 人工确认过的规则沿用原状态；模型自己写的 confirmed 一律降为草稿。
    const status = old ? old.status : rule.status === 'confirmed' ? 'draft' : rule.status;
    return { ...rule, number, status };
  });

  return { ...next, rules };
}

/** 提案里只能有需求；HTML 由调用方从当前文件提供，提案自带的 html 一律忽略。 */
export function parseProjectPrd(raw: unknown, html: string): ProjectPrd {
  const row = readRecord(raw, '需求');
  const pending = row['pending'];
  if (typeof pending !== 'boolean') fail('字段 pending 必须是布尔值。');

  const { html: _html, ...rest } = parseStudioBundle({ ...row, html });

  let suggestions: StudioRule[] | undefined;
  if (row['suggestions'] !== undefined) {
    const ids = new Set<string>();
    const numbers = new Set<number>();
    suggestions = readList(row['suggestions'], 'suggestions').map((item, index) =>
      readRule(item, index, ids, numbers),
    );
  }

  const runId = row['runId'];
  return {
    ...rest,
    ...(row['drawio'] === undefined ? {} : { drawio: readText(row['drawio'], 'drawio', STUDIO_LIMITS.html) }),
    pending,
    ...(runId === undefined || runId === null ? {} : { runId: readId(runId, 'runId') }),
    ...(suggestions && suggestions.length > 0 ? { suggestions } : {}),
  };
}

export const PRD_STATUS_LABEL: Record<RuleStatus, string> = {
  draft: '草稿',
  confirmed: '已确认',
  question: '待确认',
};

/** PRD 文档的 Markdown 导出：文档页「复制 Markdown」与交付包 PRD.md 共用。 */
export function prdMarkdown(bundle: Omit<StudioBundle, 'html'>): string {
  const rules = bundle.rules.map((rule) => {
    const anchor = rule.anchor ? `｜锚点 \`${rule.anchor}\`` : '｜仅文档';
    const acceptance = rule.acceptance ? `\n- 验收：${rule.acceptance}` : '\n- 验收：未写明';
    return `### ${rule.number}. ${rule.title}（${PRD_STATUS_LABEL[rule.status]}${anchor}）\n\n${rule.detail}${acceptance}`;
  });
  return [
    `# ${bundle.title} PRD`,
    '## 背景',
    bundle.background,
    '## 目标',
    bundle.goal,
    '## 需求规则',
    rules.join('\n\n'),
    '## AI 理想态',
    bundle.ideal,
    '## 测试集',
    bundle.testCases,
    '## 风险',
    bundle.risks,
    ...PRD_EXTRAS.flatMap((key) => bundle[key] ? ['## ' + PRD_LABELS[key], bundle[key]] : []),
    '## 待确认',
    bundle.rules
      .filter((rule) => rule.status === 'question')
      .map((rule) => `- ${rule.title}`)
      .join('\n') || '无',
    '',
  ].join('\n\n');
}

const CLAUSE_FIELDS = ['title', 'detail', 'acceptance'] as const;

export function reviseRule(previous: StudioRule, next: StudioRule): StudioRule {
  if (!previous.acceptancePending && (!previous.acceptance.trim() || previous.detail === next.detail)) return next;
  return { ...next, acceptancePending: true };
}

function sameClause(left: StudioRule, right: StudioRule): boolean {
  return CLAUSE_FIELDS.every((key) => left[key] === right[key]);
}

/**
 * 提案与已保存需求合并：确认过的条款只认人工结论，改写降为建议、遗漏的保留；
 * 已有绑定（含未命中的 @ 手绑）不因模型措辞或 HTML 变化丢失，新规则不能占用它们。
 */
export function mergeProjectPrd(
  next: ProjectPrd,
  current: ProjectPrd | undefined,
  html: string,
): ProjectPrd {
  const previous = new Map((current?.rules ?? []).map((rule) => [rule.id, rule]));
  const merged = finalizeStudioBundle(
    { ...next, html },
    current ? { ...current, html } : null,
  );

  // 模型带来的 suggestions 一律不采信；只保留待用户处理的旧建议。
  const suggestions = (current?.suggestions ?? []).map((item) =>
    item.status === 'confirmed' ? { ...item, status: 'draft' as const } : item,
  );
  const rules: StudioRule[] = [];

  for (const rule of merged.rules) {
    const old = previous.get(rule.id);
    if (!old) {
      rules.push(rule);
      continue;
    }
    const anchor = old.anchor || rule.anchor;
    if (old.status === 'confirmed' && !sameClause(old, rule)) {
      const suggestion = { ...rule, anchor, status: 'draft' as const };
      const at = suggestions.findIndex((item) => item.id === rule.id);
      if (at >= 0) suggestions[at] = suggestion;
      else suggestions.push(suggestion);
      rules.push({ ...old, anchor });
      continue;
    }
    rules.push(reviseRule(old, { ...rule, anchor, ...(old.category ? { category: old.category } : {}) }));
  }
  for (const old of previous.values()) {
    if (!rules.some((rule) => rule.id === old.id)) rules.push(old);
  }

  const { html: _html, ...rest } = merged;
  // Draw.io 是人工布局的底稿。AI 只增改提到的节点和连线，未提到的图形留给画布编辑。
  if (current?.drawio) {
    const nodes = new Map(current.nodes.map(node => [node.id, node]));
    for (const node of merged.nodes) {
      const previous = nodes.get(node.id);
      const ruleIds = [...new Set([...(previous?.ruleIds ?? []), ...node.ruleIds])];
      nodes.set(node.id, { ...node, ruleIds });
    }
    rest.nodes = [...nodes.values()];
    const pairs = new Set(merged.edges.map(edge => JSON.stringify([edge.from, edge.to])));
    rest.edges = [...current.edges.filter(edge => !pairs.has(JSON.stringify([edge.from, edge.to]))), ...merged.edges];
  }
  // 以入库校验收口：上限、引用和形状不合格的合并结果不返回，更不落盘。
  return parseProjectPrd(
    {
      ...rest,
      // 模型这一轮没写章节时保留人工已有内容，避免重新生成把三章清空。
      ideal: merged.ideal || current?.ideal || '',
      testCases: merged.testCases || current?.testCases || '',
      risks: merged.risks || current?.risks || '',
      ...Object.fromEntries(PRD_EXTRAS.filter((key) => current?.[key] !== undefined && !merged[key])
        .map((key) => [key, current?.[key]])),
      ...(current?.drawio ? { drawio: current.drawio } : {}),
      pending: next.pending,
      ...(next.runId === undefined ? {} : { runId: next.runId }),
      rules,
      ...(suggestions.length > 0 ? { suggestions } : {}),
    },
    html,
  );
}
