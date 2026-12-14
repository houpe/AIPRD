// onePRD 的文件级编辑器：清单、PRD 文档、流程、历史都挂在同一个草稿上。
//
// 状态归属：草稿只属于当前文件编辑器；版本基线（PrdBase）决定保存落点，
// 409 时草稿留在手里。对话侧通过 composer.tsx 的四个事件协作，本文件只
// 发 context/sync，只收 proposal/refresh。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProjectFileVersion, WorkspaceCollabContext } from '@open-design/contracts';
import type { PrdBase, ProjectPrd, StudioRule } from '@open-design/contracts/studio';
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
import { NODE_SIZE, buildSyncPrompt, graphLayout } from './flow-model';
import type { OneprdTab } from './OneprdTabs';
import { PrdDelivery } from './PrdDelivery';
import { VersionChanges } from './VersionChanges';
import './editor.css';

export interface OneprdEditorProps {
  projectId: string;
  path: string;
  /** 预览栈节点：角标挂进这里，iframe 也从这里取当前活动的那个。 */
  host: HTMLElement | null;
  /** srcDoc 世代标识：换了文档就把旧位置作废。 */
  reloadKey: number;
  /** 面板可见性由宿主工具条控制；关掉只隐藏，草稿留在原处。 */
  active?: boolean;
  /** 顶栏文字入口选中的视图；外部点标签时用它切换。 */
  view?: Tab;
  onView?: (tab: Tab) => void;
  /** 顶栏「需求标注」上的角标数，跟随草稿。 */
  onCount?: (count: number) => void;
  /** 宿主已解析好的工作区身份：自己再挂一个 useWorkspaceContext 会多一条轮询。 */
  workspaceContext?: WorkspaceCollabContext | null;
  onClose: () => void;
  onFileSaved?: () => Promise<void> | void;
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
  reloadKey,
  active = true,
  view,
  onView,
  onCount,
  workspaceContext = null,
  onClose,
  onFileSaved,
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
  // 草稿保护：有未保存修改时关闭要点两次，避免误丢草稿。
  useEffect(() => setConfirmClose(false), [draft]);
  const handleClose = () => {
    if (dirty && !confirmClose) {
      setConfirmClose(true);
      setMessage({ tone: 'info', text: text.confirmDiscard });
      return;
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
    historyRequest.current++;
    setHistoryView(null);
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
      setBase(nextBase);
      if (!nextBase.versionId) {
        setSaved(null);
        setDraft(null);
        return;
      }
      const detailResponse = await send(
        `${versionsUrl(projectId, path)}/${encodeURIComponent(nextBase.versionId)}`,
      );
      if (!detailResponse.ok) {
        // 版本读不出来（需求数据损坏）才算损坏；只有 HTML 的老版本是正常情况。
        if (mine !== epoch.current) return;
        setSaved(null);
        setDraft(null);
        setMessage({ tone: 'error', text: text.corrupt });
        return;
      }
      const detail = (await detailResponse.json()) as { oneprd?: ProjectPrd };
      if (mine !== epoch.current) return;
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
      if (!prdDirty(draftRef.current, savedRef.current)) void load();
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
          setMessage({ tone: 'error', text: text.pickManual });
          return;
        }
        setDraft(prd);
        setMessage({ tone: 'info', text: `#${rule.number}` });
      } else {
        setDraft(rebindRule(current, target, anchor));
      }
      setPickTarget(null);
    },
    [text],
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
    dispatchOneprd('sync', {
      projectId,
      path,
      ...(base ? { base } : {}),
      oneprd: draft,
      prompt: buildSyncPrompt(draft, draft.rules.map((rule) => rule.id)),
    });
    setMessage({ tone: 'info', text: text.sync });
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

  const badges = badgeLayout(draft?.rules ?? [], rects);

  const visibilityText = (rule: StudioRule): string => {
    const visibility = ruleVisibility(rule, rects);
    if (visibility === 'hidden') return text.hidden;
    if (visibility === 'duplicate') return text.duplicate;
    if (visibility === 'missing') return text.missing;
    if (visibility === 'manual') return text.manual;
    if (visibility === 'document') return text.document;
    return '';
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
          <li className="oneprd-rule" key={rule.id} data-rule-id={rule.id}>
            <div className="oneprd-rule__head">
              <span className="oneprd-rule__no">{rule.number}</span>
              <input
                className="oneprd-input"
                aria-label={`${text.title} ${rule.number}`}
                value={rule.title}
                onChange={(event) => patchRule(rule.id, { title: event.target.value })}
              />
              <select
                className={`oneprd-input oneprd-input--select oneprd-chip oneprd-chip--${rule.status}`}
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
              className="oneprd-input oneprd-input--area"
              aria-label={`${text.tabDoc} ${rule.number}`}
              placeholder={text.tabDoc}
              value={rule.detail}
              onChange={(event) => patchRule(rule.id, { detail: event.target.value })}
            />
            <input
              className="oneprd-input"
              aria-label={`${text.acceptance} ${rule.number}`}
              placeholder={text.acceptance}
              value={rule.acceptance}
              onChange={(event) => patchRule(rule.id, { acceptance: event.target.value })}
            />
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
                <button type="button" className="oneprd-link" onClick={() => setPickTarget(rule.id)}>
                  {text.rebind}
                </button>
                <button type="button" className="oneprd-link" onClick={() => dropRule(rule.id)}>
                  {text.remove}
                </button>
              </span>
            </div>
          </li>
        );
      })}
    </ul>
      <button type="button" className="oneprd-link" onClick={addDocumentRule}>
        {text.ruleAdd}
      </button>
    </>
  ) : null;

  const docPanel = draft ? (
    <div className="oneprd-doc">
      <label className="oneprd-field">
        <span>{text.title}</span>
        <input
          className="oneprd-input"
          aria-label={text.title}
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value })}
        />
      </label>
      <label className="oneprd-field">
        <span>{text.background}</span>
        <textarea
          className="oneprd-input oneprd-input--area"
          aria-label={text.background}
          value={draft.background}
          onChange={(event) => setDraft({ ...draft, background: event.target.value })}
        />
      </label>
      <label className="oneprd-field">
        <span>{text.goal}</span>
        <textarea
          className="oneprd-input oneprd-input--area"
          aria-label={text.goal}
          value={draft.goal}
          onChange={(event) => setDraft({ ...draft, goal: event.target.value })}
        />
      </label>
    </div>
  ) : null;

  const flowGraph = draft ? graphLayout(draft.nodes, draft.edges) : null;
  const activeNodeData = draft?.nodes.find((node) => node.id === activeNode) ?? null;

  const flowPanel = draft && flowGraph ? (
    <div className="oneprd-flow">
      <div
        className="oneprd-graph"
        style={{
          width: flowGraph.nodes.reduce((max, node) => Math.max(max, node.x + NODE_SIZE.width), 320) + 24,
          height: flowGraph.nodes.reduce((max, node) => Math.max(max, node.y + NODE_SIZE.height), 180) + 24,
        }}
      >
        <svg className="oneprd-graph__edges" width="100%" height="100%" aria-hidden>
          <defs>
            <marker
              id="oneprd-arrow"
              viewBox="0 0 8 8"
              refX="7"
              refY="4"
              markerWidth="7"
              markerHeight="7"
              orient="auto"
            >
              <path d="M0,0 L8,4 L0,8 Z" fill="currentColor" />
            </marker>
          </defs>
          {flowGraph.edges.map((edge, index) => {
            const from = flowGraph.nodes.find((node) => node.id === edge.from);
            const to = flowGraph.nodes.find((node) => node.id === edge.to);
            if (!from || !to) return null;
            const up = to.y < from.y;
            const x1 = from.x + NODE_SIZE.width / 2;
            const y1 = up ? from.y : from.y + NODE_SIZE.height;
            const x2 = to.x + NODE_SIZE.width / 2;
            const y2 = up ? to.y + NODE_SIZE.height : to.y;
            const bend = (up ? -1 : 1) * Math.max(20, Math.abs(y2 - y1) / 2);
            return (
              <g key={`${edge.from}-${edge.to}-${index}`}>
                <path
                  d={`M${x1},${y1} C${x1},${y1 + bend} ${x2},${y2 - bend} ${x2},${y2}`}
                  markerEnd="url(#oneprd-arrow)"
                />
                {edge.label ? (
                  <text x={(x1 + x2) / 2} y={(y1 + y2) / 2} textAnchor="middle" dominantBaseline="middle">
                    {edge.label}
                  </text>
                ) : null}
              </g>
            );
          })}
        </svg>
        {flowGraph.nodes.map((node) => (
          <button
            key={node.id}
            type="button"
            className={`oneprd-graph__node${node.id === activeNode ? ' is-active' : ''}`}
            style={{ left: node.x, top: node.y, width: NODE_SIZE.width, height: NODE_SIZE.height }}
            onClick={() => setActiveNode(node.id)}
          >
            <strong>{node.label || text.nodeName}</strong>
            <span>{node.ruleIds.length > 0 ? `${node.ruleIds.length} ${text.linkedRules}` : text.document}</span>
          </button>
        ))}
      </div>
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
                <button type="button" key={ruleId} className="oneprd-node__rule" onClick={() => locate(rule.anchor)}>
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
      ) : null}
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
    </div>
  ) : null;

  const historyPanel = (
    <div className="oneprd-history">
      {!draft && !historyView ? <p className="oneprd-hint">{text.empty}</p> : null}
      {versions.length === 0 ? <p className="oneprd-hint">{text.versionsEmpty}</p> : null}
      <ul className="oneprd-versions">
        {versions.map((version) => (
          <li key={version.id}>
            <button type="button" className="oneprd-link" onClick={() => void openVersion(version.id)}>
              {version.label || `v${version.version}`}
            </button>
            {version.current ? <span className="oneprd-chip oneprd-chip--current">{text.current}</span> : null}
          </li>
        ))}
      </ul>
      {historyView ? (
        <div className="oneprd-version">
          <div className="oneprd-version__head">
            <span className="oneprd-chip">{text.readOnly}</span>
            <span>{historyView.version.label || `v${historyView.version.version}`}</span>
          </div>
          {historyView.oneprd ? (
            <>
              <p className="oneprd-version__title">{historyView.oneprd.title}</p>
              <p>{historyView.oneprd.background}</p>
              <p>{historyView.oneprd.goal}</p>
              <ol className="oneprd-version__rules">
                {historyView.oneprd.rules.map((rule) => (
                  <li key={rule.id}>
                    #{rule.number} {rule.title}
                  </li>
                ))}
              </ol>
            </>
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
          <button
            type="button"
            className="oneprd-button"
            disabled={busy}
            onClick={() => void restore(historyView.version.id)}
          >
            {text.restore}
          </button>
        </div>
      ) : null}
      <div className="oneprd-delivery">
        <PrdDelivery
          projectId={projectId}
          path={path}
          versionId={historyView ? historyView.version.id : base?.versionId ?? null}
        />
      </div>
    </div>
  );

  const body =
    tab === 'history' ? historyPanel : draft === null ? (
      <div className="oneprd-empty">
        <p>{text.empty}</p>
        <p className="oneprd-hint">{text.emptyHint}</p>
      </div>
    ) : tab === 'rules' ? (
      ruleList
    ) : tab === 'doc' ? (
      docPanel
    ) : (
      flowPanel
    );

  if (!active) return null;

  return (
    <>
      {host
        ? createPortal(
            <div className="oneprd-badges" aria-hidden={badges.length === 0 ? true : undefined}>
              {badges.map((badge) => (
                <button
                  key={badge.ruleId}
                  type="button"
                  className="oneprd-badge"
                  style={{ left: badge.x, top: badge.y }}
                  onClick={() => {
                    setTab('rules');
                    setFocusRule(badge.ruleId);
                  }}
                >
                  {badge.number}
                </button>
              ))}
            </div>,
            host,
          )
        : null}
      <aside
        ref={panelRef}
        className="oneprd-panel"
        aria-label={text.panelTitle}
        data-testid="oneprd-panel"
      >
        <header className="oneprd-panel__head">
          <span className="oneprd-panel__title">{text.panelTitle}</span>
          {dirty ? <span className="oneprd-chip oneprd-chip--dirty">{text.dirty}</span> : null}
          <button
            type="button"
            className="oneprd-icon"
            aria-label={confirmClose ? text.confirmDiscard : text.close}
            onClick={handleClose}
          >
            ×
          </button>
        </header>
        <nav className="oneprd-tabs" role="tablist">
          {(['rules', 'doc', 'flow', 'history'] as const).map((item) => (
            <button
              key={item}
              type="button"
              role="tab"
              aria-selected={tab === item}
              className={`oneprd-tab${tab === item ? ' is-active' : ''}`}
              onClick={() => setTab(item)}
            >
              {item === 'rules' ? text.tabRules : item === 'doc' ? text.tabDoc : item === 'flow' ? text.tabFlow : text.tabHistory}
            </button>
          ))}
        </nav>
        {conflict ? <p className="oneprd-message oneprd-message--error" role="alert">{text.conflict}</p> : null}
        {message ? (
          <p className={`oneprd-message oneprd-message--${message.tone}`} role={message.tone === 'error' ? 'alert' : 'status'}>
            {message.text}
          </p>
        ) : null}
        <div className="oneprd-panel__body">{body}</div>
        <footer className="oneprd-panel__foot">
          <button
            type="button"
            className="oneprd-button"
            disabled={!draft && !base}
            onClick={() => {
              setTab('rules');
              setPickTarget('');
            }}
          >
            {text.pick}
          </button>
          <button type="button" className="oneprd-button" disabled={!dirty} onClick={syncToChat}>
            {text.sync}
          </button>
          <button
            type="button"
            className="oneprd-button oneprd-button--primary"
            disabled={!dirty || busy}
            onClick={() => void save()}
          >
            {busy ? text.saving : text.save}
          </button>
        </footer>
      </aside>
    </>
  );
}
