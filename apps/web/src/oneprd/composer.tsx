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
import type { PrdBase, PrdRun, ProjectPrd, StudioPresetId } from '@open-design/contracts/studio';
import { useI18n } from '../i18n';
import { onePrdText } from './locale';

export const ONEPRD_EVENT = {
  context: 'oneprd:context',
  sync: 'oneprd:sync',
  proposal: 'oneprd:proposal',
  refresh: 'oneprd:refresh',
} as const;

export type OneprdEvent = keyof typeof ONEPRD_EVENT;
export type OneprdMode = 'off' | 'generate' | 'extract';

export type OneprdDetail = {
  projectId: string;
  path: string;
  base?: PrdBase;
  oneprd?: ProjectPrd;
  prompt?: string;
};

export type OneprdRunResult = {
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

/** 测试用：清掉跨挂载的缓冲，避免上一条用例的基线串到下一条。 */
export function resetOneprdStore(): void {
  lastContext.clear();
  pendingSync.clear();
}

export function dispatchOneprd(event: OneprdEvent, detail: OneprdDetail): void {
  if (typeof window === 'undefined') return;
  if (event === 'context') lastContext.set(detail.projectId, detail);
  if (event === 'sync') pendingSync.set(detail.projectId, detail);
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
  onFillInput?: (prompt: string) => void;
}) {
  const { projectId, onFillInput } = options;
  const [mode, setMode] = useState<OneprdMode>('off');
  const [preset, setPreset] = useState<StudioPresetId | null>(null);
  const [context, setContext] = useState<OneprdDetail | null>(null);
  const contextRef = useRef<OneprdDetail | null>(null);
  const modeRef = useRef<OneprdMode>('off');
  const fillRef = useRef(onFillInput);
  fillRef.current = onFillInput;

  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);

  useEffect(() => {
    setContext(null);
    contextRef.current = null;
    if (typeof window === 'undefined') return undefined;
    const applyContext = (detail: OneprdDetail) => {
      if (!projectId || detail.projectId !== projectId) return;
      contextRef.current = detail;
      setContext(detail);
      // 已有需求的页面继续生成时默认沿用，普通对话仍默认关闭。
      if (detail.oneprd && modeRef.current === 'off') setMode('generate');
    };
    const onContext = (event: Event) => {
      const detail = readOneprdDetail((event as CustomEvent).detail);
      if (detail) applyContext(detail);
    };
    const stored = projectId ? lastContext.get(projectId) : undefined;
    if (stored) applyContext(stored);
    const queued = projectId ? pendingSync.get(projectId) : undefined;
    if (queued) {
      pendingSync.delete(projectId as string);
      fillRef.current?.(queued.prompt ?? '');
    }
    const fillInput = (event: Event) => {
      const detail = readOneprdDetail((event as CustomEvent).detail);
      if (!detail || !sameFile(detail, projectId, contextRef.current?.path ?? null)) return;
      fillRef.current?.(detail.prompt ?? '');
    };
    window.addEventListener(ONEPRD_EVENT.context, onContext);
    window.addEventListener(ONEPRD_EVENT.sync, fillInput);
    return () => {
      window.removeEventListener(ONEPRD_EVENT.context, onContext);
      window.removeEventListener(ONEPRD_EVENT.sync, fillInput);
    };
  }, [projectId]);

  const buildRun = useCallback(
    () => buildPrdRun(mode, contextRef.current, preset),
    [mode, preset],
  );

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
    preset,
    setPreset,
    context,
    activePath: context?.path ?? null,
    buildRun,
    finishRun,
  };
}

export type OneprdToggleProps = {
  mode: OneprdMode;
  onModeChange: (mode: OneprdMode) => void;
  /** 只有选中了项目文件才提供「仅提取需求」。 */
  hasFile: boolean;
  disabled?: boolean;
};

export function OneprdToggle({ mode, onModeChange, hasFile, disabled }: OneprdToggleProps) {
  const { locale } = useI18n();
  const label = onePrdText(locale);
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
        {label.generate}
      </button>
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
