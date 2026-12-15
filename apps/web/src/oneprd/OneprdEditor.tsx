// onePRD 的文件级编辑器：清单、PRD 文档、流程、历史都挂在同一个草稿上。
//
// 状态归属：草稿只属于当前文件编辑器；版本基线（PrdBase）决定保存落点，
// 409 时草稿留在手里。对话侧通过 composer.tsx 的四个事件协作，本文件只
// 发 context/sync，只收 proposal/refresh。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, LoaderCircle, MessageSquarePlus, MousePointer2, MousePointerBan, Undo2, X } from 'lucide-react';
import type { ProjectFileVersion, WorkspaceCollabContext } from '@open-design/contracts';
import { prdMarkdown, type PrdBase, type ProjectPrd, type StudioRule } from '@open-design/contracts/studio';
import { prdWordFilename, prdWordHtml } from './prd-export';
import { workspaceProjectHeaders } from '../collab/workspace-identity';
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
  addRuleAt,
  badgeLayout,
  emptyPrd,
  prdDirty,
  rebindRule,
  removeRule,
  ruleVisibility,
} from './editor-model';
import { oneprdEditorText } from './editor-i18n';
import { anchorFits, buildSyncPrompt, changedRuleIds } from './flow-model';
import { FlowGraph } from './FlowGraph';
import { AnnotationOverlay, RuleDock } from './AnnotationOverlay';
import type { OneprdTab } from './OneprdTabs';
import { PrdDelivery } from './PrdDelivery';
import { VersionChanges } from './VersionChanges';
import './editor.css';

export interface OneprdEditorProps {
  projectId: string;
  path: string;
  /** 预览栈节点：角标挂进这里，iframe 也从这里取当前活动的那个。 */
  host: HTMLElement | null;
  /** 顶栏操作区节点：点选/同步/保存统一挂进宿主顶栏，不另占画布一行。 */
  actionsHost?: HTMLElement | null;
  /** srcDoc 世代标识：换了文档就把旧位置作废。 */
  reloadKey: number;
  /** 面板可见性由宿主工具条控制；关掉只隐藏，草稿留在原处。 */
  active?: boolean;
  /** 顶栏文字入口选中的视图；外部点标签时用它切换。 */
  view?: Tab;
  onView?: (tab: Tab) => void;
  /** 顶栏「需求标注」上的角标数，跟随草稿。 */
  onCount?: (count: number) => void;
  /** 文档/流程是否已有内容，宿主据此在标签上显示完成徽标。 */
  onStatus?: (status: { doc: boolean; flow: boolean }) => void;
  /** 宿主已解析好的工作区身份：自己再挂一个 useWorkspaceContext 会多一条轮询。 */
  workspaceContext?: WorkspaceCollabContext | null;
  onClose: () => void;
  onFileSaved?: () => Promise<void> | void;
  /** 草稿有未保存修改时上抛，宿主据此在关标签/离开项目/刷新时拦截。 */
  onDirtyChange?: (dirty: boolean) => void;
}

type Tab = OneprdTab;
type DraftMessage = { tone: 'info' | 'error'; text: string };

function versionsUrl(projectId: string, filePath: string): string {
  const safe = filePath.split('/').map(encodeURIComponent).join('/');
  return `/api/projects/${encodeURIComponent(projectId)}/files/${safe}/versions`;
}

function stemOf(filePath: string): string {
  return (filePath.split('/').pop() ?? filePath).replace(/\.html?$/i, '');
}

function nextNodeId(nodes: ProjectPrd['nodes']): string {
  const ids = new Set(nodes.map((node) => node.id));
  let index = nodes.length + 1;
  while (ids.has(`n${index}`)) index += 1;
  return `n${index}`;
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
  path,
  host,
  actionsHost = null,
  reloadKey,
  active = true,
  view,
  onView,
  onCount,
  onStatus,
  workspaceContext = null,
  onClose,
  onFileSaved,
  onDirtyChange,
}: OneprdEditorProps) {
  const text = oneprdEditorText(useI18n().locale);
  const [base, setBase] = useState<PrdBase | null>(null);
  const [saved, setSaved] = useState<ProjectPrd | null>(null);
  const [draft, setDraft] = useState<ProjectPrd | null>(null);
  const [versions, setVersions] = useState<ProjectFileVersion[]>([]);
  const [historyView, setHistoryView] = useState<{ version: ProjectFileVersion; oneprd: ProjectPrd | null } | null>(null);
  const [rects, setRects] = useState<OneprdRect[] | null>(null);
  const [tab, setTabState] = useState<Tab>('rules');
  const [pickTarget, setPickTarget] = useState<string | null>(null);
  const [message, setMessage] = useState<DraftMessage | null>(null);
  const [conflict, setConflict] = useState(false);
  const [busy, setBusy] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const [focusRule, setFocusRule] = useState<string | null>(null);
  const [edgeDraft, setEdgeDraft] = useState({ from: '', to: '', label: '' });
  const [activeNode, setActiveNode] = useState<string | null>(null);
  const [overlaySelected, setOverlaySelected] = useState<string | null>(null);
  const [stage, setStage] = useState<{ width: number; height: number } | null>(null);
  const flowAutoSelectedRef = useRef(false);
  // 上一次保存前的版本（含 null）：保存后「本次已存变化」靠它比出来。
  const [previousSaved, setPreviousSaved] = useState<{ value: ProjectPrd | null } | null>(null);
  const setTab = (next: Tab) => {
    setTabState(next);
    onView?.(next);
  };
  useEffect(() => {
    if (view) setTabState(view);
  }, [view]);
  // 进入流程图时默认选中第一个节点，右侧节点卡直接可编辑，不用先猜要点哪里。
  useEffect(() => {
    if (tab !== 'flow') {
      flowAutoSelectedRef.current = false;
      return;
    }
    if (flowAutoSelectedRef.current || !draft?.nodes.length) return;
    flowAutoSelectedRef.current = true;
    setActiveNode((current) => current ?? draft.nodes[0]?.id ?? null);
  }, [tab, draft?.nodes]);
  // 角标数按「有锚点的规则」算，文档规则没有角标；草稿一改就跟着变。
  const markCount = draft ? draft.rules.filter((rule) => rule.anchor !== '').length : 0;
  useEffect(() => {
    onCount?.(markCount);
  }, [markCount, onCount]);
  const docReady = draft
    ? draft.rules.length > 0 ||
      [draft.title, draft.background, draft.goal, draft.ideal, draft.testCases, draft.risks].some(
        (value) => (value ?? '').trim() !== '',
      )
    : false;
  const flowReady = draft ? draft.nodes.length > 0 || draft.edges.length > 0 : false;
  useEffect(() => {
    onStatus?.({ doc: docReady, flow: flowReady });
  }, [docReady, flowReady, onStatus]);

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
  // 上抛未保存状态：宿主据此在关标签/离开项目/刷新时拦截。回调走 ref 保持稳定，
  // 避免父层每次重渲染都触发清理、误发 false。
  const dirtyCallbackRef = useRef(onDirtyChange);
  dirtyCallbackRef.current = onDirtyChange;
  useEffect(() => {
    dirtyCallbackRef.current?.(dirty);
  }, [dirty]);
  useEffect(() => () => dirtyCallbackRef.current?.(false), []);
  // 同步基线：草稿态比当前已存版本（只同步未保存改动）；
  // 刚保存完比该次保存前（含 null，首次从空保存也能整份同步）。
  const syncBaseline = dirty ? saved : previousSaved ? previousSaved.value : saved;
  // 草稿保护：有未保存修改时关闭要点两次，避免误丢草稿。
  useEffect(() => setConfirmClose(false), [draft]);
  const handleClose = () => {
    if (dirty && !confirmClose) {
      setConfirmClose(true);
      setMessage({ tone: 'info', text: text.confirmDiscard });
      return;
    }
    // 二次确认即明确丢弃草稿：组件常挂，不丢的话重新打开还是旧草稿。
    if (dirty) {
      setDraft(saved ?? null);
      setMessage(null);
      setPickTarget(null);
      setOverlaySelected(null);
    }
    onClose();
  };
  const anchors = useMemo(
    () => (draft?.rules ?? []).map((rule) => rule.anchor.trim()).filter((anchor) => anchor !== ''),
    [draft],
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

  const load = useCallback(async () => {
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
      setMessage(null);
      dispatchOneprd('context', {
        projectId,
        path,
        base: nextBase,
        oneprd: detail.oneprd,
      });
    } catch {
      if (mine === epoch.current) setMessage({ tone: 'error', text: text.loadFailed });
    }
  }, [projectId, path, send, text]);

  useEffect(() => {
    setRects(null);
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
    const offRefresh = subscribeOneprd(ONEPRD_EVENT.refresh, (detail) => {
      if (detail.projectId !== projectId || detail.path !== path) return;
      if (prdDirty(draftRef.current, savedRef.current)) {
        // 脏草稿不覆盖，明确提示，等用户保存或丢弃后再刷新。
        setMessage({ tone: 'info', text: text.refreshBlocked });
        return;
      }
      void load();
    });
    return () => {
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
      if (target === '') {
        const { prd, rule } = addRuleAt(current, anchor);
        if (!rule) {
          // 已被占用和锚点非法要分开提示，别把「已绑定」误报成「缺少 data-aiprd」。
          const taken = current.rules.some((item) => item.anchor === anchor);
          setMessage({
            tone: 'error',
            text: taken ? text.pickTaken : !anchorFits(anchor) ? text.anchorTooLong : text.pickManual,
          });
          return;
        }
        setDraft(prd);
        setMessage({ tone: 'info', text: `#${rule.number}` });
        // 新建成功后留在画布并打开需求清单，不抢走页面上下文。
        setOverlaySelected(rule.id);
        return;
      } else {
        const before = current.rules.find((item) => item.id === target);
        const next = rebindRule(current, target, anchor);
        if (next === current) {
          // rebindRule 失败原样退回：同一元素重复点选按已关联处理，
          // 其余情况分别提示「已占 / 过长」，绝不误改草稿。
          if (before && before.anchor !== anchor) {
            setMessage({
              tone: 'error',
              text: !anchorFits(anchor) ? text.anchorTooLong : text.rebindTaken,
            });
          }
          return;
        }
        setDraft(next);
        setOverlaySelected(target);
        return;
      }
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
        const list = (draftRef.current?.rules ?? [])
          .map((rule) => rule.anchor.trim())
          .filter((anchor) => anchor !== '');
        probeOneprd(frame.contentWindow, list);
        setOneprdPicking(frame.contentWindow, pickRef.current !== null, list);
        return;
      }
      if (incoming.type === 'cancel') {
        setPickTarget(null);
        return;
      }
      handlePicked(incoming.anchor);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, [activeFrame, handlePicked]);

  useEffect(() => {
    probeOneprd(activeFrame()?.contentWindow, anchors);
    // anchorKey 承载 anchors 的语义；host/reloadKey/active 变化说明文档或可见性变了。
  }, [active, activeFrame, anchorKey, host, reloadKey]);

  useEffect(() => {
    setOneprdPicking(activeFrame()?.contentWindow, active && pickTarget !== null, anchors);
  }, [active, activeFrame, pickTarget, anchorKey]);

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
    }
  }, [tab, active]);

  // 父窗口按 Esc 也退出点选（子文档里按 Esc 会走 bridge 的 cancel 消息）。
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && pickRef.current !== null) setPickTarget(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 流程里点规则、或新建规则后要聚焦时，把对应的流程节点选中。
  useEffect(() => {
    if (tab !== 'flow' || !focusRule || !draft) return;
    const owner = draft.nodes.find((node) => node.ruleIds.includes(focusRule));
    if (owner) setActiveNode(owner.id);
  }, [tab, focusRule, draft]);

  const save = async () => {
    if (!draft || !base) return;
    setBusy(true);
    setConflict(false);
    try {
      const response = await send(versionsUrl(projectId, path), {
        method: 'POST',
        body: JSON.stringify({ oneprd: draft, prdBase: base, source: 'manual' }),
      });
      if (response.status === 409) {
        setConflict(true);
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      const created = (await response.json()) as { version?: ProjectFileVersion; oneprd?: ProjectPrd };
      setPreviousSaved({ value: saved });
      setSaved(draft);
      // 基线只认自己刚建的版本：此刻别人若也保存过，下一次保存必须撞 409，
      // 不能拿别人的最新版本当基线把他的改动覆盖掉。
      const nextBase: PrdBase = {
        versionId: created.version?.id ?? base.versionId,
        digest: created.version?.contentDigest ?? base.digest,
      };
      setBase(nextBase);
      const listResponse = await send(versionsUrl(projectId, path));
      if (listResponse.ok) {
        const list = (await listResponse.json()) as { versions?: ProjectFileVersion[] };
        setVersions([...(list.versions ?? [])].sort((a, b) => b.version - a.version));
      }
      setMessage({ tone: 'info', text: `${text.saved} v${created.version?.version ?? ''}` });
      dispatchOneprd('context', {
        projectId,
        path,
        base: nextBase,
        oneprd: created.oneprd ?? draft,
      });
    } catch {
      setMessage({ tone: 'error', text: text.saveFailed });
    } finally {
      setBusy(false);
    }
  };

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

  const syncToChat = () => {
    if (!draft) return;
    // 只同步本次改动（对比基线）；没有变更就不发，避免整份重推。
    const changed = changedRuleIds(syncBaseline, draft);
    if (changed.length === 0) return;
    dispatchOneprd('sync', {
      projectId,
      path,
      ...(base ? { base } : {}),
      oneprd: draft,
      prompt: buildSyncPrompt(draft, changed),
    });
    setMessage({ tone: 'info', text: text.sync });
  };

  const discardDraft = () => {
    setDraft(saved ?? null);
    setPickTarget(null);
    setOverlaySelected(null);
    setMessage(null);
  };

  // 409 后丢弃本地草稿并载入服务器最新版；成功才清冲突，失败保留原稿与旧基线可重试。
  const discardAndReload = () => {
    setPickTarget(null);
    setOverlaySelected(null);
    void load();
  };

  const patchRule = (ruleId: string, patch: Partial<StudioRule>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      rules: draft.rules.map((rule) => (rule.id === ruleId ? { ...rule, ...patch } : rule)),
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
              rule.id === ruleId ? { ...suggestion, anchor: rule.anchor } : rule,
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

  const patchNode = (nodeId: string, patch: Partial<ProjectPrd['nodes'][number]>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      nodes: draft.nodes.map((node) => (node.id === nodeId ? { ...node, ...patch } : node)),
    });
  };

  const dropNode = (nodeId: string) => {
    if (!draft) return;
    setDraft({
      ...draft,
      nodes: draft.nodes.filter((node) => node.id !== nodeId),
      edges: draft.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
    });
    setActiveNode(null);
  };

  const panelRef = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!focusRule) return;
    const row = panelRef.current?.querySelector(`[data-rule-id="${focusRule}"]`);
    row?.scrollIntoView?.({ block: 'nearest' });
    (row?.querySelector('input') as HTMLInputElement | null)?.focus();
    setFocusRule(null);
  }, [focusRule]);

  const badges = badgeLayout(draft?.rules ?? [], rects, stage ?? undefined);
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

  const patchDoc = (
    patch: Partial<Pick<ProjectPrd, 'background' | 'goal' | 'ideal' | 'testCases' | 'risks'>>,
  ) => {
    if (!draft) return;
    setDraft({ ...draft, ...patch });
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

  const scrollToDoc = (id: string) => {
    panelRef.current?.querySelector(`#${id}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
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

  const docNav = [
    ['oneprd-doc-background', text.background],
    ['oneprd-doc-goal', text.goal],
    ['oneprd-doc-rules', text.docRules],
    ['oneprd-doc-ideal', text.docIdeal],
    ['oneprd-doc-testcases', text.docTestCases],
    ['oneprd-doc-risks', text.docRisks],
  ] as const;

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
              onClick={() => scrollToDoc(id)}
            >
              {label}
            </button>
          ))}
        </nav>
        <div className="oneprd-doc__actions">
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
            onClick={() => setTab('history')}
          >
            {text.docShare}
          </button>
        </div>
      </div>
      <section className="oneprd-doc__prose">
        <label id="oneprd-doc-background" className="oneprd-doc__block">
          <span className="oneprd-doc__label">{text.background}</span>
          <textarea
            className="oneprd-doc__text"
            aria-label={text.background}
            placeholder={text.background}
            rows={2}
            value={draft.background}
            onChange={(event) => patchDoc({ background: event.target.value })}
          />
        </label>
        <label id="oneprd-doc-goal" className="oneprd-doc__block">
          <span className="oneprd-doc__label">{text.goal}</span>
          <textarea
            className="oneprd-doc__text"
            aria-label={text.goal}
            placeholder={text.goal}
            rows={2}
            value={draft.goal}
            onChange={(event) => patchDoc({ goal: event.target.value })}
          />
        </label>
      </section>
      <section id="oneprd-doc-rules" className="oneprd-doc__chapter">
        <div className="oneprd-doc__heading">
          <h2>{text.docRules}</h2>
          <span className="oneprd-chip">{draft.rules.length}</span>
        </div>
        {ruleList}
      </section>
      <section id="oneprd-doc-ideal" className="oneprd-doc__chapter">
        <h2>{text.docIdeal}</h2>
        <textarea
          className="oneprd-doc__text"
          aria-label={text.docIdeal}
          placeholder={text.docIdeal}
          rows={3}
          value={draft.ideal ?? ''}
          onChange={(event) => patchDoc({ ideal: event.target.value })}
        />
      </section>
      <section id="oneprd-doc-testcases" className="oneprd-doc__chapter">
        <h2>{text.docTestCases}</h2>
        <textarea
          className="oneprd-doc__text"
          aria-label={text.docTestCases}
          placeholder={text.docTestCases}
          rows={3}
          value={draft.testCases ?? ''}
          onChange={(event) => patchDoc({ testCases: event.target.value })}
        />
      </section>
      <section id="oneprd-doc-risks" className="oneprd-doc__chapter">
        <h2>{text.docRisks}</h2>
        <textarea
          className="oneprd-doc__text"
          aria-label={text.docRisks}
          placeholder={text.docRisks}
          rows={3}
          value={draft.risks ?? ''}
          onChange={(event) => patchDoc({ risks: event.target.value })}
        />
      </section>
    </div>
  ) : null;

  const activeNodeData = draft?.nodes.find((node) => node.id === activeNode) ?? null;

  const flowPanel = draft ? (
    <div className="oneprd-flow">
      <div className="oneprd-flow__body">
      <div className="oneprd-flow__stage">
        <FlowGraph
          nodes={draft.nodes}
          edges={draft.edges}
          activeNode={activeNode}
          onSelectNode={setActiveNode}
          onRenameNode={(nodeId, label) => patchNode(nodeId, { label })}
          onRenameEdge={(from, to, label) => {
            setDraft({
              ...draft,
              edges: draft.edges.map((edge) => (edge.from === from && edge.to === to ? { ...edge, label } : edge)),
            });
          }}
          onAddEdge={(from, to) => {
            if (from === to || draft.edges.some((edge) => edge.from === from && edge.to === to)) return;
            setDraft({ ...draft, edges: [...draft.edges, { from, to, label: '' }] });
          }}
        />
      </div>
      <aside className="oneprd-flow__side">
      {activeNodeData ? (
        <div className="oneprd-flow__card">
          <input
            className="oneprd-input"
            aria-label={text.nodeName}
            value={activeNodeData.label}
            onChange={(event) => patchNode(activeNodeData.id, { label: event.target.value })}
          />
          <div className="oneprd-node__rules">
            {activeNodeData.ruleIds.map((ruleId) => {
              const rule = draft.rules.find((item) => item.id === ruleId);
              if (!rule) return null;
              const label = `#${rule.number} ${rule.title}`;
              return rule.anchor ? (
                <button
                  type="button"
                  key={ruleId}
                  className="oneprd-node__rule"
                  onClick={() => {
                    setTab('doc');
                    setFocusRule(rule.id);
                  }}
                >
                  {label}
                </button>
              ) : (
                <span key={ruleId} className="oneprd-node__rule">
                  {label}
                </span>
              );
            })}
            <select
              className="oneprd-input oneprd-input--select"
              aria-label={text.linkedRules}
              value=""
              onChange={(event) => {
                if (!event.target.value) return;
                patchNode(activeNodeData.id, { ruleIds: [...activeNodeData.ruleIds, event.target.value] });
              }}
            >
              <option value="">{text.linkedRules}</option>
              {draft.rules
                .filter((rule) => !activeNodeData.ruleIds.includes(rule.id))
                .map((rule) => (
                  <option key={rule.id} value={rule.id}>
                    #{rule.number} {rule.title}
                  </option>
                ))}
            </select>
          </div>
          <button type="button" className="oneprd-link" onClick={() => dropNode(activeNodeData.id)}>
            {text.nodeRemove}
          </button>
        </div>
      ) : (
        <div className="oneprd-flow__empty">{text.flowSelectHint}</div>
      )}
      </aside>
      </div>
      <button
        type="button"
        className="oneprd-link"
        onClick={() => {
          const id = nextNodeId(draft.nodes);
          setDraft({ ...draft, nodes: [...draft.nodes, { id, label: text.nodeAdd, ruleIds: [] }] });
          setActiveNode(id);
        }}
      >
        {text.nodeAdd}
      </button>
      <details className="oneprd-flow__edges">
        <summary>{`${text.edgesTitle} · ${draft.edges.length}`}</summary>
      <ul className="oneprd-edges">
        {draft.edges.map((edge, index) => (
          <li className="oneprd-edge" key={`${edge.from}-${edge.to}-${index}`}>
            <span>
              {draft.nodes.find((node) => node.id === edge.from)?.label ?? edge.from}
              {' → '}
              {draft.nodes.find((node) => node.id === edge.to)?.label ?? edge.to}
            </span>
            <input
              className="oneprd-input"
              aria-label={text.edgeCondition}
              value={edge.label}
              onChange={(event) =>
                setDraft({
                  ...draft,
                  edges: draft.edges.map((item, i) =>
                    i === index ? { ...item, label: event.target.value } : item,
                  ),
                })
              }
            />
            <button
              type="button"
              className="oneprd-link"
              onClick={() => setDraft({ ...draft, edges: draft.edges.filter((_, i) => i !== index) })}
            >
              {text.remove}
            </button>
          </li>
        ))}
      </ul>
      <div className="oneprd-edge-add">
        <select
          className="oneprd-input oneprd-input--select"
          aria-label={text.edgeFrom}
          value={edgeDraft.from}
          onChange={(event) => setEdgeDraft({ ...edgeDraft, from: event.target.value })}
        >
          <option value="">{text.edgeFrom}</option>
          {draft.nodes.map((node) => (
            <option key={node.id} value={node.id}>
              {node.label}
            </option>
          ))}
        </select>
        <select
          className="oneprd-input oneprd-input--select"
          aria-label={text.edgeTo}
          value={edgeDraft.to}
          onChange={(event) => setEdgeDraft({ ...edgeDraft, to: event.target.value })}
        >
          <option value="">{text.edgeTo}</option>
          {draft.nodes.map((node) => (
            <option key={node.id} value={node.id}>
              {node.label}
            </option>
          ))}
        </select>
        <input
          className="oneprd-input"
          aria-label={text.edgeCondition}
          placeholder={text.edgeCondition}
          value={edgeDraft.label}
          onChange={(event) => setEdgeDraft({ ...edgeDraft, label: event.target.value })}
        />
        <button
          type="button"
          className="oneprd-link"
          disabled={!edgeDraft.from || !edgeDraft.to || edgeDraft.from === edgeDraft.to}
          onClick={() => {
            setDraft({
              ...draft,
              edges: [...draft.edges, { from: edgeDraft.from, to: edgeDraft.to, label: edgeDraft.label }],
            });
            setEdgeDraft({ from: '', to: '', label: '' });
          }}
        >
          {text.edgeAdd}
        </button>
      </div>
      </details>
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
    tab === 'history' ? historyPanel : draft === null ? (
      <div className="oneprd-empty">
        <p>{text.empty}</p>
        <p className="oneprd-hint">{text.emptyHint}</p>
      </div>
    ) : tab === 'doc' ? (
      docPanel
    ) : tab === 'flow' ? (
      flowPanel
    ) : (
      ruleList
    );

  if (!active) return null;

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
      {message ? (
        <p className={`oneprd-message oneprd-message--${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>
          {message.text}
        </p>
      ) : null}
    </>
  );

  // 需求操作统一放顶部：点选 / 同步到对话 / 保存不再另占画布一整行，也不沉在面板底部。
  const actionBar = (
    <div
      className={`oneprd-actions${actionsHost ? ' oneprd-actions--toolbar' : ' oneprd-actions--inline'}`}
      data-testid="oneprd-actions"
    >
      {pickTarget !== null ? (
        <button
          type="button"
          className="oneprd-button oneprd-button--pick"
          onClick={() => setPickTarget(null)}
        >
          <MousePointerBan size={14} aria-hidden="true" />
          {text.cancelPick}
        </button>
      ) : (
        <button
          type="button"
          className="oneprd-button oneprd-button--pick"
          disabled={!draft && !base}
          onClick={() => {
            if (tab !== 'rules') setTab('rules');
            setPickTarget('');
          }}
        >
          <MousePointer2 size={14} aria-hidden="true" />
          {text.pick}
        </button>
      )}
      {dirty ? <span className="oneprd-chip oneprd-chip--dirty">{text.dirty}</span> : null}
      {dirty ? (
        <button
          type="button"
          className="oneprd-button oneprd-button--icon od-tooltip"
          aria-label={text.discard}
          data-tooltip={text.discard}
          data-tooltip-placement="bottom"
          onClick={discardDraft}
        >
          <Undo2 size={14} aria-hidden="true" />
        </button>
      ) : null}
      {messages}
      <button
        type="button"
        className="oneprd-button"
        disabled={!canSync}
        onClick={syncToChat}
      >
        <MessageSquarePlus size={14} aria-hidden="true" />
        {text.sync}
      </button>
      <button
        type="button"
        className="oneprd-button oneprd-button--primary"
        disabled={!dirty || busy}
        onClick={() => void save()}
      >
        {busy ? <LoaderCircle className="oneprd-spin" size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
        {busy ? text.saving : text.save}
      </button>
      <button
        type="button"
        className="oneprd-icon od-tooltip"
        aria-label={confirmClose ? text.confirmDiscard : text.close}
        data-tooltip={confirmClose ? text.confirmDiscard : text.close}
        data-tooltip-placement="bottom"
        onClick={handleClose}
      >
        <X size={14} aria-hidden="true" />
      </button>
    </div>
  );

  return (
    <>
      {host
        ? createPortal(
            <AnnotationOverlay
              badges={badges}
              missing={missing}
              deferred={deferred}
              selected={overlaySelected}
              onSelect={setOverlaySelected}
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
          {!actionsHost ? actionBar : null}
          {draft && overlaySelected ? (
            <RuleDock
              rules={draft.rules}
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
          {!actionsHost ? actionBar : null}
          <div className="oneprd-panel__body">{body}</div>
        </aside>
      )}
    </>
  );
}
