import { STUDIO_LIMITS, type ProjectPrd } from '@open-design/contracts/studio';
import { graphLayout, NODE_SIZE } from './flow-model';

const blank = '<mxGraphModel page="0"><root><mxCell id="0"/><mxCell id="1" parent="0"/></root></mxGraphModel>';

// The first sheet is the page flow. Keep other sheets and non-flow cells in the source XML.
function readSheet(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  const root = doc.querySelector('mxGraphModel > root');
  if (!root || doc.documentElement.nodeName === 'HTML' || doc.querySelector('parsererror')) throw new Error('Invalid Draw.io XML');
  const vertices = new Map<string, Element>();
  const edges: Element[] = [];
  for (const item of root.children) {
    const cell = item.tagName === 'mxCell' ? item : item.querySelector('mxCell');
    if (cell?.getAttribute('edge') === '1') edges.push(cell);
    else if (cell?.getAttribute('vertex') === '1' && item.id && !cell.getAttribute('style')?.startsWith('edgeLabel;')) {
      vertices.set(item.id, cell);
    }
  }
  return { doc, root, vertices, edges };
}

function labelOf(cell: Element) {
  const value = cell.getAttribute('value') ?? cell.parentElement?.getAttribute('label') ?? '';
  if (!cell.getAttribute('style')?.includes('html=1')) return value.slice(0, STUDIO_LIMITS.short);
  const template = document.createElement('template');
  template.innerHTML = value.replace(/<br\s*\/?>|<div[^>]*>/gi, '\n');
  return (template.content.textContent ?? '').trim().slice(0, STUDIO_LIMITS.short);
}

function setLabel(cell: Element, label: string) {
  if (labelOf(cell) === label) return;
  const text = cell.getAttribute('style')?.includes('html=1')
    ? label.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') : label;
  if (cell.parentElement?.tagName === 'root') cell.setAttribute('value', text);
  else cell.parentElement?.setAttribute('label', text);
}

export function nodeId(id: string) {
  return id.startsWith('oneprd:') ? id.slice(7) : id;
}

export function readDrawing(draft: ProjectPrd, drawio: string): ProjectPrd {
  const sheet = readSheet(drawio);
  const rules = new Map(draft.nodes.map(node => [node.id, node.ruleIds]));
  const nodes: ProjectPrd['nodes'] = [];
  const edges: ProjectPrd['edges'] = [];
  const ids = new Set<string>();
  for (const [key, cell] of sheet.vertices) {
    const id = nodeId(key);
    if (!id.trim() || id.length > STUDIO_LIMITS.id || ids.has(id)) continue;
    ids.add(id);
    nodes.push({ id, label: labelOf(cell), ruleIds: rules.get(id) ?? [] });
    if (nodes.length === STUDIO_LIMITS.items) break;
  }
  const seen = new Set<string>();
  for (const cell of sheet.edges) {
    const from = nodeId(cell.getAttribute('source') ?? '');
    const to = nodeId(cell.getAttribute('target') ?? '');
    if (!ids.has(from) || !ids.has(to)) continue;
    const label = labelOf(cell);
    const key = JSON.stringify([from, to, label]);
    if (seen.has(key)) continue;
    seen.add(key);
    edges.push({ from, to, label });
    if (edges.length === STUDIO_LIMITS.items * 2) break;
  }
  return { ...draft, drawio, nodes, edges };
}

export function buildDrawing(draft: ProjectPrd) {
  const { doc, root, vertices, edges } = readSheet(draft.drawio || blank);
  const layer = root.children[1]?.id || '1';
  const ids = new Map(Array.from(vertices.keys(), key => [nodeId(key), key]));
  function addCell(attributes: Record<string, string>, geometry: Record<string, number>) {
    const cell = doc.createElement('mxCell');
    cell.setAttribute('parent', layer);
    for (const [key, value] of Object.entries(attributes)) cell.setAttribute(key, value);
    const bounds = doc.createElement('mxGeometry');
    bounds.setAttribute('as', 'geometry');
    for (const [key, value] of Object.entries(geometry)) bounds.setAttribute(key, String(value));
    cell.append(bounds);
    root.append(cell);
    return cell;
  }
  for (const node of graphLayout(draft.nodes, draft.edges).nodes) {
    const id = ids.get(node.id) ?? 'oneprd:' + node.id;
    ids.set(node.id, id);
    const cell = vertices.get(id) ?? addCell({ id, vertex: '1',
      style: 'rounded=1;whiteSpace=wrap;html=1;fontSize=14;' }, {
      ...NODE_SIZE, x: node.x + (node.offset?.x ?? 0), y: node.y + (node.offset?.y ?? 0),
    });
    setLabel(cell, node.label);
  }
  // Reuse existing connectors so AI renames keep bend points and line styles.
  const available = new Set(edges);
  for (const edge of draft.edges) {
    const source = ids.get(edge.from);
    const target = ids.get(edge.to);
    if (!source || !target) continue;
    const matches = edges.filter(cell => available.has(cell) && cell.getAttribute('source') === source && cell.getAttribute('target') === target);
    const cell = matches.find(item => labelOf(item) === edge.label) ?? matches[0] ?? addCell({
      id: crypto.randomUUID(), source, target, edge: '1', style: 'edgeStyle=orthogonalEdgeStyle;rounded=1;html=1;',
    }, { relative: 1 });
    available.delete(cell);
    setLabel(cell, edge.label);
  }
  return new XMLSerializer().serializeToString(doc);
}
