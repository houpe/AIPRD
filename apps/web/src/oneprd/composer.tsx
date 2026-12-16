// 原生项目对话里的 onePRD 输入与事件桥。
//
// 输入区只决定「这一发要不要带 oneprd，带什么」；规则、角标和版本都由
// FileWorkspace（任务 5）负责。两边通过 window 上的四个 CustomEvent 协作：
//   oneprd:context   —— 编辑器发布当前激活文件和版本基线（生成/提取的落点）
//   oneprd:sync      —— 编辑器要求把待同步的修改填进输入框（只填不发）
//   oneprd:proposal  —— 提取完成后把草稿交给编辑器（不建版）
//   oneprd:refresh   —— 生成完成后让编辑器重新加载未被修改的文档
// detail 形状共享，按 projectId + path 过滤，避免另一个项目同名文件串数据。
import { useCallback, useEffect, useRef, useState } from 'react';
import { PRD_EXTRAS, type PrdBase, type PrdChapter, type PrdOptions, type PrdRun, type ProjectPrd, type StudioPresetId } from '@open-design/contracts/studio';
import { useI18n } from '../i18n';
import type { ChatMessage } from '../types';
import { onePrdText, workflowText } from './locale';
import { TemplateFields, useProjectDraft, type Chapter } from './ProjectDraft';

export const ONEPRD_EVENT = {
  context: 'oneprd:context',
  sync: 'oneprd:sync',
  proposal: 'oneprd:proposal',
  refresh: 'oneprd:refresh',
  start: 'oneprd:start',
  suggestion: 'oneprd:suggestion',
} as const;

export type OneprdEvent = keyof typeof ONEPRD_EVENT;
export type OneprdMode = 'off' | 'generate' | 'extract';

export type OneprdDetail = {
  chapter?: { key: Chapter; original: string; token: string; answer?: string };
  projectId: string;
  path: string;
  base?: PrdBase;
  oneprd?: ProjectPrd;
  prompt?: string;
  section?: PrdChapter;
  runId?: string;
};

export type OneprdRunResult = {
  section?: PrdChapter;
  mode: 'generate' | 'extract';
  runId?: string;
  path?: string;
  base?: PrdBase;
  oneprd?: ProjectPrd;
};

export type OneprdFinishOutcome = 'proposal' | 'refresh' | 'stale' | null;

export function readOneprdDetail(value: unknown): OneprdDetail | null {
  if (!value || typeof value !== 'object') return null;
  const detail = value as Partial<OneprdDetail>;
  if (typeof detail.projectId !== 'string' || detail.projectId.length === 0) return null;
  if (typeof detail.path !== 'string') return null;
  return detail as OneprdDetail;
}

// 编辑器可能先于输入区挂载就发事件，留最后一份基线/待回填，挂载时补读。
const lastContext = new Map<string, OneprdDetail>();
const pendingSync = new Map<string, OneprdDetail>();
const suggestions = new Map<string, OneprdDetail>();

export function chapterReply(projectId: string) {
  return suggestions.get(projectId)?.chapter;
}

function finishChapter(request: OneprdDetail, response: string) {
  const { projectId, chapter } = request;
  if (!chapter || chapterReply(projectId)?.token !== chapter.token) return;
  const answer = response.trim().replace(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i, '$1').trim();
  if (answer) dispatchOneprd('suggestion', { ...request, chapter: { ...chapter, answer } });
}

/** 测试用：清掉跨挂载的缓冲，避免上一条用例的基线串到下一条。 */
export function resetOneprdStore(): void {
  lastContext.clear();
  pendingSync.clear();
  suggestions.clear();
}

export function dispatchOneprd(event: OneprdEvent, detail: OneprdDetail): void {
  if (typeof window === 'undefined') return;
  if (event === 'context') lastContext.set(detail.projectId, detail);
  if (event === 'sync') pendingSync.set(detail.projectId, detail);
  if (event === 'suggestion' || (event === 'sync' && detail.chapter)) {
    if (detail.chapter) suggestions.set(detail.projectId, detail);
    else suggestions.delete(detail.projectId);
  }
  window.dispatchEvent(new CustomEvent(ONEPRD_EVENT[event], { detail }));
}

/** off 不发；提取必须有落点文件；预设只在生成时进入请求，不当设计系统包。 */
export function buildPrdRun(
  mode: OneprdMode,
  context: OneprdDetail | null,
  preset: StudioPresetId | null,
): PrdRun | undefined {
  if (mode === 'off') return undefined;
  if (mode === 'extract') {
    if (!context?.path) return undefined;
    return {
      mode: 'extract',
      path: context.path,
      ...(context.base ? { base: context.base } : {}),
    };
  }
  return {
    mode: 'generate',
    ...(context?.path ? { path: context.path } : {}),
    ...(context?.base ? { base: context.base } : {}),
    ...(preset ? { preset } : {}),
  };
}

function sameFile(detail: OneprdDetail, projectId: string | null, path: string | null): boolean {
  if (!projectId || detail.projectId !== projectId) return false;
  if (path && detail.path && path !== detail.path) return false;
  return true;
}

export function useOneprdComposer(options: {
  projectId: string | null;
  messages?: ChatMessage[];
  onFillInput?: (prompt: string) => void;
}) {
  const { projectId, onFillInput, messages } = options;
  const [choice, setMode] = useState<OneprdMode | null>(null);
  const [settings, setSettings] = useState<PrdOptions>({});
  const [request, setRequest] = useState<OneprdDetail | null>(null);
  const [preset, setPreset] = useState<StudioPresetId | null>(null);
  const [context, setContext] = useState<OneprdDetail | null>(null);
  const contextRef = useRef<OneprdDetail | null>(null);
  // 默认值跟随当前文件，用户明确选择的 off 不被保存或刷新覆盖。
  const mode: OneprdMode = choice ?? (context?.oneprd ? 'generate' : 'off');
  const fillRef = useRef(onFillInput);
  fillRef.current = onFillInput;

  useEffect(() => {
    setMode(null);
    setSettings({});
    setPreset(null);
    setRequest(null);
    setContext(null);
    contextRef.current = null;
    if (typeof window === 'undefined') return undefined;
    const applyContext = (detail: OneprdDetail) => {
      if (!projectId || detail.projectId !== projectId) return;
      contextRef.current = detail;
      setContext(detail);
    };
    const onContext = (event: Event) => {
      const detail = readOneprdDetail((event as CustomEvent).detail);
      if (detail) applyContext(detail);
    };
    const stored = projectId ? lastContext.get(projectId) : undefined;
    if (stored) applyContext(stored);
    const fill = (detail: OneprdDetail) => {
      if (!sameFile(detail, projectId, contextRef.current?.path ?? null)) return;
      pendingSync.delete(detail.projectId);
      setRequest(detail.section || detail.chapter ? detail : null);
      if (detail.chapter) {
        fillRef.current?.(detail.prompt ?? '');
        return;
      }
      setMode('generate');
      setSettings({ outputs: PRD_EXTRAS.filter((key) => detail.oneprd?.[key] !== undefined) });
      fillRef.current?.(detail.prompt ?? '');
    };
    const queued = projectId ? pendingSync.get(projectId) : undefined;
    if (queued) fill(queued);
    const fillInput = (event: Event) => {
      const detail = readOneprdDetail((event as CustomEvent).detail);
      if (detail) fill(detail);
    };
    window.addEventListener(ONEPRD_EVENT.context, onContext);
    window.addEventListener(ONEPRD_EVENT.sync, fillInput);
    return () => {
      window.removeEventListener(ONEPRD_EVENT.context, onContext);
      window.removeEventListener(ONEPRD_EVENT.sync, fillInput);
    };
  }, [projectId]);

  const marker = request?.chapter && request.prompt?.split('\n')[0];
  useEffect(() => {
    if (!request || !marker || !messages || request.projectId !== projectId) return;
    const index = messages.findIndex(item => item.role === 'user' && item.content.trim().startsWith(marker));
    if (index < 0) return;
    const reply = messages[index + 1];
    if (reply?.role !== 'assistant' || reply.runStatus !== 'succeeded' || !reply.content.trim()) return;
    finishChapter(request, reply.content);
    setRequest(null);
  }, [messages, request, marker, projectId]);
  const buildRun = (message?: string) => {
    if (marker && message?.startsWith(marker)) return undefined;
    const run = buildPrdRun(mode, contextRef.current, preset);
    if (run?.mode !== 'generate') return run;
    if (request?.section && request.prompt && message?.startsWith(request.prompt.split('\n')[0]!)) {
      return { ...run, section: request.section, path: request.path, base: request.base };
    }
    return { ...run, ...settings };
  };

  const startRun = (run: PrdRun) => {
    if (projectId && run.path && run.section) dispatchOneprd('start', { projectId, path: run.path, section: run.section });
    setRequest(null);
    setMode(run.mode);
    setPreset(run.preset ?? null);
    if (!run.section) setSettings(run.outputs ? { outputs: run.outputs } : {});
  };

  /**
   * 运行结束统一从这里出门：提取只交草稿，生成只发刷新；基线摘要变了
   * 说明回复属于旧版本，宁可丢弃也不覆盖用户当前草稿。
   */
  const finishRun = useCallback(
    (result: OneprdRunResult): OneprdFinishOutcome => {
      if (!projectId) return null;
      const current = contextRef.current;
      if (result.mode === 'extract') {
        if (!result.oneprd) return null;
        const currentDigest = current?.base?.digest;
        if (result.base?.digest && currentDigest && result.base.digest !== currentDigest) {
          return 'stale';
        }
        dispatchOneprd('proposal', {
          projectId,
          path: result.path ?? current?.path ?? '',
          ...(result.base ? { base: result.base } : {}),
          oneprd: result.oneprd,
        });
        return 'proposal';
      }
      dispatchOneprd('refresh', {
        projectId,
        runId: result.runId,
        section: result.section,
        path: result.path ?? current?.path ?? '',
        ...(result.base ? { base: result.base } : {}),
      });
      return 'refresh';
    },
    [projectId],
  );

  return {
    mode,
    setMode,
    settings,
    setSettings,
    startRun,
    preset,
    setPreset,
    context,
    activePath: context?.path ?? null,
    buildRun,
    finishRun,
  };
}

export type OneprdToggleProps = {
  projectId?: string;
  settings?: PrdOptions;
  onSettings?: (settings: PrdOptions) => void;
  mode: OneprdMode;
  onModeChange: (mode: OneprdMode) => void;
  /** 只有选中了项目文件才提供「仅提取需求」。 */
  hasFile: boolean;
  disabled?: boolean;
};

export function OneprdToggle({ projectId, mode, onModeChange, hasFile, disabled, settings = {}, onSettings }: OneprdToggleProps) {
  const { locale } = useI18n();
  const label = onePrdText(locale);
  const copy = workflowText(locale);
  const dialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);
  const project = useProjectDraft(projectId ?? '', !!projectId && opened, disabled);
  const approach = settings.approach ?? 'direct';
  const outputs = settings.outputs ?? [];
  const toggle = (next: OneprdMode) => onModeChange(mode === next ? 'off' : next);
  return (
    <span className="oneprd-toggle" data-testid="oneprd-toggle">
      <button
        type="button"
        className={`ghost oneprd-toggle__btn${mode === 'generate' ? ' is-active' : ''}`}
        aria-pressed={mode === 'generate'}
        title={label.generateHint}
        disabled={disabled}
        onClick={() => toggle('generate')}
        data-testid="oneprd-toggle-generate"
      >
        {mode === 'generate' && onSettings ? 'PRD ✓' : label.generate}
      </button>
      {mode === 'generate' && onSettings && <>
        <button type="button" disabled={disabled} className="oneprd-toggle__btn" aria-haspopup="dialog"
          onClick={() => { setOpened(true); dialog.current?.showModal(); }}>
          {copy[approach]}{outputs.length ? ' +' + outputs.length : ''} ▾
        </button>
        <dialog ref={dialog} className="oneprd-options" aria-label={copy.settings} onClose={() => setOpened(false)}
          onCancel={event => { if (project.dirty || project.saving) event.preventDefault(); }}>
          <strong>{copy.settings}</strong>
          {(['explore', 'clarify', 'direct'] as const).map((key, index) => (
            <label key={key}>
              <input type="radio" name="prd-approach" checked={key === approach}
                onChange={() => onSettings({ ...settings, approach: key })} />
              <span>{copy[key]}<small>{copy.hints[index]}</small></span>
            </label>
          ))}
          {opened && project.draft && <TemplateFields draft={project.draft} onChange={project.setDraft} />}
          {project.error && <p role="alert">{project.error}
            {project.dirty && <button type="button" onClick={project.discard}>{locale.startsWith('zh') ? '放弃修改' : 'Discard'}</button>}
          </p>}
          <strong>{copy.extras}</strong>
          <div>{PRD_EXTRAS.map((key) => (
            <label key={key}>
              <input type="checkbox" checked={outputs.includes(key)} onChange={(event) => onSettings({
                ...settings, outputs: event.target.checked ? [...outputs, key] : outputs.filter((item) => item !== key),
              })} />{copy.labels[key]}
            </label>
          ))}</div>
          <button type="button" className="oneprd-toggle__btn is-active" onClick={async () => {
            if (!(project.dirty || project.saving) || await project.flush()) dialog.current?.close();
          }}>{copy.done}</button>
        </dialog>
      </>}
      {hasFile ? (
        <button
          type="button"
          className={`ghost oneprd-toggle__btn${mode === 'extract' ? ' is-active' : ''}`}
          aria-pressed={mode === 'extract'}
          disabled={disabled}
          onClick={() => toggle('extract')}
          data-testid="oneprd-toggle-extract"
        >
          {label.extract}
        </button>
      ) : null}
    </span>
  );
}
