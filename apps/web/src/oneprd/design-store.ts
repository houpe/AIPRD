import DOMPurify from 'dompurify';
import { isPreviewRuntimeState, type PreviewRuntimeState } from '@open-design/contracts/runtime/preview-runtime-state';

export type Shape = 'frame' | 'rect' | 'ellipse' | 'text' | 'pen';

export type Change = {
  shape?: Shape;
  points?: number[][];
  locked?: boolean;
  hidden?: boolean;
  group?: string;
  note?: string;
  link?: string;
  rotate?: number;
  opacity?: number;
  stroke?: string;
  strokeWidth?: number;
  shadow?: string;
  blur?: number;
  align?: string;
  spacing?: number;
  lineHeight?: number;
  layout?: string;
  gap?: number;
  padding?: number;
  anchor?: 'left' | 'right' | 'center';
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  radius?: number;
  text?: string;
  color?: string;
  background?: string;
  size?: number;
  weight?: number;
};
export type Design = {
  html: string;
  width: number;
  height: number;
  source: string;
  base?: string;
  pendingSync?: boolean;
  created: number;
  revision: number;
  changes: Record<string, Change>;
};

// URL previews above the bridge size cap have no runtime capture script; fall back to the authored body when a design starts from that document.
export function previewRuntimeStateFromHtml(html: string): PreviewRuntimeState | null {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const attrs = (el: Element) => Object.fromEntries(Array.from(el.attributes, attr => [attr.name, attr.value]));
  const state: PreviewRuntimeState = {
    version: 1, hash: '', bodyHtml: doc.body.innerHTML,
    htmlAttrs: attrs(doc.documentElement), bodyAttrs: attrs(doc.body), entries: [],
  };
  return isPreviewRuntimeState(state) ? state : null;
}

export function designScope(project: string, workspace?: { workspaceId: string; workspaceMemberId: string } | null) {
  return JSON.stringify([workspace?.workspaceId || '', workspace?.workspaceMemberId || '', project]);
}

export function freezeDesign(source: string, state: PreviewRuntimeState, base: string) {
  if (!state.bodyHtml?.trim()) throw new Error('Empty preview');
  const doc = new DOMParser().parseFromString(source, 'text/html');
  doc.body.innerHTML = state.bodyHtml;
  for (const [el, attrs] of [[doc.documentElement, state.htmlAttrs], [doc.body, state.bodyAttrs]] as const) {
    for (const [name, value] of Object.entries(attrs)) {
      if (/^(class|style|dir|lang|data-[\w-]+)$/.test(name)) el.setAttribute(name, value);
    }
  }
  doc.querySelectorAll('input[type=password],input[type=hidden],input[type=file]').forEach(el => el.removeAttribute('value'));
  doc.querySelectorAll('a,area').forEach(el => el.removeAttribute('href'));
  // Preserve the order of stylesheets. HTML-like examples in CSS comments
  // otherwise cause the sanitizer to drop the entire style block.
  const styles = Array.from(doc.head.querySelectorAll('style,link[rel="stylesheet"]'));
  doc.head.querySelectorAll('style,link').forEach(el => el.remove());
  const clean = DOMPurify.sanitize(doc.documentElement.outerHTML, {
    WHOLE_DOCUMENT: true, FORBID_TAGS: ['base', 'meta', 'object', 'embed', 'iframe'],
  });
  const frozen = new DOMParser().parseFromString(clean, 'text/html');
  const root = frozen.createElement('base');
  root.href = base;
  const policy = frozen.createElement('meta');
  policy.httpEquiv = 'Content-Security-Policy';
  policy.content = "default-src 'none'; style-src 'unsafe-inline' http: https:; img-src data: blob: http: https:; font-src data: http: https:; form-action 'none'";
  frozen.head.prepend(policy, root);
  for (const sheet of styles) {
    const copy = frozen.createElement(sheet.localName);
    if (sheet.localName === 'style') copy.textContent = sheet.textContent;
    else {
      copy.setAttribute('rel', 'stylesheet');
      copy.setAttribute('href', sheet.getAttribute('href') ?? '');
    }
    if (sheet.id) copy.id = sheet.id;
    if (sheet.hasAttribute('media')) copy.setAttribute('media', sheet.getAttribute('media')!);
    frozen.head.append(copy);
  }
  return '<!doctype html>' + frozen.documentElement.outerHTML;
}

function openDesigns() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('oneprd-designs', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('pages');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function designKeys(scope: string, path?: string) {
  const db = await openDesigns();
  const prefix = path ? [scope, path] : [scope];
  const range = IDBKeyRange.bound(prefix, [...prefix, []]);
  const request = db.transaction('pages').objectStore('pages').getAllKeys(range);
  db.close();
  return new Promise<[string, string, number][]>((resolve, reject) => {
    request.onsuccess = () => resolve((request.result as [string, string, number][]).reverse());
    request.onerror = () => reject(request.error);
  });
}

export async function readDesign(scope: string, path: string, created: number) {
  const db = await openDesigns();
  const request = db.transaction('pages').objectStore('pages').get([scope, path, created]);
  db.close();
  return new Promise<Design>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveDesign(scope: string, path: string, draft: Design) {
  const db = await openDesigns();
  const tx = db.transaction('pages', 'readwrite');
  db.close();
  const store = tx.objectStore('pages');
  const key = [scope, path, draft.created];
  return new Promise<void>((resolve, reject) => {
    const request = store.get(key);
    request.onsuccess = () => {
      if ((request.result?.revision ?? 0) !== draft.revision) return tx.abort();
      store.put({ ...draft, revision: draft.revision + 1 }, key);
    };
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error('conflict'));
  });
}
