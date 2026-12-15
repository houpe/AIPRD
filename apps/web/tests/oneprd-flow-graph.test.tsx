// @vitest-environment jsdom
// 流程图：最长路径分层、边标签互不重叠、节点类型、点选回传、缩放与默认适应。
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { I18nProvider } from '../src/i18n';
import { FlowGraph } from '../src/oneprd/FlowGraph';
import { graphLayout, type FlowEdge, type FlowNode } from '../src/oneprd/flow-model';

// 中通冷链退款审批：6 节点 9 边，n3→n6 故意排在 n3→n4 前面，BFS 分层会把 n6 提前。
const nodes: FlowNode[] = [
  { id: 'n1', label: '开始', ruleIds: ['r1'] },
  { id: 'n2', label: '提交退款', ruleIds: ['r2'] },
  { id: 'n3', label: '风控校验', ruleIds: ['r3'] },
  { id: 'n4', label: '主管复核', ruleIds: ['r4'] },
  { id: 'n5', label: '财务复核', ruleIds: ['r5'] },
  { id: 'n6', label: '结束', ruleIds: [] },
];

const edges: FlowEdge[] = [
  { from: 'n1', to: 'n2', label: '提交' },
  { from: 'n2', to: 'n3', label: '风控检查' },
  { from: 'n3', to: 'n6', label: '复核通过（≤¥8,000）' },
  { from: 'n3', to: 'n4', label: '需要主管' },
  { from: 'n4', to: 'n5', label: '复核通过（>¥8,000）' },
  { from: 'n5', to: 'n6', label: '抄送财务' },
  { from: 'n2', to: 'n6', label: '撤回' },
  { from: 'n4', to: 'n6', label: '驳回' },
  { from: 'n1', to: 'n4', label: '加急' },
];

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
  text: string;
}

function labelBoxes(container: HTMLElement): Box[] {
  return [...container.querySelectorAll('[data-edge-label]')].map((group) => {
    const rect = group.querySelector('rect') as SVGRectElement;
    return {
      x: Number(rect.getAttribute('x')),
      y: Number(rect.getAttribute('y')),
      width: Number(rect.getAttribute('width')),
      height: Number(rect.getAttribute('height')),
      text: group.querySelector('text')?.textContent ?? '',
    };
  });
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

function mount(
  over: {
    activeNode?: string | null;
    onSelectNode?: (id: string) => void;
    onRenameNode?: (id: string, label: string) => void;
    onRenameEdge?: (from: string, to: string, label: string) => void;
    onAddEdge?: (from: string, to: string) => void;
  } = {},
) {
  const onSelectNode = over.onSelectNode ?? vi.fn();
  const onRenameNode = over.onRenameNode ?? vi.fn();
  const onRenameEdge = over.onRenameEdge ?? vi.fn();
  const onAddEdge = over.onAddEdge ?? vi.fn();
  const view = render(
    <I18nProvider initial="zh-CN">
      <FlowGraph
        nodes={nodes}
        edges={edges}
        activeNode={over.activeNode ?? null}
        onSelectNode={onSelectNode}
        onRenameNode={onRenameNode}
        onRenameEdge={onRenameEdge}
        onAddEdge={onAddEdge}
      />
    </I18nProvider>,
  );
  return { onSelectNode, onRenameNode, onRenameEdge, onAddEdge, view };
}

afterEach(cleanup);

describe('流程图布局', () => {
  it('按最长路径分层，n3→n6 这类跳过边不会把 n6 提前', () => {
    const laid = graphLayout(nodes, edges);
    const layer = new Map(laid.nodes.map((node) => [node.id, node.layer]));
    expect([layer.get('n1'), layer.get('n2'), layer.get('n3'), layer.get('n4'), layer.get('n5'), layer.get('n6')]).toEqual([
      0, 1, 2, 3, 4, 5,
    ]);
    const n5 = laid.nodes.find((node) => node.id === 'n5') as { y: number };
    const n6 = laid.nodes.find((node) => node.id === 'n6') as { y: number };
    expect(n6.y).toBeGreaterThan(n5.y);
    expect(laid.edges).toHaveLength(edges.length);
  });

  it('节点按图语义标 start / normal / end', () => {
    mount();
    expect((screen.getByRole('button', { name: /开始/ }) as HTMLElement).dataset.kind).toBe('start');
    expect((screen.getByRole('button', { name: /提交退款/ }) as HTMLElement).dataset.kind).toBe('normal');
    expect((screen.getByRole('button', { name: /结束/ }) as HTMLElement).dataset.kind).toBe('end');
  });

  it('每条边一个标签，标签互不重叠（含两个「复核通过」）', () => {
    const { view } = mount();
    const boxes = labelBoxes(view.container);
    expect(boxes).toHaveLength(edges.length);
    expect(boxes.some((box) => box.text === '复核通过（≤¥8,000）')).toBe(true);
    expect(boxes.some((box) => box.text === '复核通过（>¥8,000）')).toBe(true);
    for (let i = 0; i < boxes.length; i += 1) {
      for (let j = i + 1; j < boxes.length; j += 1) {
        expect(overlaps(boxes[i] as Box, boxes[j] as Box)).toBe(false);
      }
    }
    const nodeBoxes = [...view.container.querySelectorAll('[data-node]')].map((element) => ({
      x: Number.parseFloat((element as HTMLElement).style.left),
      y: Number.parseFloat((element as HTMLElement).style.top),
      width: Number.parseFloat((element as HTMLElement).style.width),
      height: Number.parseFloat((element as HTMLElement).style.height),
    }));
    for (const label of boxes) {
      for (const node of nodeBoxes) expect(overlaps(label, { ...node, text: '' })).toBe(false);
    }
    const canvas = view.container.querySelector('[data-canvas]') as HTMLElement;
    const canvasWidth = Number.parseFloat(canvas.style.width);
    expect(canvasWidth).toBeGreaterThan(0);
    for (const label of boxes) {
      expect(label.x).toBeGreaterThanOrEqual(0);
      expect(label.x + label.width).toBeLessThanOrEqual(canvasWidth + 0.5);
    }
  });

  it('点节点只把 node id 交回父级，选中态落在按钮上', () => {
    const onSelectNode = vi.fn();
    const { view } = mount({ onSelectNode });
    fireEvent.click(screen.getByRole('button', { name: /提交退款/ }));
    expect(onSelectNode).toHaveBeenCalledWith('n2');
    expect(view.container.querySelector('[data-node="n2"]')?.getAttribute('data-active')).toBe('false');
    cleanup();
    mount({ activeNode: 'n2' });
    expect(document.querySelector('[data-node="n2"]')?.getAttribute('data-active')).toBe('true');
  });

  it('默认 1:1 保证看得清，缩放按钮改动比例、适应可回来', () => {
    const { view } = mount();
    const root = view.container.querySelector('[data-scale]') as HTMLElement;
    expect(root.dataset.fit).toBe('false');
    expect(Number(root.dataset.scale)).toBe(1);

    fireEvent.click(screen.getByRole('button', { name: '放大' }));
    expect(root.dataset.fit).toBe('false');
    expect(Number(root.dataset.scale)).toBeGreaterThan(1);

    fireEvent.click(screen.getByRole('button', { name: '缩小' }));
    const shrunk = Number(root.dataset.scale);
    expect(shrunk).toBeLessThan(1.2);

    fireEvent.click(screen.getByRole('button', { name: '适应' }));
    expect(root.dataset.fit).toBe('true');
    expect(Number(root.dataset.scale)).toBe(1);
  });

  it('首屏装不下时自动适应，整条流程可见且不用手点「适应」', () => {
    const width = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400);
    const height = vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(300);
    try {
      const { view } = mount();
      const root = view.container.querySelector('[data-scale]') as HTMLElement;
      expect(root.dataset.fit).toBe('true');
      expect(Number(root.dataset.scale)).toBeLessThan(1);
      expect(Number(root.dataset.scale)).toBeGreaterThan(0);
    } finally {
      width.mockRestore();
      height.mockRestore();
    }
  });

  it('双击节点就地改名，回车提交', () => {
    const onRenameNode = vi.fn();
    mount({ onRenameNode });
    fireEvent.doubleClick(screen.getByRole('button', { name: /提交退款/ }));
    const input = screen.getByLabelText('节点名称') as HTMLInputElement;
    expect(input.value).toBe('提交退款');
    fireEvent.change(input, { target: { value: '提交审核' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRenameNode).toHaveBeenCalledWith('n2', '提交审核');
    expect(screen.queryByLabelText('节点名称')).toBeNull();
  });

  it('双击连线标签就地改条件', () => {
    const onRenameEdge = vi.fn();
    mount({ onRenameEdge });
    fireEvent.doubleClick(screen.getByText('提交'));
    const input = screen.getByLabelText('条件') as HTMLInputElement;
    expect(input.value).toBe('提交');
    fireEvent.change(input, { target: { value: '已提交' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(onRenameEdge).toHaveBeenCalledWith('n1', 'n2', '已提交');
    expect(screen.queryByLabelText('条件')).toBeNull();
  });

  it('从节点底部圆点拖到另一节点建连线', () => {
    const onAddEdge = vi.fn();
    const { view } = mount({ onAddEdge });
    const handle = view.container.querySelector('[data-handle="n1"]') as HTMLElement;
    const target = view.container.querySelector('[data-node="n4"]') as HTMLElement;
    const cx = Number.parseFloat(target.style.left) + Number.parseFloat(target.style.width) / 2;
    const cy = Number.parseFloat(target.style.top) + Number.parseFloat(target.style.height) / 2;
    fireEvent.pointerDown(handle, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(window, { clientX: cx, clientY: cy });
    fireEvent.pointerUp(window, { clientX: cx, clientY: cy });
    expect(onAddEdge).toHaveBeenCalledWith('n1', 'n4');
  });

  it('拖动节点挪位置，重排恢复自动布局', () => {
    const { view } = mount();
    const node = view.container.querySelector('[data-node="n2"]') as HTMLElement;
    const before = Number.parseFloat(node.style.left);
    fireEvent.pointerDown(node, { clientX: 10, clientY: 10, button: 0 });
    fireEvent.pointerMove(window, { clientX: 110, clientY: 10 });
    fireEvent.pointerUp(window, { clientX: 110, clientY: 10 });
    const moved = view.container.querySelector('[data-node="n2"]') as HTMLElement;
    expect(Number.parseFloat(moved.style.left)).toBeGreaterThan(before + 50);
    fireEvent.click(screen.getByRole('button', { name: '重排' }));
    const restored = view.container.querySelector('[data-node="n2"]') as HTMLElement;
    expect(Number.parseFloat(restored.style.left)).toBeCloseTo(before, 1);
  });
});
