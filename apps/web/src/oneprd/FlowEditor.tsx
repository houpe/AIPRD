import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Redo2, Undo2 } from 'lucide-react';
import type { ProjectPrd } from '@open-design/contracts/studio';
import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';
import { FlowGraph } from './FlowGraph';
import type { FlowEdge, FlowNode } from './flow-model';

type Graph = Pick<ProjectPrd, 'nodes' | 'edges'>;
type Selection = { node: string | null; edge?: FlowEdge };
type Step = Graph & { selection: Selection };

interface Props {
  draft: ProjectPrd;
  focusRule: string | null;
  initialNode?: string;
  onChange: (draft: ProjectPrd) => void;
  onRule: (id: string) => void;
}

function nextNodeId(nodes: ProjectPrd['nodes']): string {
  const ids = new Set(nodes.map((node) => node.id));
  let index = nodes.length + 1;
  while (ids.has(`n${index}`)) index += 1;
  return `n${index}`;
}

export function FlowEditor({ draft, initialNode, focusRule, onChange, onRule }: Props) {
  const text = oneprdEditorText(useI18n().locale);
  const { nodes, edges } = draft;
  const [selection, select] = useState<Selection>(() => ({
    node: nodes.find(item => item.id === initialNode)?.id
      ?? nodes.find(item => focusRule && item.ruleIds.includes(focusRule))?.id ?? nodes[0]?.id ?? null,
  }));
  useEffect(() => {
    if (initialNode) select({ node: initialNode });
  }, [initialNode]);
  const [edgeDraft, setEdgeDraft] = useState({ from: '', to: '', label: '' });
  const edge = selection.edge && edges.includes(selection.edge) ? selection.edge : null;
  const activeNodeData = nodes.find(item => item.id === selection.node);
  const nodeName = (id: string) => nodes.find(item => item.id === id)?.label ?? id;
  const history = useRef({ nodes, edges, past: [] as Step[], future: [] as Step[] });
  // 放弃草稿或收到外部版本后，旧记录不能覆盖新流程。
  if (history.current.nodes !== nodes || history.current.edges !== edges) {
    history.current = { nodes, edges, past: [], future: [] };
  }
  const { past, future } = history.current;
  const apply = (graph: Graph, next: Selection) => {
    history.current.nodes = graph.nodes;
    history.current.edges = graph.edges;
    select(next);
    onChange({ ...draft, nodes: graph.nodes, edges: graph.edges });
  };
  const change = (patch: Partial<Graph>, next = selection) => {
    past.push({ nodes, edges, selection });
    if (past.length > 80) past.shift();
    future.length = 0;
    apply({ nodes, edges, ...patch }, next);
  };
  const restore = (redo: boolean) => {
    const step = (redo ? future : past).pop();
    if (!step) return;
    (redo ? past : future).push({ nodes, edges, selection });
    apply(step, step.selection);
  };
  const addNode = (connected: boolean) => {
    const id = nextNodeId(nodes);
    const item = { id, label: text.nodeNew, ruleIds: [] };
    const next = [...edges];
    if (connected && edge) {
      next.splice(edges.indexOf(edge), 1, { ...edge, to: id }, { from: id, to: edge.to, label: '' });
    } else if (connected && activeNodeData) {
      next.push({ from: activeNodeData.id, to: id, label: '' });
    }
    change({ nodes: [...nodes, item], edges: next }, { node: id });
    return item;
  };
  const patchNode = (id: string, patch: Partial<FlowNode>) => {
    change({ nodes: nodes.map(node => node.id === id ? { ...node, ...patch } : node) }, { node: id });
  };
  const dropNode = (id: string) => {
    change({
      nodes: nodes.filter(node => node.id !== id),
      edges: edges.filter(item => item.from !== id && item.to !== id),
    }, { node: null });
    setEdgeDraft({ from: '', to: '', label: '' });
  };
  const canConnect = ({ from, to, label }: FlowEdge) => from !== to && nodes.some(node => node.id === from)
    && nodes.some(node => node.id === to) && !edges.some(item => item.from === from && item.to === to && item.label === label);
  const addEdge = (item: FlowEdge) => {
    if (canConnect(item)) change({ edges: [...edges, item] }, { node: null, edge: item });
  };
  const renameEdge = (item: FlowEdge, label: string) => {
    const updated = { ...item, label };
    if (canConnect(updated)) change({ edges: edges.map(value => value === item ? updated : value) },
      edge === item ? { node: null, edge: updated } : selection);
  };
  const dropEdge = (item: FlowEdge) => {
    change({ edges: edges.filter(value => value !== item) }, edge === item ? { node: item.from } : selection);
  };
  const shortcut = (event: KeyboardEvent) => {
    if ((event.target as Element).closest('input, textarea, select') || event.nativeEvent.isComposing) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      restore(event.shiftKey);
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      event.preventDefault();
      if (edge) dropEdge(edge);
      else if (activeNodeData) dropNode(activeNodeData.id);
    }
  };

  return (
    <div className="oneprd-flow" onKeyDown={shortcut}>
      <div className="oneprd-flow__body">
        <div className="oneprd-flow__stage">
          <FlowGraph
            nodes={nodes}
            edges={edges}
            activeNode={activeNodeData?.id ?? null}
            activeEdge={edge}
            onSelectNode={node => select({ node })}
            onSelectEdge={edge => select({ node: null, edge })}
            onRenameNode={(id, label) => patchNode(id, { label })}
            onEditEdge={renameEdge}
            onAddEdge={(from, to) => addEdge({ from, to, label: '' })}
            onAddNode={addNode}
            onMove={(id, offset) => patchNode(id, { offset })}
            onReset={() => change({ nodes: nodes.map(({ offset: _, ...node }) => node) })}
            actions={<>
              <button type="button" className="oneprd-icon" title={text.flowUndo} aria-label={text.flowUndo}
                disabled={!past.length} onClick={() => restore(false)}><Undo2 size={15} /></button>
              <button type="button" className="oneprd-icon" title={text.flowRedo} aria-label={text.flowRedo}
                disabled={!future.length} onClick={() => restore(true)}><Redo2 size={15} /></button>
            </>}
          />
        </div>
        <aside className="oneprd-flow__side">
          {edge ? (
            <div className="oneprd-flow__card">
              <strong>{nodeName(edge.from)} → {nodeName(edge.to)}</strong>
              <input className="oneprd-input" aria-label={text.edgeCondition} placeholder={text.edgeCondition}
                value={edge.label} onChange={(event) => renameEdge(edge, event.target.value)} />
              <button type="button" className="oneprd-link" onClick={() => dropEdge(edge)}>{text.edgeRemove}</button>
            </div>
          ) : activeNodeData ? (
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
                      onClick={() => onRule(rule.id)}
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
      <details className="oneprd-flow__edges">
        <summary>{`${text.edgesTitle} · ${draft.edges.length}`}</summary>
        <ul className="oneprd-edges">
          {draft.edges.map((edge, index) => (
            <li className="oneprd-edge" key={`${edge.from}-${edge.to}-${index}`}>
              <span>
                {nodeName(edge.from)}
                {' → '}
                {nodeName(edge.to)}
              </span>
              <input
                className="oneprd-input"
                aria-label={text.edgeCondition}
                value={edge.label}
                onChange={(event) => renameEdge(edge, event.target.value)}
              />
              <button
                type="button"
                className="oneprd-link"
                onClick={() => dropEdge(edge)}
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
            disabled={!canConnect(edgeDraft)}
            onClick={() => {
              addEdge(edgeDraft);
              setEdgeDraft({ from: '', to: '', label: '' });
            }}
          >
            {text.edgeAdd}
          </button>
        </div>
      </details>
    </div>
  );
}
