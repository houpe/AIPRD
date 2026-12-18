// 文档内可编辑流程图块：内嵌只读预览，点「编辑」弹出画布，复用 FlowGraph 的节点/连线交互。
import { Workflow, X } from 'lucide-react';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import type { Locale } from '../i18n/types';
import { FlowGraph } from './FlowGraph';
import type { FlowEdge, FlowNode } from './flow-model';
import styles from './DocFlowchart.module.css';

export type DocFlow = { nodes: FlowNode[]; edges: FlowEdge[] };

export function defaultFlow(): DocFlow {
  return {
    nodes: [
      { id: 'n1', label: '开始', ruleIds: [] },
      { id: 'n2', label: '结束', ruleIds: [] },
    ],
    edges: [{ from: 'n1', to: 'n2', label: '' }],
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function parseFlow(raw: string): DocFlow {
  try {
    const data: unknown = JSON.parse(raw);
    if (!isRecord(data) || !Array.isArray(data.nodes) || !Array.isArray(data.edges)) return defaultFlow();
    const nodes = data.nodes.filter(isRecord).map((node): FlowNode => {
      const offset = isRecord(node.offset) && Number.isFinite(Number(node.offset.x)) && Number.isFinite(Number(node.offset.y))
        ? { x: Number(node.offset.x), y: Number(node.offset.y) } : undefined;
      return { id: String(node.id ?? ''), label: String(node.label ?? ''), ruleIds: [], ...(offset ? { offset } : {}) };
    }).filter(node => node.id);
    const ids = new Set(nodes.map(node => node.id));
    const edges = data.edges.filter(isRecord).map((edge): FlowEdge => ({
      from: String(edge.from ?? ''), to: String(edge.to ?? ''), label: String(edge.label ?? ''),
    })).filter(edge => ids.has(edge.from) && ids.has(edge.to) && edge.from !== edge.to);
    return { nodes, edges };
  } catch {
    return defaultFlow();
  }
}

const edgeKey = (edge: FlowEdge) => edge.from + '\u0000' + edge.to;

function nextNodeId(nodes: readonly FlowNode[]): string {
  const ids = new Set(nodes.map(node => node.id));
  let index = nodes.length + 1;
  while (ids.has('n' + index)) index += 1;
  return 'n' + index;
}

export function DocFlowchart({ flow, editable, locale, onChange, onRemove }: {
  flow: DocFlow;
  editable: boolean;
  locale: Locale;
  onChange: (flow: DocFlow) => void;
  onRemove: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [selection, setSelection] = useState<{ node: string | null; edge: string }>({ node: null, edge: '' });
  const edge = flow.edges.find(item => edgeKey(item) === selection.edge) ?? null;
  const activeNode = flow.nodes.some(node => node.id === selection.node) ? selection.node : null;
  const update = (next: Partial<DocFlow>) => onChange({ nodes: flow.nodes, edges: flow.edges, ...next });

  const addNode = (connected: boolean) => {
    const id = nextNodeId(flow.nodes);
    const item: FlowNode = { id, label: '新步骤', ruleIds: [] };
    const edges = [...flow.edges];
    if (connected && edge) {
      edges.splice(edges.indexOf(edge), 1, { ...edge, to: id }, { from: id, to: edge.to, label: '' });
    } else if (connected && activeNode) {
      edges.push({ from: activeNode, to: id, label: '' });
    }
    update({ nodes: [...flow.nodes, item], edges });
    setSelection({ node: id, edge: '' });
    return item;
  };
  const renameNode = (id: string, label: string) =>
    update({ nodes: flow.nodes.map(node => node.id === id ? { ...node, label } : node) });
  const renameEdge = (from: string, to: string, label: string) => {
    const index = flow.edges.findIndex(item => item.from === from && item.to === to);
    if (index < 0) return;
    const edges = flow.edges.slice();
    edges[index] = { ...edges[index]!, label };
    update({ edges });
  };
  const addEdge = (from: string, to: string) => {
    if (from === to || flow.edges.some(item => item.from === from && item.to === to)) return;
    update({ edges: [...flow.edges, { from, to, label: '' }] });
  };
  const move = (id: string, point: { x: number; y: number }) =>
    update({ nodes: flow.nodes.map(node => node.id === id ? { ...node, offset: point } : node) });
  const reset = () => update({ nodes: flow.nodes.map(node => {
    if (!node.offset) return node;
    const { offset: _dropped, ...rest } = node;
    return rest;
  }) });
  const removeSelected = () => {
    if (edge) {
      update({ edges: flow.edges.filter(item => item !== edge) });
      setSelection(current => ({ ...current, edge: '' }));
      return;
    }
    if (!activeNode) return;
    update({
      nodes: flow.nodes.filter(node => node.id !== activeNode),
      edges: flow.edges.filter(item => item.from !== activeNode && item.to !== activeNode),
    });
    setSelection({ node: null, edge: '' });
  };

  return (
    <figure className={styles.block}>
      <figcaption className={styles.head}>
        <span className={styles.label}><Workflow size={14} />流程图</span>
        {editable && <span className={styles.actions}>
          <button type="button" className={styles.action} aria-label="编辑流程图" onClick={() => setEditing(true)}>编辑</button>
          <button type="button" className={styles.action} aria-label="删除流程图" onClick={onRemove}>删除</button>
        </span>}
      </figcaption>
      <div className={styles.stage}>
        <FlowGraph compact hideMeta locale={locale} nodes={flow.nodes} edges={flow.edges} activeNode={null} onSelectNode={() => {}} />
      </div>
      {editing && editable && createPortal(
        <div className={styles.overlay} onPointerDown={event => { if (event.target === event.currentTarget) setEditing(false); }}>
          <div className={styles.dialog} role="dialog" aria-modal="true" aria-label="编辑流程图">
            <header className={styles.dialogHead}>
              <strong>编辑流程图</strong>
              <button type="button" className={styles.close} onClick={() => setEditing(false)}><X size={15} />完成</button>
            </header>
            <div className={styles.editor}>
              <FlowGraph hideMeta locale={locale} nodes={flow.nodes} edges={flow.edges}
                activeNode={activeNode} activeEdge={edge}
                onSelectNode={node => setSelection({ node, edge: '' })}
                onSelectEdge={item => setSelection({ node: item.from, edge: edgeKey(item) })}
                onRenameNode={renameNode} onRenameEdge={renameEdge} onAddEdge={addEdge} onAddNode={addNode}
                onMove={move} onReset={reset}
                actions={<button type="button" className="oneprd-button" disabled={!edge && !activeNode} onClick={removeSelected}>
                  {edge ? '删除连线' : '删除节点'}
                </button>} />
            </div>
          </div>
        </div>,
        document.body,
      )}
    </figure>
  );
}
