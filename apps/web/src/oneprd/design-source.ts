import { isManualEditFullHtmlDocument } from '../edit-mode/source-patches';
import { createShape, styleLayer, type Layer } from './design-layers';
import type { Change, Design } from './design-store';

export type DesignEdit = {
  insert?: { id: string; change: Change };
  link?: string;
  selector: string;
  original: string;
  text?: string;
  styles: Record<string, string>;
};

export function designEdits(layers: Layer[], changes: Design['changes']) {
  const edits: DesignEdit[] = [];
  for (const layer of layers) {
    const change = changes[layer.id];
    if (!change) continue;
    const { el, original, inline } = layer;
    const target = document.createElement('div');
    styleLayer(target, change, inline);
    const styles = Object.fromEntries(Array.from(target.style, key => [key, target.style.getPropertyValue(key)]));
    const insert = change.shape ? { id: layer.id, change } : undefined;
    edits.push({ insert, link: change.link, selector: insert ? '' : layerSelector(el), original: original.trim(), text: change.text, styles });
  }
  if (edits.length !== Object.keys(changes).length) throw new Error('missing-layer');
  return edits.filter(edit => edit.insert || edit.link || edit.text !== undefined || Object.keys(edit.styles).length);
}

// The snapshot's numeric IDs are local to its sanitized DOM. Prefer authored anchors.
function layerSelector(el: HTMLElement) {
  const parts: string[] = [];
  const doc = el.ownerDocument;
  for (let node: HTMLElement | null = el; node && node !== doc.body; node = node.parentElement) {
    let part = CSS.escape(node.localName);
    for (const attr of ['id', 'data-od-id', 'data-aiprd', 'data-action', 'data-id']) {
      const value = node.getAttribute(attr);
      if (attr === 'data-od-id' && value === node.getAttribute('data-od-runtime-id')) continue;
      if (value) part += '[' + attr + '="' + CSS.escape(value) + '"]';
    }
    if (part !== node.localName && doc.querySelectorAll(part).length === 1) return [part, ...parts].join('>');
    let index = 1;
    for (let prev = node.previousElementSibling; prev; prev = prev.previousElementSibling) {
      if (prev.localName === node.localName) index++;
    }
    if (node === el && node.classList.length) part += '.' + CSS.escape(node.classList[0]!);
    parts.unshift(part + ':nth-of-type(' + index + ')');
  }
  return ['body', ...parts].join('>');
}

export function designSource(base: string, edits: DesignEdit[]) {
  if (!edits.length) return base;
  const full = isManualEditFullHtmlDocument(base);
  const doc = new DOMParser().parseFromString(full ? base : '<body>' + base, 'text/html');
  // Earlier versions can supply the text that a later design edit matches.
  // Remove generated path qualifiers only from selectors with a real id.
  for (const script of doc.querySelectorAll('script[data-oneprd-design]')) {
    script.textContent = (script.textContent ?? '').replace(
      /(\[id=\\"[\w-]+\\"\])\[data-od-id=\\"(path-[\d-]+)\\"\]/g,
      (match, id, path) => doc.querySelector('[data-od-id="' + path + '"]') ? match : id,
    );
  }
  const dynamic = edits.filter(edit => !edit.insert && !applyEdit(doc, edit));
  if (dynamic.length && !doc.scripts.length) throw new Error('missing-layer');
  for (const { insert, link } of edits) {
    if (!insert) continue;
    const shape = createShape(doc, insert.id, insert.change);
    styleLayer(shape, insert.change, false);
    if (link) shape.dataset.oneprdLink = link;
    doc.body.append(shape);
  }
  if (edits.some(edit => edit.link)) {
    const script = doc.createElement('script');
    script.textContent = '(' + installLinks.toString() + ')();';
    doc.body.append(script);
  }
  if (dynamic.length) {
    const script = doc.createElement('script');
    script.dataset.oneprdDesign = '';
    const data = JSON.stringify(dynamic).replaceAll('<', '\\u003c');
    script.textContent = '(' + watchEdits.toString() + ')(' + data + ',' + applyEdit.toString() + ');';
    doc.body.append(script);
  }
  if (!full) {
    if (doc.body.style.length) {
      const style = doc.createElement('style');
      style.textContent = 'body {' + doc.body.style.cssText.replaceAll('<', '\\3c ') + '}';
      doc.body.append(style);
    }
    return doc.body.innerHTML;
  }
  return (doc.doctype ? new XMLSerializer().serializeToString(doc.doctype) + '\n' : '') + doc.documentElement.outerHTML;
}

// These functions also run in standalone HTML. Keep them self-contained.
function applyEdit(doc: Document, edit: DesignEdit) {
  const matches = doc.querySelectorAll<HTMLElement>(edit.selector);
  const el = matches[0];
  if (!el || matches.length !== 1) return false;
  const label = Array.from(el.childNodes).find(node => node.nodeType === 3 && node.nodeValue?.trim());
  if (edit.original && label?.nodeValue?.trim() !== edit.original) return false;
  if (edit.link) el.dataset.oneprdLink = edit.link;
  if (label && edit.text !== undefined && label.nodeValue !== edit.text) label.nodeValue = edit.text;
  for (const [key, value] of Object.entries(edit.styles)) el.style.setProperty(key, value, 'important');
  return true;
}

function installLinks() {
  document.addEventListener('click', event => {
    const el = (event.target as Element).closest<HTMLElement>('[data-oneprd-link]');
    const path = el?.dataset.oneprdLink;
    if (!path || !path.startsWith('./') || !/\.html?$/i.test(path)) return;
    event.preventDefault();
    event.stopPropagation();
    const destination = new URL(path, document.baseURI);
    if (window.parent !== window && /\/api\/projects\//.test(destination.pathname)) {
      const fileName = decodeURIComponent(path.replace(/^\.\/(?:\.\.\/)*/, ''));
      window.parent.postMessage({ type: 'od:preview-open-file', fileName }, '*');
    } else location.assign(destination.href);
  }, true);
}

function watchEdits(edits: DesignEdit[], apply: typeof applyEdit) {
  const refresh = () => {
    for (const edit of edits) apply(document, edit);
  };
  refresh();
  new MutationObserver(refresh).observe(document.body, { childList: true, subtree: true });
}
