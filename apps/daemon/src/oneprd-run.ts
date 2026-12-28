import {
  isStudioPreset,
  PRD_CHAPTERS,
  PRD_EXTRAS,
  STUDIO_LIMITS,
  type PrdChapter,
  type PrdExtra,
  parseProjectPrd,
  type PrdBase,
  type PrdRun,
  type StudioPresetId,
} from '@open-design/contracts/studio';

// onePRD 是一次运行的附带产物：原型 HTML 照常落盘，需求记录只从本轮最终回复里取。
const PRD_FENCE_RE = /```\s*oneprd-json\s*\n([\s\S]*?)```/gu;
const VERSION_ID_RE = /^[A-Za-z0-9_-]+$/u;
const DIGEST_RE = /^[a-f0-9]{64}$/u;

export type PrdRunRead =
  | { ok: true; run: PrdRun | null }
  | { ok: false; code: 'BAD_REQUEST' | 'ONEPRD_EXTRACT_UNSUPPORTED'; message: string };

/** clarify/direct 生成轮可落 oneprd-json；explore 只做发现，extract 不写需求记录。 */
export function shouldCollectOneprd(run?: PrdRun | null): boolean {
  return run?.mode === 'generate' && run.approach !== 'explore';
}

/** 请求里的 oneprd 直接来自客户端，只认契约里写明的字段，非法就拒绝整次运行。 */
export function readPrdRun(value: unknown): PrdRunRead {
  if (value === undefined || value === null) return { ok: true, run: null };
  if (typeof value !== 'object' || Array.isArray(value)) {
    return { ok: false, code: 'BAD_REQUEST', message: 'oneprd must be an object' };
  }
  const raw = value as Record<string, unknown>;
  const allowed = new Set(['mode', 'path', 'base', 'preset', 'approach', 'outputs', 'section']);
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) return { ok: false, code: 'BAD_REQUEST', message: `oneprd.${key} is not a known field` };
  }
  const mode = raw['mode'];
  if (mode !== 'generate' && mode !== 'extract') {
    return { ok: false, code: 'BAD_REQUEST', message: 'oneprd.mode must be generate or extract' };
  }
  const run: PrdRun = { mode };
  const approach = raw['approach'];
  if (approach !== undefined) {
    if (approach !== 'direct' && approach !== 'explore' && approach !== 'clarify') {
      return { ok: false, code: 'BAD_REQUEST', message: 'Invalid oneprd.approach' };
    }
    run.approach = approach;
  }
  const outputs = raw['outputs'];
  if (outputs !== undefined) {
    if (!Array.isArray(outputs) || outputs.length > PRD_EXTRAS.length || !outputs.every((key) => PRD_EXTRAS.includes(key))) {
      return { ok: false, code: 'BAD_REQUEST', message: 'Invalid oneprd.outputs' };
    }
    run.outputs = [...new Set<PrdExtra>(outputs)];
  }
  if (raw['preset'] !== undefined) {
    const preset = readPreset(raw['preset']);
    if (!preset) return { ok: false, code: 'BAD_REQUEST', message: 'oneprd.preset is not a known preset' };
    run.preset = preset;
  }
  if (raw['path'] !== undefined) {
    const path = readPrdPath(raw['path']);
    if (!path) return { ok: false, code: 'BAD_REQUEST', message: 'oneprd.path must be a project-relative HTML path' };
    run.path = path;
  }
  if (raw['base'] !== undefined) {
    const base = readPrdBase(raw['base']);
    if (!base) return { ok: false, code: 'BAD_REQUEST', message: 'oneprd.base must carry a version id and a content digest' };
    run.base = base;
  }
  if (raw['section'] !== undefined) {
    const section = raw['section'] as PrdChapter;
    if (!PRD_CHAPTERS.includes(section) || !run.path || !run.base?.versionId || outputs || (approach && approach !== 'direct')) {
      return { ok: false, code: 'BAD_REQUEST', message: 'oneprd.section requires a known chapter, a versioned HTML page and direct generation' };
    }
    run.section = section;
  }
  if (mode === 'extract') {
    // 提取要求整轮对项目只读，而运行时没有硬保证（edit 权限拦不住 shell 写入）。
    return {
      ok: false,
      code: 'ONEPRD_EXTRACT_UNSUPPORTED',
      message: 'onePRD extraction is disabled: this daemon cannot guarantee a read-only run. Keep the extract action hidden and let users confirm rules on the page instead.',
    };
  }
  return { ok: true, run };
}

function readPreset(value: unknown): StudioPresetId | null {
  return isStudioPreset(value) ? value : null;
}

function readPrdPath(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const path = value.replace(/\\/g, '/').trim();
  if (!path || path.startsWith('/') || !/\.html?$/iu.test(path)) return null;
  if (path.split('/').some((segment) => segment === '..' || segment === '.' || segment.length === 0)) return null;
  return path;
}

function readPrdBase(value: unknown): PrdBase | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  const versionId = raw['versionId'];
  if (versionId !== null && (typeof versionId !== 'string' || !VERSION_ID_RE.test(versionId))) return null;
  const digest = raw['digest'];
  if (typeof digest !== 'string' || !DIGEST_RE.test(digest)) return null;
  return { versionId: versionId as string | null, digest };
}

/** 只取最后一次工具调用之后的可见文本：之前的段落不是本轮最终回复。 */
export function finalTurnSegment(text: string, lastToolMark: number): string {
  return lastToolMark > 0 && lastToolMark <= text.length ? text.slice(lastToolMark) : text;
}

export type OneprdPage = { path: string; raw: unknown };
export type OneprdPagesRead = { ok: true; pages: OneprdPage[] } | { ok: false; message: string };

/**
 * 只看本轮最终回复的最后一个 oneprd-json 代码块。
 * 被取消或中途截断的回复没有完整围栏，等于没有提案。
 */
export function parseOneprdPages(finalText: string, run?: PrdRun): OneprdPagesRead {
  const text = String(finalText ?? '');
  let block: string | null = null;
  for (const match of text.matchAll(PRD_FENCE_RE)) {
    block = match[1] ?? null;
  }
  if (block === null) return { ok: true, pages: [] };
  let parsed: unknown;
  try {
    parsed = JSON.parse(block);
  } catch {
    return { ok: false, message: 'oneprd-json block is not valid JSON' };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, message: 'oneprd-json block must be an object' };
  }
  const pages = (parsed as { pages?: unknown }).pages;
  if (!Array.isArray(pages) || pages.length === 0) {
    return { ok: false, message: 'oneprd-json block must list pages' };
  }
  const seen = new Set<string>();
  const result: OneprdPage[] = [];
  for (const page of pages) {
    const path = readPrdPath((page as { path?: unknown } | null)?.path);
    if (!path) return { ok: false, message: 'oneprd page path must be a project-relative HTML path' };
    if (seen.has(path)) return { ok: false, message: `oneprd page ${path} is duplicated` };
    seen.add(path);
    if (run?.section) {
      const value = page[run.section];
      if (pages.length !== 1 || path !== run.path || typeof value !== 'string' || !value.trim()) {
        return { ok: false, message: 'Missing or mismatched onePRD chapter' };
      }
      return { ok: true, pages: [{ path, raw: { [run.section]: value } }] };
    }
    for (const key of PRD_EXTRAS) {
      if (!run?.outputs?.includes(key)) delete page[key];
      else if (typeof page[key] !== 'string' || page[key].length > STUDIO_LIMITS.text) page[key] = '';
    }
    try {
      // 用占位 HTML 校验与原型内容无关的形状、编号和引用；落盘时带真实 HTML 再校验一次。
      parseProjectPrd(page, '<html></html>');
    } catch (err) {
      return { ok: false, message: `oneprd page ${path} is invalid: ${err instanceof Error ? err.message : String(err)}` };
    }
    result.push({ path, raw: page });
  }
  return { ok: true, pages: result };
}
