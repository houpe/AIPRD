// onePRD 的文件级编辑器：清单、PRD 文档、流程、历史都挂在同一个草稿上。
//
// 状态归属：草稿只属于当前文件编辑器；版本基线（PrdBase）决定保存落点，
// 409 时草稿留在手里。对话侧通过 composer.tsx 的四个事件协作，本文件只
// 发 context/sync，只收 proposal/refresh。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, LoaderCircle, MessageSquarePlus, MousePointerBan, Undo2, X } from 'lucide-react';
import type { ProjectFileVersion, WorkspaceCollabContext } from '@open-design/contracts';
import { PRD_CHAPTERS, PRD_EXTRAS, prdMarkdown, reviseRule, type PrdBase, type PrdChapter, type ProjectPrd, type StudioRule } from '@open-design/contracts/studio';
import { prdWordFilename, prdWordHtml } from './prd-export';
import { workspaceProjectHeaders, workspaceResourceUrl } from '../collab/workspace-identity';
import { useAutosave } from './useAutosave';
import { oneprdPreviewUrl } from './preview-url';
import { useI18n } from '../i18n';
import {
  ONEPRD_EVENT,
  dispatchOneprd,
  readOneprdDetail,
  type OneprdDetail,
} from './composer';
import {
  focusOneprd,
  probeOneprd,
  readOneprdMessage,
  setOneprdPicking,
  type OneprdRect,
} from './bridge';
import {
  badgeLayout,
  emptyPrd,
  prdDirty,
  rebindRule,
  removeRule,
  ruleVisibility,
} from './editor-model';
import { oneprdEditorText } from './editor-i18n';
import { buildSyncPrompt, changedRuleIds, ruleLinks } from './flow-model';
import { workflowText } from './locale';
import { DrawioEditor } from './DrawioEditor';
import { AnnotationOverlay, RuleDock } from './AnnotationOverlay';
import { AiEditMarks } from './AiEditMarks';
import { EditQueue, createEditItem, useEditQueue, useEditRun } from './EditQueue';
import { AiNote, QuickNote, categories, categoryNames, type EditTarget } from './QuickNote';
import type { OneprdTab } from './OneprdTabs';
import { PrdDelivery } from './PrdDelivery';
import { OneprdShareDialog } from './OneprdShareDialog';
import { VersionChanges } from './VersionChanges';
import { MarkdownToolbar } from './MarkdownToolbar';
import './editor.css';

export interface OneprdEditorProps {
  projectId: string;
  projectName?: string;
  path: string;
  /** 预览栈节点：角标挂进这里，iframe 也从这里取当前活动的那个。 */
  host: HTMLElement | null;
  actionsHost?: HTMLElement | null;
  flowTools?: HTMLElement | null;
  /** srcDoc 世代标识：换了文档就把旧位置作废。 */
  reloadKey: number;
  /** 面板可见性由宿主工具条控制；关掉只隐藏，草稿留在原处。 */
  active?: boolean;
  /** 顶栏文字入口选中的视图；外部点标签时用它切换。 */
  view?: Tab;
  flowNode?: string;
  onView?: (tab: Tab) => void;
  onAnnotating?: (active: boolean) => void;
  onCount?: (count: number) => void;
  /** 宿主已解析好的工作区身份：自己再挂一个 useWorkspaceContext 会多一条轮询。 */
  workspaceContext?: WorkspaceCollabContext | null;
  onClose: () => void;
  /** 流程图顶部内嵌模式：自动保存已接管，不显示手动同步/保存/关闭与已保存提示。 */
  flowHeaderMode?: boolean;
  onFileSaved?: () => Promise<void> | void;
  /** 草稿有未保存修改时上抛，宿主据此在关标签/离开项目/刷新时拦截。 */
  onDirtyChange?: (dirty: boolean) => void;
  onElementEdit?: (prompt: string, draft: boolean) => Promise<boolean>;
  runInFlight?: boolean;
}

type Tab = OneprdTab;
type DraftMessage = { tone: 'info' | 'error'; text: string; retryDelay?: number };

function DocChapterField({ label, value, placeholder, autoFocus, active, onChange, onFocus, onBlur }: {
  label: string;
  value: string;
  placeholder: string;
  autoFocus: boolean;
  active: boolean;
  onChange: (next: string) => void;
  onFocus: () => void;
  onBlur: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement>(null);
  return <>
    {active && <MarkdownToolbar textareaRef={ref} value={value} onChange={onChange} />}
    <textarea ref={ref} className="oneprd-doc__text" rows={1} aria-label={label} value={value}
      placeholder={placeholder} autoFocus={autoFocus} onFocus={onFocus} onBlur={onBlur}
      onChange={event => onChange(event.target.value)} />
  </>;
}

function versionsUrl(projectId: string, filePath: string): string {
  const safe = filePath.split('/').map(encodeURIComponent).join('/');
  return `/api/projects/${encodeURIComponent(projectId)}/files/${safe}/versions`;
}

function stemOf(filePath: string): string {
  return (filePath.split('/').pop() ?? filePath).replace(/\.html?$/i, '');
}

function subscribeOneprd(event: string, handler: (detail: OneprdDetail) => void): () => void {
  const listener = (raw: Event) => {
    const detail = readOneprdDetail((raw as CustomEvent).detail);
    if (detail) handler(detail);
  };
  window.addEventListener(event, listener);
  return () => window.removeEventListener(event, listener);
}

export function OneprdEditor({
  projectId,
  projectName,
  path,
  host,
  actionsHost = null,
  flowTools,
  reloadKey,
  active = true,
  view,
  flowNode,
  onView,
  onCount,
  onAnnotating,
  workspaceContext = null,
  onClose,
  flowHeaderMode = false,
  onFileSaved,
  onDirtyChange,
  onElementEdit,
  runInFlight = false,
}: OneprdEditorProps) {
  const { locale } = useI18n();
  const text = oneprdEditorText(locale);
  const copy = workflowText(locale);
  const [running, setRunning] = useState<PrdChapter>();
  const [base, setBase] = useState<PrdBase | null>(null);
  const [saved, setSaved] = useState<ProjectPrd | null>(null);
  const [draft, setDraft] = useState<ProjectPrd | null>(null);
  const blankFlow = useMemo(() => emptyPrd(stemOf(path)), [path]);
  const [versions, setVersions] = useState<ProjectFileVersion[]>([]);
  const [historyView, setHistoryView] = useState<{ version: ProjectFileVersion; oneprd: ProjectPrd | null } | null>(null);
  const [rects, setRects] = useState<OneprdRect[] | null>(null);
  const [tab, setTabState] = useState<Tab>('rules');
  const [pickTarget, setPickTarget] = useState<string | null>(null);
  const [message, setMessage] = useState<DraftMessage | null>(null);
  const [conflict, setConflict] = useState(false);
  const [restoring, setBusy] = useState(false);
  const [focusRule, setFocusRule] = useState<string | null>(null);
  const [writing, setWriting] = useState<PrdChapter>();
  const [overlaySelected, setOverlaySelected] = useState<string | null>(null);
  const [quick, setQuick] = useState<StudioRule | null>(null);
  const [element, setElement] = useState<EditTarget | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const queue = useEditQueue();
  useEditRun(queue, runInFlight);
  const editing = !!onElementEdit;
  const picking = editing ? !element : active && tab === 'rules' && pickTarget !== null;
  const selected = element?.anchor ?? (active && tab === 'rules' ? quick?.anchor : undefined);
  const annotating = active && tab === 'rules' && (pickTarget !== null || !!quick);
  useEffect(() => { onAnnotating?.(annotating); }, [annotating, onAnnotating]);
  useEffect(() => { setElement(null); }, [queue.scope, path, editing]);
  const [filter, setFilter] = useState<StudioRule['category']>();
  const zh = locale.startsWith('zh');
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);
  // 上一次保存前的版本（含 null）：保存后「本次已存变化」靠它比出来。
  const [previousSaved, setPreviousSaved] = useState<{ value: ProjectPrd | null } | null>(null);
  const setTab = (next: Tab) => {
    setTabState(next);
    onView?.(next);
  };
  useEffect(() => {
    if (view) setTabState(view);
  }, [view]);
  // 角标数按「有锚点的规则」算，文档规则没有角标；草稿一改就跟着变。
  const markCount = draft ? draft.rules.filter((rule) => rule.anchor !== '').length : 0;
  useEffect(() => {
    onCount?.(markCount);
  }, [markCount, onCount]);
  const chapters = PRD_CHAPTERS.filter((key) => draft?.[key] !== undefined || !PRD_EXTRAS.some((extra) => extra === key));
  const completed = chapters.filter((key) => draft?.[key]?.trim()).length;

  const epoch = useRef(0);
  const historyRequest = useRef(0);
  const draftRef = useRef<ProjectPrd | null>(null);
  const savedRef = useRef<ProjectPrd | null>(null);
  const pickRef = useRef<string | null>(null);
  const baseRef = useRef<PrdBase | null>(null);
  draftRef.current = draft;
  savedRef.current = saved;
  pickRef.current = pickTarget;
  baseRef.current = base;

  const dirty = prdDirty(draft, saved);
  const { flush, saving } = useAutosave(path, draft, dirty, save);
  const retries = useRef(0);
  useEffect(() => { retries.current = 0; }, [draft, path]);
  useEffect(() => {
    if (!dirty || saving || conflict || !message?.retryDelay) return;
    const timer = window.setTimeout(flush, message.retryDelay);
    return () => window.clearTimeout(timer);
  }, [dirty, saving, conflict, message, flush]);
  const busy = saving || restoring;
  // 上抛未保存状态：宿主据此在关标签/离开项目/刷新时拦截。回调走 ref 保持稳定，
  // 避免父层每次重渲染都触发清理、误发 false。
  const dirtyCallbackRef = useRef(onDirtyChange);
  dirtyCallbackRef.current = onDirtyChange;
  useEffect(() => {
    dirtyCallbackRef.current?.(dirty || saving);
  }, [dirty, saving]);
  useEffect(() => () => dirtyCallbackRef.current?.(false), []);
  // 同步基线：草稿态比当前已存版本（只同步未保存改动）；
  // 刚保存完比该次保存前（含 null，首次从空保存也能整份同步）。
  const syncBaseline = dirty ? saved : previousSaved ? previousSaved.value : saved;
  const handleClose = async () => {
    if (await flush()) onClose();
  };
  const anchors = useMemo(
    () => [...new Set([
      ...(draft?.rules ?? []).map(rule => rule.anchor.trim()),
      ...queue.items.filter(item => item.path === path).map(item => item.anchor ?? ''),
      selected ?? '',
    ].filter(Boolean))],
    [draft, path, queue.items, selected],
  );
  const anchorKey = anchors.join('|');

  const send = useCallback(
    (url: string, init?: RequestInit) =>
      fetch(url, {
        ...init,
        headers: {
          ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
          ...(workspaceContext ? workspaceProjectHeaders(workspaceContext) : {}),
        },
      }),
    [workspaceContext],
  );

  const load = useCallback(async (expected?: string) => {
    const mine = ++epoch.current;
    // 记下开始载入时的草稿引用；等待期间用户再编辑会换引用，就放弃这次覆盖。
    const startDraft = draftRef.current;
    historyRequest.current++;
    setHistoryView(null);
    setPreviousSaved(null);
    try {
      const response = await send(versionsUrl(projectId, path));
      if (!response.ok) throw new Error(String(response.status));
      const list = (await response.json()) as {
        versions?: ProjectFileVersion[];
        prdBase?: PrdBase;
      };
      if (mine !== epoch.current) return;
      setVersions([...(list.versions ?? [])].sort((a, b) => b.version - a.version));
      const nextBase = list.prdBase ?? { versionId: null, digest: '' };
      if (!nextBase.versionId) {
        if (draftRef.current !== startDraft) return;
        setBase(nextBase);
        setSaved(null);
        setDraft(null);
        setConflict(false);
        return;
      }
      const detailResponse = await send(
        `${versionsUrl(projectId, path)}/${encodeURIComponent(nextBase.versionId)}`,
      );
      if (mine !== epoch.current) return;
      if (!detailResponse.ok) {
        // 详情读失败：已有本地稿（如 409 后丢弃载入）不能清空，保留草稿和旧基线，可重试；
        // 首次就无稿才按数据损坏提示。
        if (draftRef.current === null && savedRef.current === null) {
          setMessage({ tone: 'error', text: text.corrupt });
        } else {
          setMessage({ tone: 'error', text: text.loadFailed });
        }
        return;
      }
      const detail = (await detailResponse.json()) as { oneprd?: ProjectPrd };
      if (mine !== epoch.current) return;
      if (draftRef.current !== startDraft) return;
      // 只有成功才和草稿一起换基线，载入期间的新编辑不会被旧基线覆盖。
      setBase(nextBase);
      if (!detail.oneprd) {
        setSaved(null);
        setDraft(null);
        setConflict(false);
        setMessage(null);
        dispatchOneprd('context', { projectId, path, base: nextBase });
        return;
      }
      setSaved(detail.oneprd);
      setDraft(detail.oneprd);
      setConflict(false);
      setMessage(expected && detail.oneprd.runId !== expected ? { tone: 'error', text: copy.failed } : null);
      dispatchOneprd('context', {
        projectId,
        path,
        base: nextBase,
        oneprd: detail.oneprd,
      });
    } catch {
      if (mine === epoch.current) setMessage({ tone: 'error', text: text.loadFailed });
    }
  }, [projectId, path, send, text, copy.failed]);

  useEffect(() => {
    setRects(null);
    setQuick(null);
    setFilter(undefined);
    setRunning(undefined);
    setVersions([]);
    setPickTarget(null);
    void load();
    return () => {
      epoch.current++;
      historyRequest.current++;
    };
  }, [load]);

  // 关掉（或切换文件）后对话侧不该再拿这个文件当生成落点。
  useEffect(
    () => () => {
      dispatchOneprd('context', { projectId, path: '' });
    },
    [projectId],
  );

  useEffect(() => {
    const offProposal = subscribeOneprd(ONEPRD_EVENT.proposal, (detail) => {
      if (detail.projectId !== projectId || detail.path !== path || !detail.oneprd) return;
      if (prdDirty(draftRef.current, savedRef.current)) {
        setMessage({ tone: 'info', text: text.proposal });
        return;
      }
      setDraft(detail.oneprd);
      if (detail.base) setBase(detail.base);
      setMessage({ tone: 'info', text: text.proposal });
    });
    const offStart = subscribeOneprd(ONEPRD_EVENT.start, (detail) => {
      if (detail.projectId === projectId && detail.path === path) setRunning(detail.section);
    });
    const offRefresh = subscribeOneprd(ONEPRD_EVENT.refresh, (detail) => {
      if (detail.projectId !== projectId || detail.path !== path) return;
      if (detail.base?.versionId && detail.base.versionId === baseRef.current?.versionId && !detail.runId && !detail.section) return;
      setRunning(undefined);
      if (prdDirty(draftRef.current, savedRef.current)) {
        // 脏草稿不覆盖，明确提示，等用户保存或丢弃后再刷新。
        setMessage({ tone: 'info', text: text.refreshBlocked });
        return;
      }
      void load(detail.section ? detail.runId : undefined);
    });
    return () => {
      offStart();
      offProposal();
      offRefresh();
    };
  }, [projectId, path, text, load]);

  const activeFrame = useCallback(
    () =>
      (host?.querySelector('iframe[data-od-active="true"]') ??
        host?.querySelector('iframe')) as HTMLIFrameElement | null,
    [host],
  );

  const handlePicked = useCallback(
    (anchor: string) => {
      const target = pickRef.current;
      if (target === null) return;
      // 点选一次就收起点选态，失败也要收，免得工具挂住下不去。
      setPickTarget(null);
      // 老文件还没有需求：第一次点选就从空清单起步。
      const current = draftRef.current ?? (baseRef.current ? emptyPrd(stemOf(path)) : null);
      if (!current) return;
      if (!anchor) {
        setMessage({ tone: 'error', text: text.pickManual });
        return;
      }
      const before = current.rules.find((item) => item.id === target);
      const next = rebindRule(current, target, anchor);
      if (next === current) {
        if (before && before.anchor !== anchor) setMessage({ tone: 'error', text: text.anchorTooLong });
        return;
      }
      setDraft(next);
      setOverlaySelected(target);
    },
    [path, text],
  );

  useEffect(() => {
    const listener = (event: MessageEvent) => {
      const frame = activeFrame();
      if (!frame || event.source !== frame.contentWindow) return;
      const incoming = readOneprdMessage(event.data);
      if (!incoming) return;
      if (incoming.type === 'rects') {
        setRects(incoming.rects);
        return;
      }
      if (incoming.type === 'ready') {
        // 文档重载后新的脚本进程还没收到父侧的 probe/pick，这里补发一次。
        probeOneprd(frame.contentWindow, anchors);
        setOneprdPicking(frame.contentWindow, picking, anchors, selected, editing);
        return;
      }
      if (incoming.type === 'edit') {
        if (editing && picking) setElement(incoming);
        return;
      }
      if (incoming.type === 'cancel') {
        if (editing && picking) onClose();
        setPickTarget(null);
        return;
      }
      if (incoming.type === 'picked' && !editing) handlePicked(incoming.anchor);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [activeFrame, handlePicked, anchors, picking, selected, editing, onClose]);

  useEffect(() => {
    probeOneprd(activeFrame()?.contentWindow, anchors);
    // anchorKey 承载 anchors 的语义；host/reloadKey/active 变化说明文档或可见性变了。
  }, [active, activeFrame, anchorKey, host, reloadKey]);

  useEffect(() => {
    setOneprdPicking(activeFrame()?.contentWindow, picking, anchors, selected, editing);
  }, [activeFrame, picking, anchorKey, selected, editing, reloadKey]);

  // 宿主量到的舞台尺寸给角标避边用；没量到（jsdom/首帧）按 Infinity，避免把角标算丢。
  useEffect(() => {
    if (!host) {
      setStage(null);
      return;
    }
    const measure = () => {
      const width = host.clientWidth;
      const height = host.clientHeight;
      setStage(width > 0 && height > 0 ? { width, height } : null);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(host);
    return () => observer.disconnect();
  }, [host]);

  // 文档重载：旧位置全部作废，等子文档重新上报。
  useEffect(() => {
    setRects(null);
  }, [reloadKey]);

  // 离开画布视图（或收起工具）就退出点选并收起清单，别留 stale 的十字光标和面板。
  useEffect(() => {
    if (tab !== 'rules' || !active) {
      setPickTarget(null);
      setOverlaySelected(null);
      setQuick(null);
      if (!active) void flush();
    }
  }, [tab, active, flush]);

  // 父窗口按 Esc 也退出点选（子文档里按 Esc 会走 bridge 的 cancel 消息）。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && pickRef.current !== null) setPickTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  async function save(value: ProjectPrd | null) {
    const baseline = baseRef.current;
    if (!value || !baseline) return false;
    setConflict(false);
    setMessage(null);
    let status = 0;
    try {
      const response = await send(versionsUrl(projectId, path), {
        method: 'POST',
        body: JSON.stringify({ oneprd: value, prdBase: baseline, source: 'manual' }),
      });
      status = response.status;
      if (status === 409) {
        setConflict(true);
        return false;
      }
      if (!response.ok) throw new Error(String(response.status));
      const created = (await response.json()) as { version: ProjectFileVersion; oneprd?: ProjectPrd };
      const version = created.version;
      // 下一稿只能接在自己写入的版本上，即便 React 还没提交本次状态更新。
      const nextBase = { versionId: version.id, digest: version.contentDigest ?? baseline.digest };
      setPreviousSaved({ value: savedRef.current });
      savedRef.current = value;
      baseRef.current = nextBase;
      setSaved(value);
      setBase(nextBase);
      setVersions(list => [version, ...list.filter(item => item.id !== version.id).map(item => ({ ...item, current: false }))]);
      setMessage({ tone: 'info', text: text.saved + ' v' + version.version });
      dispatchOneprd('context', { projectId, path, base: nextBase, oneprd: created.oneprd ?? value });
      // 项目流程图与后台保留的 HTML 页共用版本，切回标注时要接着新版本写。
      if (view === 'flow' && !host) dispatchOneprd('refresh', { projectId, path, base: nextBase });
      return true;
    } catch {
      const transient = !status || status === 408 || status >= 500;
      const retryDelay = transient ? [1000, 3000, 6000][retries.current++] ?? 0 : 0;
      const reason = status ? 'HTTP ' + status : text.disconnected;
      setMessage({ tone: 'error', text: text.saveFailed + ' (' + reason + ')', retryDelay });
      return false;
    }
  }

  const restore = async (versionId: string) => {
    if (prdDirty(draftRef.current, savedRef.current)) {
      setMessage({ tone: 'error', text: text.restoreBlocked });
      return;
    }
    setBusy(true);
    try {
      const response = await send(
        `${versionsUrl(projectId, path)}/${encodeURIComponent(versionId)}/restore`,
        { method: 'POST', body: '{}' },
      );
      if (!response.ok) {
        setMessage({ tone: 'error', text: text.restoreFailed });
        return;
      }
      setMessage({ tone: 'info', text: text.restored });
      await load();
      await onFileSaved?.();
    } catch {
      setMessage({ tone: 'error', text: text.restoreFailed });
    } finally {
      setBusy(false);
    }
  };

  const openVersion = async (versionId: string) => {
    const request = ++historyRequest.current;
    setHistoryView(null);
    try {
      const response = await send(`${versionsUrl(projectId, path)}/${encodeURIComponent(versionId)}`);
      if (!response.ok) throw new Error(String(response.status));
      const detail = (await response.json()) as {
        version?: ProjectFileVersion;
        oneprd?: ProjectPrd;
      };
      if (request !== historyRequest.current) return;
      const version = detail.version ?? versions.find((item) => item.id === versionId) ?? null;
      if (version) setHistoryView({ version, oneprd: detail.oneprd ?? null });
    } catch {
      if (request !== historyRequest.current) return;
      setMessage({ tone: 'error', text: text.loadFailed });
    }
  };

  const syncToChat = (draft = draftRef.current, refine = false) => {
    if (!draft) return;
    // 只同步本次改动（对比基线）；没有变更就不发，避免整份重推。
    const changed = changedRuleIds(syncBaseline, draft);
    if (!changed.length && !refine) return;
    dispatchOneprd('sync', {
      projectId,
      path,
      ...(base ? { base } : {}),
      oneprd: draft,
      prompt: path + '\n' + (refine ? '完善以下需求的说明和验收条件。\n' : '') + buildSyncPrompt(draft, refine && quick ? [quick.id] : changed, syncBaseline),
    });
    setMessage({ tone: 'info', text: text.sync });
  };

  const updateNote = (note: StudioRule) => {
    setQuick(note);
    const current = draft ?? emptyPrd(stemOf(path));
    const rules = current.rules.filter(item => item.id !== note.id);
    if (!note.detail.trim()) {
      if (rules.length === current.rules.length) return;
      const original = saved?.rules.find(item => item.id === note.id);
      if (original) rules.push(original);
      setDraft(!saved && !rules.length ? null : { ...current, rules: rules.sort((left, right) => left.number - right.number) });
      return;
    }
    const title = note.title || note.detail.trim().split('\n')[0]!.replace(/^[#> -]+|[*_`]/g, '').slice(0, 32);
    const previous = current.rules.find(item => item.id === note.id);
    rules.push(reviseRule(previous ?? note, { ...note, title }));
    setDraft({ ...current, rules: rules.sort((left, right) => left.number - right.number) });
  };

  const applyNote = async (refine = false) => {
    if (refine) syncToChat(draft, true);
    if ((dirty || saving) && !await flush()) return;
    setFilter(undefined);
    setQuick(null);
  };

  const requestChapter = (section: PrdChapter) => {
    if (!draft || !base?.versionId || dirty) return;
    const context = [
      '仅更新 ' + path + ' 的「' + copy.labels[section] + '」章节，保留其余内容和原型。',
      draft.title, draft.background, draft.goal,
      ...draft.rules.map((rule) => '[' + rule.id + '] ' + [rule.title, rule.detail, rule.acceptance].filter(Boolean).join(' · ')),
      ...draft.nodes.map((node) => node.ruleIds.map((id) => '[' + id + ']').join('') + ' → ' + node.label),
      draft[section],
    ];
    if (section === 'review') context.push(draft.testCases, draft.risks, draft.events);
    dispatchOneprd('sync', {
      projectId, path, base, oneprd: draft, section,
      prompt: context.filter(Boolean).join('\n'),
    });
    setMessage({ tone: 'info', text: copy.filled });
  };

  const discardDraft = () => {
    setQuick(null);
    setDraft(saved ?? null);
    setPickTarget(null);
    setOverlaySelected(null);
    setMessage(null);
  };

  // 409 后丢弃本地草稿并载入服务器最新版；成功才清冲突，失败保留原稿与旧基线可重试。
  const discardAndReload = () => {
    setQuick(null);
    setPickTarget(null);
    setOverlaySelected(null);
    void load();
  };

  const patchRule = (ruleId: string, patch: Partial<StudioRule>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      rules: draft.rules.map((rule) => (rule.id === ruleId ? reviseRule(rule, { ...rule, ...patch }) : rule)),
    });
  };

  const dropRule = (ruleId: string) => {
    if (!draft) return;
    const { prd, unlinked } = removeRule(draft, ruleId);
    setDraft(prd);
    if (unlinked > 0) {
      setMessage({ tone: 'info', text: text.unlinked.replace('{count}', String(unlinked)) });
    }
  };

  const resolveSuggestion = (ruleId: string, adopt: boolean) => {
    if (!draft) return;
    const suggestion = draft.suggestions?.find((item) => item.id === ruleId);
    if (!suggestion) return;
    const rest = (draft.suggestions ?? []).filter((item) => item.id !== ruleId);
    const next: ProjectPrd = {
      ...draft,
      ...(adopt
        ? {
            rules: draft.rules.map((rule) =>
              rule.id === ruleId ? reviseRule(rule, { ...suggestion, anchor: rule.anchor }) : rule,
            ),
          }
        : {}),
    };
    if (rest.length > 0) next.suggestions = rest;
    else delete next.suggestions;
    setDraft(next);
  };

  const addDocumentRule = () => {
    if (!draft) return;
    const number = draft.rules.reduce((max, rule) => Math.max(max, rule.number), 0) + 1;
    setDraft({
      ...draft,
      rules: [
        ...draft.rules,
        { id: `rule-${number}-${draft.rules.length + 1}`, number, title: '', detail: '', acceptance: '', status: 'draft', anchor: '' },
      ],
    });
  };

  const locate = (anchor: string) => {
    focusOneprd(activeFrame()?.contentWindow, anchor);
  };

  const panelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!focusRule) return;
    const row = panelRef.current?.querySelector(`[data-rule-id="${focusRule}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
    (row?.querySelector('input') as HTMLInputElement | null)?.focus();
    setFocusRule(null);
  }, [focusRule]);

  const visibleRules = (draft?.rules ?? []).filter(rule => !filter || (rule.category ?? 'business') === filter);
  const badges = badgeLayout(visibleRules, rects, stage ?? undefined);
  const changedIds = draft ? changedRuleIds(syncBaseline, draft) : [];
  const canSync = changedIds.length > 0;
  // 有锚点却落不了角标（缺失/重复/手绑未命中）才是要提示重绑的对象。
  const missing = rects === null
    ? []
    : (draft?.rules ?? []).filter((rule) => {
        const visibility = ruleVisibility(rule, rects);
        return visibility === 'missing' || visibility === 'duplicate' || visibility === 'manual';
      });
  const deferred = rects === null
    ? []
    : (draft?.rules ?? []).filter((rule) => ruleVisibility(rule, rects) === 'deferred');

  const visibilityText = (rule: StudioRule): string => {
    const visibility = ruleVisibility(rule, rects);
    if (visibility === 'hidden') return text.hidden;
    if (visibility === 'duplicate') return text.duplicate;
    if (visibility === 'missing') return text.missing;
    if (visibility === 'deferred') return text.deferred;
    if (visibility === 'manual') return text.manual;
    if (visibility === 'document') return text.document;
    return '';
  };

  const openDocPreview = async () => {
    if ((dirty || saving) && !await flush()) return;
    const base = oneprdPreviewUrl({
      origin: window.location.origin,
      projectId,
      projectName,
      path,
    });
    const target = workspaceContext ? workspaceResourceUrl(base, workspaceContext) : base;
    window.open(target, '_blank', 'noopener,noreferrer');
  };

  const copyDocMarkdown = async () => {
    if (!draft) return;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
      await navigator.clipboard.writeText(prdMarkdown(draft));
      setMessage({ tone: 'info', text: text.docCopied });
    } catch {
      setMessage({ tone: 'error', text: text.docCopyFailed });
    }
  };

  const exportDocWord = () => {
    if (!draft) return;
    try {
      if (typeof URL.createObjectURL !== 'function') return;
      const blob = new Blob([prdWordHtml(draft)], { type: 'application/msword' });
      const href = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = href;
      anchor.download = prdWordFilename(draft.title);
      anchor.click();
      URL.revokeObjectURL(href);
    } catch {
      setMessage({ tone: 'error', text: text.docWordFailed });
    }
  };

  const scrollToDoc = (key: PrdChapter | 'rules') => {
    const section = panelRef.current?.querySelector<HTMLElement>('#oneprd-doc-' + key.toLowerCase());
    if (key !== 'rules') setWriting(key);
    section?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
    section?.querySelector('textarea')?.focus({ preventScroll: true });
  };

  const ruleList = draft ? (
    <>
      {draft.suggestions && draft.suggestions.length > 0 ? (
        <ul className="oneprd-suggestions">
          <li className="oneprd-suggestions__title">{text.suggestionsTitle}</li>
          {draft.suggestions.map((suggestion) => (
            <li className="oneprd-suggestion" key={suggestion.id}>
              <span className="oneprd-node__rule">{`#${suggestion.number} ${suggestion.title}`}</span>
              <button type="button" className="oneprd-link" onClick={() => resolveSuggestion(suggestion.id, true)}>
                {text.adopt}
              </button>
              <button type="button" className="oneprd-link" onClick={() => resolveSuggestion(suggestion.id, false)}>
                {text.ignore}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <ul className="oneprd-rules">
        {draft.rules.map((rule) => {
          const visibility = ruleVisibility(rule, rects);
          return (
            <li className="oneprd-rule" key={rule.id} data-rule-id={rule.id} data-status={rule.status}>
              <div className="oneprd-rule__head">
                <span className="oneprd-rule__no">{rule.number}</span>
                <input
                  className="oneprd-input oneprd-rule__title"
                  aria-label={`${text.title} ${rule.number}`}
                  placeholder={text.title}
                  value={rule.title}
                  onChange={(event) => patchRule(rule.id, { title: event.target.value })}
                />
                <select
                  className={`oneprd-input oneprd-input--select oneprd-chip oneprd-chip--${rule.status} oneprd-rule__status`}
                  aria-label={`${text.status} ${rule.number}`}
                  value={rule.status}
                  onChange={(event) => patchRule(rule.id, { status: event.target.value as StudioRule['status'] })}
                >
                  <option value="draft">{text.statusDraft}</option>
                  <option value="confirmed">{text.statusConfirmed}</option>
                  <option value="question">{text.statusQuestion}</option>
                </select>
              </div>
              <textarea
                className="oneprd-input oneprd-input--area oneprd-rule__detail"
                aria-label={`${text.tabDoc} ${rule.number}`}
                placeholder={text.tabDoc}
                rows={2}
                value={rule.detail}
                onChange={(event) => patchRule(rule.id, { detail: event.target.value })}
              />
              <label className="oneprd-rule__accept">
                <span>{text.acceptance}</span>
                <input
                  className="oneprd-input oneprd-rule__accept-input"
                  aria-label={`${text.acceptance} ${rule.number}`}
                  placeholder={text.acceptance}
                  value={rule.acceptance}
                  onChange={(event) => patchRule(rule.id, { acceptance: event.target.value })}
                />
              </label>
              <div className="oneprd-rule__foot">
                <code className="oneprd-rule__anchor">{rule.anchor || '—'}</code>
                {visibility === 'ok' ? null : (
                  <span className={`oneprd-rule__visibility oneprd-rule__visibility--${visibility}`}>
                    {visibilityText(rule)}
                  </span>
                )}
                <span className="oneprd-rule__actions">
                  <button type="button" className="oneprd-link" disabled={!rule.anchor} onClick={() => locate(rule.anchor)}>
                    {text.locate}
                  </button>
                  <button
                    type="button"
                    className="oneprd-link"
                    onClick={() => {
                      setTab('flow');
                      setFocusRule(rule.id);
                    }}
                  >
                    {text.tabFlow}
                  </button>
                  <button
                    type="button"
                    className="oneprd-link"
                    onClick={() => {
                      setTab('rules');
                      setPickTarget(rule.id);
                    }}
                  >
                    {text.rebind}
                  </button>
                  <button type="button" className="oneprd-link oneprd-link--danger" onClick={() => dropRule(rule.id)}>
                    {text.remove}
                  </button>
                </span>
              </div>
            </li>
          );
        })}
      </ul>
      <button type="button" className="oneprd-add-rule" onClick={addDocumentRule}>
        + {text.ruleAdd}
      </button>
    </>
  ) : null;

  const docNav: [PrdChapter | 'rules', string][] = [
    ['background', text.background], ['goal', text.goal], ['rules', text.docRules],
    ['ideal', text.docIdeal], ['testCases', text.docTestCases], ['risks', text.docRisks],
  ];
  for (const key of PRD_EXTRAS) {
    if (draft?.[key] !== undefined) docNav.push([key, copy.labels[key]]);
  }
  const blank = !draft?.rules.length && !chapters.some(key => draft?.[key]?.trim());

  const docPanel = draft ? (
    <div className="oneprd-doc">
      <header className="oneprd-doc__hero">
        <input
          className="oneprd-doc__title"
          aria-label={text.title}
          placeholder={text.title}
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
        />
      </header>
      <div className="oneprd-doc__toolbar">
        <nav className="oneprd-doc__nav" aria-label={text.docOutline}>
          {docNav.map(([id, label]) => (
            <button
              key={id}
              type="button"
              className="oneprd-doc__nav-btn"
              title={id !== 'rules' && !draft[id]?.trim() ? (zh ? '添加章节 · ' : 'Add chapter · ') + label : label}
              onClick={() => scrollToDoc(id)}
            >
              {id !== 'rules' && !draft[id]?.trim() && <span aria-hidden="true">＋</span>}{label}
            </button>
          ))}
        </nav>
        <div className="oneprd-doc__actions">
          <button
            type="button"
            className="oneprd-button"
            data-testid="oneprd-doc-preview"
            onClick={openDocPreview}
          >
            {text.docPreview}
          </button>
          <button
            type="button"
            className="oneprd-button"
            data-testid="oneprd-doc-copy-md"
            onClick={() => void copyDocMarkdown()}
          >
            {text.docCopyMd}
          </button>
          <button
            type="button"
            className="oneprd-button"
            data-testid="oneprd-doc-export-word"
            onClick={exportDocWord}
          >
            {text.docExportWord}
          </button>
          <button
            type="button"
            className="oneprd-button"
            data-testid="oneprd-doc-share"
            onClick={() => {
              // 先保存未落库的修改，再把当前页面最新保存版本上传到 AxureShare。
              void (async () => {
                if ((dirty || saving) && !await flush()) {
                  setMessage({ tone: 'error', text: text.shareSaveFailed });
                  return;
                }
                setShareOpen(true);
              })();
            }}
          >
            {text.docShare}
          </button>
        </div>
      </div>
      <div className="oneprd-outline">
        <details>
          <summary>{copy.chapters} · {completed}/{chapters.length}　{copy.actions}</summary>
          {dirty && <p>{copy.save}</p>}
          <div className="oneprd-grid">
          {PRD_CHAPTERS.map((key) => (
            <div className="oneprd-output" key={key}>
              <span>{copy.labels[key]}</span>
              {running === key ? <LoaderCircle size={14} className="oneprd-spin" aria-label={text.saving} /> : (
                <small>{draft[key]?.trim() ? copy.ready : chapters.includes(key) ? copy.missing : '—'}</small>
              )}
              <button type="button" className="oneprd-button" disabled={dirty || busy || !!running || !base?.versionId}
                aria-label={(draft[key]?.trim() ? copy.retry : copy.add) + ' · ' + copy.labels[key]}
                onClick={() => requestChapter(key)}>{draft[key]?.trim() ? copy.retry : copy.add}</button>
            </div>
          ))}
          </div>
        </details>
        <details>
          <summary>{copy.map} · {draft.rules.length}</summary>
          <div className="oneprd-grid">
          {draft.rules.map((rule) => (
            <div className="oneprd-branch" key={rule.id}>
              <button type="button" className="oneprd-doc__nav-btn" onClick={() => setFocusRule(rule.id)}>
                {rule.number}. {rule.title} [{rule.id}]
              </button>
              {ruleLinks(draft, rule.id).map((link) => <small key={link}>{link}</small>)}
            </div>
          ))}
          </div>
        </details>
        {canSync && <details open>
          <summary>{copy.impact} · {changedIds.length}</summary>
          {changedIds.map((id) => (
            <div className="oneprd-branch" key={id}>
              {draft.rules.find((item) => item.id === id)?.title ?? '− ' + syncBaseline?.rules.find((item) => item.id === id)?.title} [{id}]
              {ruleLinks(draft, id, syncBaseline).map((link) => <small key={link}>{link}</small>)}
            </div>
          ))}
        </details>}
      </div>
      {docNav.map(([key, label]) => {
        if (key === 'rules') return <section key={key} id="oneprd-doc-rules" className="oneprd-doc__chapter">
          <div className="oneprd-doc__heading">
            <h2>{label}</h2>
            <span className="oneprd-chip">{draft.rules.length}</span>
          </div>
          {ruleList}
        </section>;
        const start = blank && !writing && key === 'background';
        if (!draft[key]?.trim() && writing !== key && !start) return null;
        return <section key={key} id={'oneprd-doc-' + key.toLowerCase()} className="oneprd-doc__chapter">
          <h2>{label}</h2>
          <DocChapterField label={label} value={draft[key] ?? ''}
            placeholder={zh ? '从这里开始写…' : 'Start writing…'} autoFocus={writing === key}
            active={writing === key}
            onFocus={() => setWriting(key)} onBlur={() => setWriting(undefined)}
            onChange={next => setDraft({ ...draft, [key]: next })} />
        </section>;
      })}
    </div>
  ) : null;

  const versionSource = (source: ProjectFileVersion['source']) =>
    source === 'ai'
      ? text.versionAi
      : source === 'restore'
        ? text.versionRestore
        : source === 'sync'
          ? text.versionSync
          : text.versionManual;
  const versionName = (version: ProjectFileVersion) => version.label || `v${version.version}`;
  const historyPanel = (
    <div className="oneprd-history">
      <section className="oneprd-history__section">
        <header className="oneprd-section__head">
          <h3 className="oneprd-section__title">{text.versionsTitle}</h3>
          <span className="oneprd-chip">{versions.length}</span>
        </header>
        {!draft && !historyView ? <p className="oneprd-hint">{text.empty}</p> : null}
        {versions.length === 0 ? <p className="oneprd-hint">{text.versionsEmpty}</p> : null}
        <ul className="oneprd-versions">
          {versions.map((version) => {
            const active = historyView?.version.id === version.id;
            return (
              <li key={version.id} className={active ? 'is-selected' : undefined}>
                <button
                  type="button"
                  className="oneprd-version__row"
                  aria-label={versionName(version)}
                  aria-pressed={active}
                  onClick={() => void openVersion(version.id)}
                >
                  <span className="oneprd-version__num">{version.version}</span>
                  <span className="oneprd-version__info">
                    <span className="oneprd-version__name">{versionName(version)}</span>
                    <span className="oneprd-version__meta">
                      {versionSource(version.source)} · {new Date(version.createdAt).toLocaleString()}
                    </span>
                  </span>
                  {version.current ? <span className="oneprd-chip oneprd-chip--current">{text.current}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
      {historyView ? (
        <section className="oneprd-version">
          <header className="oneprd-version__head">
            <div className="oneprd-version__heading">
              <h3 className="oneprd-version__title">{versionName(historyView.version)}</h3>
              <span className="oneprd-chip">{text.readOnly}</span>
            </div>
            <button
              type="button"
              className="oneprd-button"
              disabled={busy}
              onClick={() => void restore(historyView.version.id)}
            >
              {text.restore}
            </button>
          </header>
          {historyView.oneprd ? (
            <div className="oneprd-version__body">
              {historyView.oneprd.title ? <h4 className="oneprd-version__doc">{historyView.oneprd.title}</h4> : null}
              {historyView.oneprd.background ? (
                <p><span>{text.background}</span>{historyView.oneprd.background}</p>
              ) : null}
              {historyView.oneprd.goal ? <p><span>{text.goal}</span>{historyView.oneprd.goal}</p> : null}
              {historyView.oneprd.ideal ? <p><span>{text.docIdeal}</span>{historyView.oneprd.ideal}</p> : null}
              {historyView.oneprd.testCases ? <p><span>{text.docTestCases}</span>{historyView.oneprd.testCases}</p> : null}
              {historyView.oneprd.risks ? <p><span>{text.docRisks}</span>{historyView.oneprd.risks}</p> : null}
              {PRD_EXTRAS.map((key) => historyView.oneprd?.[key] && (
                <p key={key}><span>{copy.labels[key]}</span>{historyView.oneprd[key]}</p>
              ))}
              {historyView.oneprd.rules.length > 0 ? (
                <ol className="oneprd-version__rules">
                  {historyView.oneprd.rules.map((rule) => (
                    <li key={rule.id}>
                      <span className="oneprd-version__no">{rule.number}</span>
                      <span>{rule.title || rule.detail || `#${rule.number}`}</span>
                    </li>
                  ))}
                </ol>
              ) : null}
            </div>
          ) : (
            <p className="oneprd-hint">{text.empty}</p>
          )}
          <VersionChanges
            key={historyView.version.id}
            selected={historyView.version}
            previous={historyView.oneprd}
            current={versions.find(item => item.id === base?.versionId) ?? null}
            saved={saved}
            path={path}
            send={init => send(`${versionsUrl(projectId, path)}/${encodeURIComponent(historyView.version.id)}/copy`, init)}
            onCopied={() => { void onFileSaved?.(); }}
          />
        </section>
      ) : null}
      <section className="oneprd-delivery">
        <PrdDelivery
          projectId={projectId}
          path={path}
          versionId={historyView ? historyView.version.id : base?.versionId ?? null}
        />
      </section>
    </div>
  );

  const body =
    tab === 'history' ? historyPanel : tab === 'flow' && base ? (
      <DrawioEditor key={path} toolsHost={flowTools} initialNode={flowNode} draft={draft ?? blankFlow} focusRule={focusRule} onChange={setDraft} onRule={(id) => {
        setTab('doc');
        setFocusRule(id);
      }} />
    ) : draft === null ? (
      <div className="oneprd-empty">
        <p>{text.empty}</p>
        <p className="oneprd-hint">{text.emptyHint}</p>
      </div>
    ) : tab === 'doc' ? (
      docPanel
    ) : (
      ruleList
    );

  const marks = queue.items.flatMap(item => {
    if (item.path !== path) return [];
    const live = rects?.find(rect => !!item.anchor && rect.anchor === item.anchor);
    const rect = live && live.visible && live.count === 1 ? live : item.rect;
    return rect && rect.visible !== false && rect.width > 0 && rect.height > 0
      && (rect.count === undefined || rect.count === 1)
      ? [{ item, rect }]
      : [];
  });
  const clearEdit = (id: string) => queue.update(current => {
    const items = current.items.filter(item => item.id !== id);
    return items.length === current.items.length ? current : { ...current, items };
  });
  const marksPortal = host && marks.length > 0
    ? createPortal(<AiEditMarks marks={marks} bounds={stage} onClear={clearEdit} />, host)
    : null;
  const sendEdit = onElementEdit;
  const pending = sendEdit && host && queue.items.length > 0 &&
    createPortal(<EditQueue key={queue.scope} queue={queue} send={sendEdit} />, host);
  async function submitEdit(prompt: string, draft: boolean, note?: string) {
    if (!sendEdit) return false;
    const target = element;
    const rect = rects?.find(item => !!target?.anchor && item.anchor === target.anchor && item.visible && item.count === 1)
      ?? target?.rect;
    const accepted = await sendEdit(prompt, draft);
    if (accepted) {
      queue.update(current => ({
        ...current,
        items: [...current.items, createEditItem({
          path, note: note ?? prompt, prompt, anchor: target?.anchor, rect, status: 'sent',
        })],
      }));
    }
    return accepted;
  }
  if (sendEdit && (editing || element)) {
    const hint = <button type="button" className="oneprd-button oneprd-button--pick od-tooltip" onClick={onClose}
      data-tooltip={zh ? '退出 AI 编辑' : 'Exit AI edit'} data-tooltip-placement="bottom">
      <X size={14} />{element ? (zh ? '退出 AI 编辑' : 'Exit AI edit') : (zh ? '点击要修改的元素' : 'Pick an element')}
    </button>;
    return <>
      {editing && (actionsHost ? createPortal(hint, actionsHost) : hint)}
      {marksPortal}
      {pending}
      {element && host && createPortal(<AiNote target={element} path={path} stage={stage}
        prd={draft}
        rect={rects?.find(item => item.anchor === element.anchor && item.visible && item.count === 1) ?? element.rect}
        onSubmit={submitEdit}
        onStage={item => {
          queue.update(current => ({
            ...current,
            items: [...current.items, createEditItem({ ...item, status: 'draft' })],
          }));
          setElement(null);
        }}
        onClose={() => { setElement(null); if (editing) onClose(); }}
        onDismiss={() => setElement(null)} />, host)}
    </>;
  }
  if (!active) return null;

  const notice = message && <>
    {message.text}
    {dirty && message.retryDelay !== undefined && (message.retryDelay > 0
      ? ' · ' + text.retrying
      : <button type="button" className="oneprd-link" onClick={() => void flush()}>{text.retrySave}</button>)}
  </>;
  const messages = (
    <>
      {conflict ? (
        <p className="oneprd-message oneprd-message--error" role="alert">
          {text.conflict}
          <button type="button" className="oneprd-link" onClick={discardAndReload}>
            {text.discardReload}
          </button>
        </p>
      ) : null}
      {message && !(quick && host && tab === 'rules' && message.tone === 'error') && !(dirty && message.text.startsWith(text.saved)) && !(flowHeaderMode && message.text.startsWith(text.saved)) ? (
        <p className={`oneprd-message oneprd-message--${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>
          {notice}
        </p>
      ) : null}
    </>
  );

  const actionBar = (
    <>
      {tab === 'rules' && pickTarget !== null && (
        <button
          type="button"
          className="oneprd-button oneprd-button--pick od-tooltip"
          aria-pressed={true}
          data-tooltip={text.cancelPick}
          data-tooltip-placement="bottom"
          onClick={() => setPickTarget(null)}
        >
          <MousePointerBan size={14} aria-hidden="true" />
          {text.cancelPick}
        </button>
      )}
      {!host && tab !== 'flow' && view === 'flow' && (
        <button type="button" className="oneprd-button" onClick={() => setTab('flow')}>{text.tabFlow}</button>
      )}
      {tab === 'rules' && !!draft?.rules.length && <select className="oneprd-button od-tooltip" aria-label={zh ? '筛选标注' : 'Filter notes'} value={filter ?? ''}
          data-tooltip={zh ? '按分类筛选标注' : 'Filter notes by category'} data-tooltip-placement="bottom"
          onChange={(event) => { setFilter((event.target.value || undefined) as StudioRule['category']); setOverlaySelected(null); }}>
          <option value="">{zh ? '全部分类' : 'All categories'}</option>
          {categories.map((category, index) => <option key={category} value={category}>{categoryNames(zh)[index]}</option>)}
      </select>}
      {tab === 'rules' && (dirty || saving) && !conflict && message?.tone !== 'error' && <span role="status">{text.saving}</span>}
      {tab !== 'rules' && dirty ? <span className="oneprd-chip oneprd-chip--dirty">{text.dirty}</span> : null}
      {tab !== 'rules' && dirty ? (
        <button
          type="button"
          className="oneprd-button oneprd-button--icon od-tooltip"
          aria-label={text.discard}
          data-tooltip={text.discard}
          data-tooltip-placement="bottom"
          disabled={busy} onClick={discardDraft}
        >
          <Undo2 size={14} aria-hidden="true" />
        </button>
      ) : null}
      {messages}
      {tab !== 'rules' && !flowHeaderMode && <>
        <button
          type="button"
          className="oneprd-button"
          disabled={!canSync}
          onClick={() => syncToChat()}
        >
          <MessageSquarePlus size={14} aria-hidden="true" />
          {text.sync}
        </button>
        <button
          type="button"
          className="oneprd-button oneprd-button--primary"
          disabled={!dirty || busy || !!quick}
          onClick={() => void flush()}
        >
          {busy ? <LoaderCircle className="oneprd-spin" size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          {busy ? text.saving : text.save}
        </button>
        <button
          type="button"
          className="oneprd-icon od-tooltip"
          aria-label={text.close}
          data-tooltip={text.close}
          data-tooltip-placement="bottom"
          onClick={handleClose}
        >
          <X size={14} aria-hidden="true" />
        </button>
      </>}
    </>
  );
  const inlineBar = !actionsHost && <div className="oneprd-actions oneprd-actions--inline" data-testid="oneprd-actions">{actionBar}</div>;

  return (
    <>
      {marksPortal}
      {host
        ? createPortal(
            <AnnotationOverlay
              badges={badges}
              rules={visibleRules}
              missing={missing}
              deferred={deferred}
              selected={overlaySelected}
              onSelect={quick ? () => {} : setOverlaySelected}
              onRebind={(rule) => {
                setOverlaySelected(null);
                setTab('rules');
                setPickTarget(rule.id);
              }}
            />,
            host,
          )
        : null}
      {actionsHost ? createPortal(actionBar, actionsHost) : null}
      {tab === 'rules' ? (
        <>
          {inlineBar}
          {pending}
          {quick && host && createPortal(<QuickNote rule={quick} rect={rects?.find(item => item.anchor === quick.anchor)}
            stage={stage} busy={busy} onClose={() => void applyNote()} onChange={updateNote}
            onSync={() => applyNote(true)} error={conflict ? text.conflict : message?.tone === 'error' ? notice : undefined} />, host)}
          {overlaySelected !== null && !quick ? (
            <RuleDock
              rules={visibleRules}
              prd={draft}
              rects={rects}
              onEdit={(rule) => { setOverlaySelected(null); locate(rule.anchor); setQuick(rule); }}
              onState={(anchor, state) => activeFrame()?.contentWindow?.postMessage({ type: 'oneprd:state', anchor, state }, '*')}
              selected={overlaySelected}
              onSelect={setOverlaySelected}
              onLocate={(rule) => locate(rule.anchor)}
              onDoc={(rule) => {
                setOverlaySelected(null);
                setTab('doc');
                setFocusRule(rule.id);
              }}
              onFlow={(rule) => {
                setOverlaySelected(null);
                setTab('flow');
                setFocusRule(rule.id);
              }}
              onRebind={(rule) => {
                setOverlaySelected(null);
                setPickTarget(rule.id);
              }}
            />
          ) : null}
        </>
      ) : (
        <aside
          ref={panelRef}
          className="oneprd-panel"
          aria-label={text.panelTitle}
          data-testid="oneprd-panel"
        >
          {inlineBar}
          <div className="oneprd-panel__body">{body}</div>
        </aside>
      )}
      {shareOpen ? (
        <OneprdShareDialog
          projectId={projectId}
          path={path}
          onClose={() => setShareOpen(false)}
        />
      ) : null}
    </>
  );
}
