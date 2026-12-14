import type { Bundle, GenerateInput, LocalDesign, Revision, Rule } from './types';
import type { PresetId } from './types';

export type SendPlan =
  | { type: 'config' }
  | { type: 'empty' }
  | { type: 'generate'; input: GenerateInput };

export function planSend(o: {
  model: string | null;
  prompt: string;
  current: Bundle | null;
  preset?: PresetId | null;
}): SendPlan {
  if (!o.model) return { type: 'config' };
  const prompt = o.prompt.trim();
  if (!prompt) return { type: 'empty' };
  // 设计系统只影响这一次发送，未选时不写字段，主进程按默认处理。
  return o.preset
    ? { type: 'generate', input: { prompt, current: o.current, preset: o.preset } }
    : { type: 'generate', input: { prompt, current: o.current } };
}

// 临时选择只在未发送时覆盖版本默认；undefined 表示沿用，null 表示明确不指定。
export function resolvePreset(
  temp: PresetId | null | undefined,
  base: PresetId | undefined,
): PresetId | null {
  return temp !== undefined ? temp : (base ?? null);
}

// 生成结果只留在内存时锁画布，避免手改旧页保存清掉唯一候选。
export function canvasLocked(o: {
  busy: boolean;
  pending: boolean;
  frozen: boolean;
  unsaved: boolean;
}): boolean {
  return o.busy || o.pending || o.frozen || o.unsaved;
}

// 待批准、待重试或保存中锁设计系统，避免提交时悄悄撤销用户新选择。
export function presetLocked(o: {
  busy: boolean;
  saving: boolean;
  pending: boolean;
  unsaved: boolean;
  frozen: boolean;
}): boolean {
  return o.busy || o.saving || o.pending || o.unsaved || o.frozen;
}

// 回看只接受精确冻结版本；读不到就拒绝另存，绝不回落当前页或示例。
export function duplicateSource(o: {
  frozen: boolean;
  exact: Bundle | null;
  current: Bundle | null;
  sample: Bundle;
}): Bundle | null {
  if (o.frozen) return o.exact;
  return o.current ?? o.sample;
}

export function latestBundle(doc: LocalDesign | null): Bundle | null {
  return doc?.versions.at(-1)?.bundle ?? null;
}

// 示例只是首屏演示，只有用户显式选择在示例上修改才交给模型。
export function modelCurrent(o: {
  doc: LocalDesign | null;
  sampleEdit: boolean;
  sample: Bundle;
}): Bundle | null {
  const bundle = latestBundle(o.doc);
  if (bundle) return bundle;
  return o.sampleEdit ? o.sample : null;
}

export type RuleChange = {
  ruleId: string;
  number: number;
  title: string;
  kind: 'changed' | 'removed';
  before: string;
  after: string;
};

function ruleText(r: Rule): string {
  return [r.title, r.detail, r.acceptance, r.status, r.anchor].join('\n');
}

export function bundleDiff(before: Bundle, after: Bundle): string[] {
  const out: string[] = [];
  if (before.title !== after.title) out.push('标题');
  if (before.preset !== after.preset) out.push('设计系统');
  if (before.background !== after.background) out.push('背景');
  if (before.goal !== after.goal) out.push('目标');
  if (JSON.stringify(before.rules) !== JSON.stringify(after.rules)) out.push('需求规则');
  if (before.html !== after.html) out.push('原型 HTML');
  if (JSON.stringify(before.nodes) !== JSON.stringify(after.nodes)) out.push('流程节点');
  if (JSON.stringify(before.edges) !== JSON.stringify(after.edges)) out.push('流程连线');
  return out;
}

export function confirmedChanges(prev: Bundle | null, next: Bundle): RuleChange[] {
  if (!prev) return [];
  const changes: RuleChange[] = [];
  for (const old of prev.rules) {
    if (old.status !== 'confirmed') continue;
    const now = next.rules.find((r) => r.id === old.id);
    if (!now) {
      changes.push({
        ruleId: old.id,
        number: old.number,
        title: old.title,
        kind: 'removed',
        before: ruleText(old),
        after: '',
      });
    } else if (ruleText(now) !== ruleText(old)) {
      changes.push({
        ruleId: old.id,
        number: old.number,
        title: now.title,
        kind: 'changed',
        before: ruleText(old),
        after: ruleText(now),
      });
    }
  }
  return changes;
}

export function versionLabel(index: number): string {
  return `版本 ${index + 1}`;
}

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

export function formatTime(at: number): string {
  const d = new Date(at);
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function summarize(text: string, max = 24): string {
  const clean = text.trim().replace(/\s+/g, ' ');
  return clean.length > max ? `${clean.slice(0, max)}…` : clean;
}

// 恢复历史版本永远写成新版本，旧版本保持不可变。
export function restoreRevision(doc: LocalDesign, index: number, at: number): Revision {
  const source = doc.versions[index];
  if (!source) throw new Error(`版本 ${index + 1} 不存在`);
  return {
    at,
    prompt: `恢复${versionLabel(index)}`,
    summary: `恢复自${versionLabel(index)}：${summarize(source.summary || source.prompt)}`,
    pending: source.pending,
    bundle: structuredClone(source.bundle),
  };
}
