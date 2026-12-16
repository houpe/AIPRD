import type { Builder } from '@penpot/library';
import { toHex } from './design-layers';

export async function exportDesign(doc: Document, path: string) {
  const lib = await import('@penpot/library');
  const file = lib.createBuildContext();
  const name = path.split('/').pop()!.replace(/\.html?$/i, '');
  const { innerWidth: width, innerHeight: height } = doc.defaultView!;
  file.addFile({ name });
  file.addPage({ name });
  file.addBoard({ name, x: 0, y: 0, width, height });
  draw(file, doc.body, new DOMRect(0, 0, width, height));
  file.closeBoard();
  file.closeFile();
  const bytes = await lib.exportAsBytes(file);
  const link = document.createElement('a');
  link.download = name + '.penpot';
  link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

function draw(file: Builder, el: Element, viewport: DOMRect) {
  const doc = el.ownerDocument;
  const win = doc.defaultView!;
  if (!(el instanceof win.HTMLElement)) return;
  const css = win.getComputedStyle(el);
  if (css.display === 'none' || css.visibility === 'hidden' || css.opacity === '0') return;
  const box = bounds(el.getBoundingClientRect(), viewport);
  const fills = paint(css.backgroundColor);
  const group = box && el.tagName === 'BUTTON' && fills.length;
  if (group) file.addGroup({ name: el.innerText.trim() || 'Button' });
  if (box && fills.length) {
    const r = Math.min(parseFloat(css.borderTopLeftRadius) || 0, box.width / 2, box.height / 2);
    file.addRect({ ...box, name: el.classList[0] || el.localName, fills, r1: r, r2: r, r3: r, r4: r });
  }
  for (const node of el.childNodes) {
    if (node instanceof win.Element) {
      draw(file, node, viewport);
      continue;
    }
    if (node.nodeType !== 3 || !node.nodeValue?.trim()) continue;
    const range = doc.createRange();
    range.selectNodeContents(node);
    const area = bounds(range.getBoundingClientRect(), viewport);
    if (!area) continue;
    const text = node.nodeValue.trim();
    const run = { text, fontSize: String(parseFloat(css.fontSize)), fontWeight: css.fontWeight,
      fontFamily: 'sourcesanspro', fontId: 'sourcesanspro', fills: paint(css.color) };
    const paragraph = { type: 'paragraph', children: [run] };
    const content = { type: 'root', children: [{ type: 'paragraph-set', children: [paragraph] }] };
    file.addText({ ...area, name: text, content });
  }
  if (group) file.closeGroup();
}

function bounds(rect: DOMRect, viewport: DOMRect) {
  const x = Math.max(0, rect.left);
  const y = Math.max(0, rect.top);
  const width = Math.min(viewport.width, rect.right) - x;
  const height = Math.min(viewport.height, rect.bottom) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

function paint(value: string) {
  const alpha = Number(value.match(/[\d.]+/g)?.[3] ?? 1);
  if (!alpha || !value.startsWith('rgb')) return [];
  return [{ fillColor: toHex(value), fillOpacity: alpha }];
}
