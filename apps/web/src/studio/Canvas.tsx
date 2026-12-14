import {
  AlertTriangle,
  Code2,
  Crosshair,
  Eye,
  EyeOff,
  FileText,
  Monitor,
  Plus,
  RefreshCw,
  Save,
  Trash2,
  Workflow,
  X,
} from 'lucide-react';
import type { ReactElement } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Bundle, CanvasProps, Rule } from './types';
import type { AnchorRect, DocDraft } from './canvas-model';
import {
  addEdge,
  addNode,
  anchorFits,
  buildPreviewDocument,
  buildSyncPrompt,
  changedRuleIds,
  createRule,
  graphLayout,
  isDocumentSwitch,
  layoutBadges,
  NODE_SIZE,
  PICK_HINT,
  PREVIEW_SANDBOX,
  readBridgeMessage,
  rebindAnchor,
  removeEdge,
  removeNode,
  renameNode,
  reportableMissing,
  summarizeChange,
} from './canvas-model';
import './canvas.css';

type View = 'preview' | 'source' | 'prd' | 'flow';
const STATUS_LABEL: Record<Rule['status'], string> = {
  draft: '草稿',
  confirmed: '已确认',
  question: '待确认',
};
const STATUSES: Rule['status'][] = ['draft', 'confirmed', 'question'];

export function Canvas({ bundle, disabled, onSave, onDirty, onSync }: CanvasProps): ReactElement {
  const [view, setView] = useState<View>('preview');
  const [showBadges, setShowBadges] = useState(true);
  const [draft, setDraft] = useState<Bundle | null>(null);
  const [picking, setPicking] = useState<string | null>(null); // '' creates a new rule
  const [activeRule, setActiveRule] = useState<string | null>(null);
  const [focusRule, setFocusRule] = useState<string | null>(null);
  const [nodeId, setNodeId] = useState<string | null>(null);
  const [rects, setRects] = useState<AnchorRect[]>([]);
  // Until the first anchors report, no rule is missing — it is only unresolved.
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [syncPrompt, setSyncPrompt] = useState<string | null>(null);
  const [newNode, setNewNode] = useState('');
  const [edgeFrom, setEdgeFrom] = useState('');
  const [edgeTo, setEdgeTo] = useState('');
  const [edgeLabel, setEdgeLabel] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const badgeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const noticeTimer = useRef(0);
  const prevBundle = useRef(bundle);
  const syncFor = useRef<Bundle | null>(null);
  const rulesRef = useRef<Rule[]>(bundle.rules);

  const current = draft ?? bundle;
  const doc = useMemo(() => buildPreviewDocument(bundle.html), [bundle.html]);
  const anchors = useMemo(
    () => current.rules.map((r) => r.anchor).filter((a) => a.length > 0),
    [current.rules],
  );
  const dirty = useMemo(
    () => draft !== null && JSON.stringify(draft) !== JSON.stringify(bundle),
    [draft, bundle],
  );

  const post = useCallback((message: unknown) => {
    frame.current?.contentWindow?.postMessage(message, '*');
  }, []);

  const flash = useCallback((text: string) => {
    setNotice(text);
    window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 2600);
  }, []);

  useEffect(() => () => window.clearTimeout(noticeTimer.current), []);
  useEffect(() => {
    rulesRef.current = current.rules;
  }, [current.rules]);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  // A new bundle from the host never overwrites an open draft.
  useEffect(() => {
    if (prevBundle.current === bundle) return;
    const switched = isDocumentSwitch(prevBundle.current, bundle);
    prevBundle.current = bundle;
    // The prompt set by our own save must survive the bundle it produced.
    const kept =
      syncFor.current !== null && JSON.stringify(syncFor.current) === JSON.stringify(bundle);
    if (!kept) setSyncPrompt(null);
    // Same document (own save or AI sync): badges and selection stay as they are.
    if (!switched) {
      if (draft) flash('原型已更新；你的草稿仍然保留');
      return;
    }
    setActiveRule(null);
    setRects([]);
    if (!draft) return;
    // A draft belongs to one document; keeping it under another would mix rules.
    setDraft(null);
    setPicking(null);
    flash('已切换到另一份文档，未保存的草稿已丢弃');
  }, [bundle, draft, flash]);

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    measure();
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    function onMessage(event: MessageEvent) {
      const win = frame.current?.contentWindow;
      if (!win || event.source !== win) return;
      const message = readBridgeMessage(event.data);
      if (!message) return;
      if (message.type === 'anchors') {
        setRects(message.rects);
        setReady(true);
        return;
      }
      if (picking === null) return;
      if (!anchorFits(message.anchor)) {
        // A longer path would be rejected by aiprd-validate on save.
        flash('这个元素层级太深，换更内层的小元素试一次');
        return;
      }
      const target = picking;
      setPicking(null);
      post({ type: 'pick', on: false });
      if (target === '') {
        const rule = createRule(current.rules, message.anchor);
        setDraft({ ...current, rules: [...current.rules, rule] });
        setView('prd');
        flash(`已新建规则 ${rule.number}，请补充说明后保存`);
        return;
      }
      setDraft(rebindAnchor(current, target, message.anchor));
      flash('已重新关联元素');
    }
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [picking, current, post, flash]);

  useEffect(() => {
    post({ type: 'probe', anchors });
  }, [anchors, post]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      if (picking !== null) {
        setPicking(null);
        post({ type: 'pick', on: false });
        return;
      }
      setActiveRule((previous) => {
        if (previous) badgeRefs.current[previous]?.focus();
        return null;
      });
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [picking, post]);

  useEffect(() => {
    if (!activeRule) return;
    document.getElementById(`apcv-req-${activeRule}`)?.scrollIntoView({ block: 'nearest' });
  }, [activeRule]);

  useEffect(() => {
    if (view !== 'flow' || !focusRule) return;
    const owner = current.nodes.find((n) => n.ruleIds.includes(focusRule));
    if (owner) setNodeId(owner.id);
  }, [view, focusRule, current.nodes]);

  const { badges, missing } = useMemo(
    () => layoutBadges(current.rules, rects, size),
    [current.rules, rects, size],
  );
  const shownMissing = reportableMissing(ready, missing);
  const active = activeRule ? current.rules.find((r) => r.id === activeRule) : undefined;
  const layout = useMemo(
    () => graphLayout(current.nodes, current.edges),
    [current.nodes, current.edges],
  );
  const nodeMap = new Map(layout.nodes.map((n) => [n.id, n]));
  const graphWidth =
    layout.nodes.reduce((max, n) => Math.max(max, n.x + NODE_SIZE.width), 320) + 24;
  const graphHeight =
    layout.nodes.reduce((max, n) => Math.max(max, n.y + NODE_SIZE.height), 180) + 24;
  const selected = nodeId ? current.nodes.find((n) => n.id === nodeId) : undefined;

  function edit(mutate: (base: Bundle) => Bundle) {
    setDraft(mutate(current));
  }

  function editRule(id: string, patch: Partial<Rule>) {
    edit((base) => ({
      ...base,
      rules: base.rules.map((r) => (r.id === id ? { ...r, ...patch } : r)),
    }));
  }

  function editDoc(field: keyof DocDraft, value: string) {
    edit((base) => ({ ...base, [field]: value }));
  }

  function startPick(ruleId: string | null) {
    if (disabled) return;
    setActiveRule(null);
    setView('preview');
    setPicking(ruleId ?? '');
    post({ type: 'pick', on: true });
  }

  function cancelPick() {
    setPicking(null);
    post({ type: 'pick', on: false });
  }

  function locateRule(rule: Rule) {
    setView('preview');
    setActiveRule(rule.id);
    if (!rule.anchor) {
      flash(`规则 ${rule.number} 还没有关联元素，请点「补标注」`);
      return;
    }
    // The stage is display:none until re-render, so wait a tick before scrolling.
    window.setTimeout(() => post({ type: 'focus', anchor: rule.anchor }), 60);
  }

  function openRuleInPrd(id: string) {
    setView('prd');
    window.setTimeout(() => {
      document.getElementById(`apcv-rule-${id}`)?.scrollIntoView({ block: 'center' });
    }, 30);
  }

  function closePopover() {
    setActiveRule((previous) => {
      if (previous) badgeRefs.current[previous]?.focus();
      return null;
    });
  }

  async function save() {
    if (!draft || saving) return;
    const summary = summarizeChange(bundle, draft);
    if (summary === '无改动') {
      setDraft(null);
      return;
    }
    const sent = draft;
    setSaving(true);
    setError(null);
    try {
      await onSave(sent, summary, true);
      syncFor.current = sent;
      setSyncPrompt(buildSyncPrompt(sent, changedRuleIds(bundle, sent)));
      // Edits typed while the save was in flight stay as a fresh draft.
      setDraft((latest) =>
        latest && JSON.stringify(latest) !== JSON.stringify(sent) ? latest : null,
      );
      flash('已保存，原型待同步');
    } catch (reason) {
      // Keep the draft on failure so nothing typed is lost.
      setError(reason instanceof Error ? reason.message : '保存失败，草稿已保留');
    } finally {
      setSaving(false);
    }
  }

  function copySource() {
    navigator.clipboard
      .writeText(bundle.html)
      .then(() => flash('源码已复制'))
      .catch(() => flash('复制失败，请手动选择'));
  }

  return (
    <div className="aiprd-canvas">
      <div className="apcv-bar">
        <div className="apcv-seg" role="tablist" aria-label="画布视图">
          <button
            type="button"
            role="tab"
            aria-selected={view === 'preview'}
            className={view === 'preview' ? 'on' : ''}
            onClick={() => setView('preview')}
          >
            <Monitor size={13} /> 预览
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={view === 'source'}
            className={view === 'source' ? 'on' : ''}
            onClick={() => setView('source')}
          >
            <Code2 size={13} /> 源码
          </button>
        </div>
        <button
          type="button"
          className={`apcv-btn${showBadges ? ' on' : ''}`}
          aria-pressed={showBadges}
          onClick={() => setShowBadges((value) => !value)}
        >
          {showBadges ? <Eye size={13} /> : <EyeOff size={13} />} 标注 {current.rules.length}
        </button>
        <button
          type="button"
          className={`apcv-btn${view === 'prd' ? ' on' : ''}`}
          aria-pressed={view === 'prd'}
          onClick={() => setView('prd')}
        >
          <FileText size={13} /> PRD 文档
        </button>
        <button
          type="button"
          className={`apcv-btn${view === 'flow' ? ' on' : ''}`}
          aria-pressed={view === 'flow'}
          onClick={() => setView('flow')}
        >
          <Workflow size={13} /> 流程图
        </button>
        <button
          type="button"
          className="apcv-btn"
          disabled={disabled}
          onClick={() => startPick(null)}
        >
          <Crosshair size={13} /> 补标注
        </button>
        <span className="apcv-gap" />
        {dirty ? (
          <>
            <span className="apcv-chip warn">草稿未保存</span>
            <button
              type="button"
              className="apcv-btn"
              onClick={() => {
                setDraft(null);
                setError(null);
              }}
            >
              <X size={13} /> 取消
            </button>
            <button type="button" className="apcv-btn primary" disabled={saving} onClick={save}>
              <Save size={13} /> {saving ? '保存中…' : '保存'}
            </button>
          </>
        ) : syncPrompt ? (
          <button
            type="button"
            className="apcv-btn accent"
            onClick={() => {
              onSync(syncPrompt);
              setSyncPrompt(null);
              flash('已把同步要求填入对话输入框，请点击发送');
            }}
          >
            <RefreshCw size={13} /> 同步到原型
          </button>
        ) : (
          <span className="apcv-chip">已保存</span>
        )}
      </div>

      {error ? (
        <div className="apcv-alert" role="alert">
          <AlertTriangle size={13} /> {error}
          <button
            type="button"
            className="apcv-icon"
            aria-label="关闭提示"
            onClick={() => setError(null)}
          >
            <X size={12} />
          </button>
        </div>
      ) : null}
      {notice ? <div className="apcv-notice">{notice}</div> : null}
      {picking !== null ? (
        <div className="apcv-pickbar">
          <Crosshair size={13} /> {PICK_HINT} · 按 Esc 取消
          <button type="button" className="apcv-btn" onClick={cancelPick}>
            取消
          </button>
        </div>
      ) : null}

      <div className="apcv-body">
        <div
          className="apcv-stage"
          ref={stageRef}
          style={{ display: view === 'preview' ? 'flex' : 'none' }}
        >
          <iframe
            ref={frame}
            className="apcv-frame"
            title="原型预览"
            sandbox={PREVIEW_SANDBOX}
            srcDoc={doc}
            onLoad={() => {
              setReady(false);
              post({ type: 'probe', anchors: rulesRef.current.map((r) => r.anchor) });
            }}
          />
          <div className="apcv-overlay">
            {showBadges
              ? badges.map((badge) => (
                  <button
                    key={badge.ruleId}
                    type="button"
                    ref={(el) => {
                      badgeRefs.current[badge.ruleId] = el;
                    }}
                    className={badge.ruleId === activeRule ? 'apcv-badge on' : 'apcv-badge'}
                    style={{ left: badge.x, top: badge.y }}
                    aria-label={`规则 ${badge.number}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      setActiveRule(badge.ruleId);
                    }}
                  >
                    {badge.number}
                  </button>
                ))
              : null}
            {showBadges && shownMissing.length > 0 ? (
              <div className="apcv-missing">
                <AlertTriangle size={12} /> {shownMissing.length} 条规则未在原型中找到锚点
                {shownMissing.slice(0, 3).map((rule) => (
                  <button
                    key={rule.id}
                    type="button"
                    className="apcv-chip link"
                    onClick={() => startPick(rule.id)}
                  >
                    规则{rule.number}
                  </button>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        {active && view === 'preview' ? (
          <aside className="apcv-panel" aria-label="需求清单">
            <header className="apcv-panelhead">
              <strong>需求清单</strong>
              <span className="apcv-chip">{current.rules.length} 条</span>
              <button
                type="button"
                className="apcv-icon"
                aria-label="关闭需求清单"
                onClick={closePopover}
              >
                <X size={12} />
              </button>
            </header>
            <div className="apcv-panellist">
              {current.rules.map((rule) => (
                <article
                  key={rule.id}
                  id={`apcv-req-${rule.id}`}
                  className={rule.id === active.id ? 'apcv-req on' : 'apcv-req'}
                  onClick={() => setActiveRule(rule.id)}
                >
                  <header>
                    <span className="apcv-num">{rule.number}</span>
                    <strong>{rule.title || '未命名规则'}</strong>
                    <span className={`apcv-status ${rule.status}`}>
                      {STATUS_LABEL[rule.status]}
                    </span>
                  </header>
                  <p>{rule.detail || '尚未填写条件与结果'}</p>
                  <p className="muted">验收：{rule.acceptance || '待确认'}</p>
                  <footer>
                    {rule.anchor ? (
                      <button
                        type="button"
                        onClick={(event) => {
                          event.stopPropagation();
                          locateRule(rule);
                        }}
                      >
                        定位原型
                      </button>
                    ) : (
                      <span className="apcv-chip">待关联</span>
                    )}
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        openRuleInPrd(rule.id);
                      }}
                    >
                      PRD
                    </button>
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        setFocusRule(rule.id);
                        setView('flow');
                      }}
                    >
                      流程
                    </button>
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={(event) => {
                        event.stopPropagation();
                        startPick(rule.id);
                      }}
                    >
                      重绑
                    </button>
                  </footer>
                </article>
              ))}
            </div>
          </aside>
        ) : null}

        {view === 'source' ? (
          <div className="apcv-source">
            <div className="apcv-srcbar">
              <span>原型源码 · {bundle.html.length} 字符</span>
              <button type="button" className="apcv-btn" onClick={copySource}>
                复制
              </button>
            </div>
            <pre>{bundle.html}</pre>
          </div>
        ) : null}

        {view === 'prd' ? (
          <div className="apcv-scroll">
            <section className="apcv-card">
              <h3>背景</h3>
              <textarea
                rows={3}
                value={current.background}
                disabled={disabled}
                placeholder="这个原型在解决什么业务问题"
                onChange={(event) => editDoc('background', event.target.value)}
              />
              <h3>目标</h3>
              <textarea
                rows={3}
                value={current.goal}
                disabled={disabled}
                placeholder="完成后希望达到的结果"
                onChange={(event) => editDoc('goal', event.target.value)}
              />
            </section>
            <section className="apcv-card">
              <div className="apcv-cardhead">
                <h3>业务规则</h3>
                <span className="apcv-hint">条件、结果、例外与验收都写在同一条规则里</span>
                <button
                  type="button"
                  className="apcv-btn"
                  disabled={disabled}
                  onClick={() =>
                    edit((base) => ({
                      ...base,
                      rules: [...base.rules, createRule(base.rules, '')],
                    }))
                  }
                >
                  <Plus size={13} /> 新增规则
                </button>
              </div>
              {current.rules.length === 0 ? (
                <p className="apcv-empty">还没有规则。可点上方「补标注」在原型上创建。</p>
              ) : null}
              {current.rules.map((rule) => (
                <article className="apcv-rule" key={rule.id} id={`apcv-rule-${rule.id}`}>
                  <header>
                    <span className="apcv-num">{rule.number}</span>
                    <input
                      value={rule.title}
                      disabled={disabled}
                      placeholder="规则标题"
                      onChange={(event) => editRule(rule.id, { title: event.target.value })}
                    />
                    <select
                      value={rule.status}
                      disabled={disabled}
                      onChange={(event) =>
                        editRule(rule.id, { status: event.target.value as Rule['status'] })
                      }
                    >
                      {STATUSES.map((status) => (
                        <option key={status} value={status}>
                          {STATUS_LABEL[status]}
                        </option>
                      ))}
                    </select>
                  </header>
                  <label>
                    条件与结果
                    <textarea
                      rows={2}
                      value={rule.detail}
                      disabled={disabled}
                      placeholder="什么条件下发生什么，例外如何处理"
                      onChange={(event) => editRule(rule.id, { detail: event.target.value })}
                    />
                  </label>
                  <label>
                    验收
                    <textarea
                      rows={2}
                      value={rule.acceptance}
                      disabled={disabled}
                      placeholder="怎么算通过"
                      onChange={(event) => editRule(rule.id, { acceptance: event.target.value })}
                    />
                  </label>
                  <footer>
                    {rule.anchor ? (
                      <button
                        type="button"
                        className="apcv-chip link"
                        onClick={() => locateRule(rule)}
                        title="在原型中定位"
                      >
                        锚点 {rule.anchor}
                      </button>
                    ) : (
                      <span className="apcv-chip warn">未关联原型</span>
                    )}
                    <button
                      type="button"
                      className="apcv-btn"
                      disabled={disabled}
                      onClick={() => startPick(rule.id)}
                    >
                      <Crosshair size={12} /> 重新关联
                    </button>
                    <button
                      type="button"
                      className="apcv-btn"
                      onClick={() => {
                        setFocusRule(rule.id);
                        setView('flow');
                      }}
                    >
                      <Workflow size={12} /> 查看流程
                    </button>
                  </footer>
                </article>
              ))}
            </section>
          </div>
        ) : null}

        {view === 'flow' ? (
          <div className="apcv-flow">
            <div className="apcv-graph">
              <div className="apcv-graphcanvas" style={{ width: graphWidth, height: graphHeight }}>
                <svg className="apcv-edges" width={graphWidth} height={graphHeight} aria-hidden>
                  <defs>
                    <marker
                      id="apcv-arrow"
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
                  {layout.edges.map((edge, index) => {
                    const from = nodeMap.get(edge.from);
                    const to = nodeMap.get(edge.to);
                    if (!from || !to) return null;
                    const up = to.y < from.y;
                    const x1 = from.x + NODE_SIZE.width / 2;
                    const y1 = up ? from.y : from.y + NODE_SIZE.height;
                    const x2 = to.x + NODE_SIZE.width / 2;
                    const y2 = up ? to.y + NODE_SIZE.height : to.y;
                    const dy = (up ? -1 : 1) * Math.max(16, Math.abs(y2 - y1) / 2);
                    return (
                      <g key={`${edge.from}-${edge.to}-${index}`}>
                        <path
                          d={`M${x1},${y1} C${x1},${y1 + dy} ${x2},${y2 - dy} ${x2},${y2}`}
                          markerEnd="url(#apcv-arrow)"
                        />
                        {edge.label ? (
                          <text
                            x={(x1 + x2) / 2}
                            y={(y1 + y2) / 2}
                            textAnchor="middle"
                            dominantBaseline="middle"
                          >
                            {edge.label}
                          </text>
                        ) : null}
                      </g>
                    );
                  })}
                </svg>
                {layout.nodes.map((node) => (
                  <div
                    key={node.id}
                    className={`apcv-node${nodeId === node.id ? ' on' : ''}`}
                    style={{
                      left: node.x,
                      top: node.y,
                      width: NODE_SIZE.width,
                      height: NODE_SIZE.height,
                    }}
                    role="button"
                    tabIndex={0}
                    onClick={() => setNodeId(node.id)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') setNodeId(node.id);
                    }}
                  >
                    <strong>{node.label || '未命名步骤'}</strong>
                    <span>
                      {node.ruleIds.length > 0 ? `${node.ruleIds.length} 条规则` : '仅文档'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
            <aside className="apcv-flowside">
              <div className="apcv-field">
                <input
                  value={newNode}
                  disabled={disabled}
                  placeholder="新步骤名称"
                  onChange={(event) => setNewNode(event.target.value)}
                />
                <button
                  type="button"
                  className="apcv-btn"
                  disabled={disabled}
                  onClick={() => {
                    const label = newNode.trim();
                    if (!label) return;
                    edit((base) => addNode(base, label));
                    setNewNode('');
                  }}
                >
                  <Plus size={12} /> 节点
                </button>
              </div>
              <div className="apcv-field">
                <select
                  value={edgeFrom}
                  disabled={disabled}
                  onChange={(event) => setEdgeFrom(event.target.value)}
                >
                  <option value="">起点</option>
                  {current.nodes.map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.label}
                    </option>
                  ))}
                </select>
                <select
                  value={edgeTo}
                  disabled={disabled}
                  onChange={(event) => setEdgeTo(event.target.value)}
                >
                  <option value="">终点</option>
                  {current.nodes.map((node) => (
                    <option key={node.id} value={node.id}>
                      {node.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="apcv-field">
                <input
                  value={edgeLabel}
                  disabled={disabled}
                  placeholder="分支条件（可选）"
                  onChange={(event) => setEdgeLabel(event.target.value)}
                />
                <button
                  type="button"
                  className="apcv-btn"
                  disabled={disabled || !edgeFrom || !edgeTo}
                  onClick={() => {
                    edit((base) => addEdge(base, edgeFrom, edgeTo, edgeLabel.trim()));
                    setEdgeFrom('');
                    setEdgeTo('');
                    setEdgeLabel('');
                  }}
                >
                  连线
                </button>
              </div>

              {selected ? (
                <div className="apcv-sidecard">
                  <h4>选中步骤</h4>
                  <input
                    value={selected.label}
                    disabled={disabled}
                    onChange={(event) =>
                      edit((base) => renameNode(base, selected.id, event.target.value))
                    }
                  />
                  <button
                    type="button"
                    className="apcv-btn danger"
                    disabled={disabled}
                    onClick={() => {
                      edit((base) => removeNode(base, selected.id));
                      setNodeId(null);
                    }}
                  >
                    <Trash2 size={12} /> 删除步骤
                  </button>
                  <h4>关联规则</h4>
                  {selected.ruleIds.length === 0 ? (
                    <p className="apcv-empty">这条步骤只出现在文档里。</p>
                  ) : null}
                  {current.rules
                    .filter((rule) => selected.ruleIds.includes(rule.id))
                    .map((rule) => (
                      <div className="apcv-row" key={rule.id}>
                        <span className="apcv-num">{rule.number}</span>
                        <span className="apcv-ellipsis">{rule.title || '未命名规则'}</span>
                        <button
                          type="button"
                          className="apcv-icon"
                          title="在原型中定位"
                          onClick={() => locateRule(rule)}
                        >
                          <Crosshair size={12} />
                        </button>
                        <button
                          type="button"
                          className="apcv-icon"
                          title="查看 PRD"
                          onClick={() => openRuleInPrd(rule.id)}
                        >
                          <FileText size={12} />
                        </button>
                      </div>
                    ))}
                </div>
              ) : null}

              <div className="apcv-sidecard">
                <h4>连线</h4>
                {current.edges.length === 0 ? <p className="apcv-empty">还没有连线。</p> : null}
                {current.edges.map((edge, index) => {
                  const from = current.nodes.find((n) => n.id === edge.from);
                  const to = current.nodes.find((n) => n.id === edge.to);
                  return (
                    <div className="apcv-row" key={`${edge.from}-${edge.to}-${index}`}>
                      <span className="apcv-ellipsis">
                        {from?.label ?? '?'} → {to?.label ?? '?'}
                        {edge.label ? `（${edge.label}）` : ''}
                      </span>
                      <button
                        type="button"
                        className="apcv-icon"
                        title="删除连线"
                        disabled={disabled}
                        onClick={() => edit((base) => removeEdge(base, index))}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  );
                })}
              </div>
            </aside>
          </div>
        ) : null}
      </div>
    </div>
  );
}
