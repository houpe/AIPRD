import { MousePointer2, PanelRight, X } from 'lucide-react';
import type { Editor } from '@tiptap/core';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { projectRawUrl, writeProjectTextFile } from '../providers/registry';
import { cleanDoc } from './docContent';
import { DocFootnotes, articleTitle, readFootnotes, useDocEditor } from './DocEditor';
import { DocToolbar } from './DocToolbar';
import { oneprdEditorText } from './editor-i18n';
import { buildDocPolishPrompt } from './flow-model';
import { PrototypePane, type Target } from './PrototypePane';
import { useAutosave } from './useAutosave';
import './LinkedDoc.css';
import './PreviewCanvas.css';

const docFile = 'oneprd-doc2.json';
const templateSections = ['页面目标', '交互说明', '业务规则', '异常处理', '验收标准', '其他'];

export type LinkedArticle = { html: string; title: string; page: string };
export type LinkedDocs = ReturnType<typeof useLinkedDocs>;
type PageRef = { path: string; title: string };

function pageTemplate(title: string) {
  const root = document.createElement('div');
  const heading = document.createElement('h1');
  heading.textContent = title;
  const table = document.createElement('table');
  const body = document.createElement('tbody');
  const row = document.createElement('tr');
  for (const label of templateSections) {
    const cell = document.createElement('th');
    const paragraph = document.createElement('p');
    paragraph.textContent = label;
    cell.append(paragraph);
    row.append(cell);
  }
  body.append(row);
  table.append(body);
  root.append(heading, table);
  return root.innerHTML;
}

function templateTable(editor: Editor) {
  let found: { pos: number; size: number; cols: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (found || node.type.name !== 'table' || !node.firstChild) return;
    const labels: string[] = [];
    node.firstChild.forEach(cell => labels.push(cell.textContent.trim()));
    if (labels.length === templateSections.length
      && labels.every((label, index) => label === templateSections[index])) {
      found = { pos, size: node.nodeSize, cols: labels.length };
      return false;
    }
  });
  return found;
}

function firstTable(editor: Editor) {
  let found: { pos: number; size: number; cols: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (found || node.type.name !== 'table' || !node.firstChild) return;
    const cols = node.firstChild.childCount;
    found = { pos, size: node.nodeSize, cols };
    return false;
  });
  return found;
}

function templateTableDom(root: ParentNode) {
  return [...root.querySelectorAll('table')].find(table => {
    const cells = [...(table.rows[0]?.cells ?? [])];
    return cells.length === templateSections.length
      && cells.every((cell, index) => cell.textContent?.trim() === templateSections[index]);
  });
}

function numberDomControls(root: ParentNode) {
  let changed = false;
  let max = 0;
  const used = new Set<number>();
  for (const button of root.querySelectorAll<HTMLButtonElement>('button[data-page][data-anchor]')) {
    let number = Number(button.dataset.number ?? '');
    if (!Number.isInteger(number) || number <= 0 || used.has(number)) {
      number = ++max;
      button.dataset.number = String(number);
      changed = true;
    } else {
      used.add(number);
      max = Math.max(max, number);
    }
  }
  return changed;
}

function blockContent(node: ChildNode): HTMLElement | null {
  if (node.nodeType === Node.ELEMENT_NODE) return node as HTMLElement;
  const text = node.textContent?.trim();
  if (!text) return null;
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  return paragraph;
}

function setCellHtml(cell: HTMLTableCellElement, html: string) {
  const holder = document.createElement('div');
  holder.innerHTML = html;
  if (holder.children.length) cell.append(...holder.childNodes);
  else if (html.trim()) {
    const paragraph = document.createElement('p');
    paragraph.textContent = html.trim();
    cell.append(paragraph);
  } else {
    cell.append(document.createElement('p'));
  }
}

function fillControlCell(cell: HTMLTableCellElement, control: HTMLButtonElement, extra: string) {
  const paragraph = document.createElement('p');
  paragraph.append(control);
  if (extra.trim()) {
    const holder = document.createElement('div');
    holder.innerHTML = extra;
    for (const line of [...holder.children].map(node => node.textContent?.trim()).filter(Boolean) as string[]) {
      paragraph.append(document.createElement('br'), line);
    }
  }
  cell.append(paragraph);
}

/** 老版章节式功能说明迁移成固定六列表格；已是新格式时保持原样，只补控件编号。 */
export function migrateLegacyHtml(raw: string, fallbackTitle = '页面目标'): { html: string; migrated: boolean } {
  const root = document.createElement('div');
  root.innerHTML = cleanDoc(raw);
  const existing = templateTableDom(root);
  if (existing) {
    const changed = numberDomControls(root);
    return { html: changed ? cleanDoc(root.innerHTML) : cleanDoc(raw), migrated: false };
  }
  // 已有表格但表头被改动时保持原样，避免把整张表当成老版章节内容再套一层表格。
  if (root.querySelector('table')) {
    const changed = numberDomControls(root);
    return { html: changed ? cleanDoc(root.innerHTML) : cleanDoc(raw), migrated: false };
  }
  numberDomControls(root);
  const heading = root.querySelector('h1');
  const headingHtml = heading?.outerHTML ?? '';
  const title = heading?.textContent?.trim() || fallbackTitle;
  heading?.remove();
  const rows: { control?: HTMLButtonElement; cells: string[] }[] = [];
  const pending = templateSections.map(() => '');
  let lastRow: { control?: HTMLButtonElement; cells: string[] } | undefined;
  let section = 0;
  for (const child of [...root.childNodes]) {
    const block = blockContent(child);
    if (!block) continue;
    const marker = templateSections.findIndex(label => (block.textContent ?? '').includes(label));
    if (marker >= 0) section = marker;
    const controls = [...block.querySelectorAll<HTMLButtonElement>('button[data-page][data-anchor]')];
    if (!controls.length) {
      if (lastRow) lastRow.cells[section] += block.outerHTML;
      else pending[section] += block.outerHTML;
      continue;
    }
    const clone = block.cloneNode(true) as HTMLElement;
    clone.querySelectorAll('button[data-page][data-anchor]').forEach(button => button.remove());
    const residual = clone.textContent?.trim() || clone.querySelector('img,video') ? clone.outerHTML : '';
    controls.forEach((control, index) => {
      const row = { control, cells: templateSections.map(() => '') };
      if (index === 0) {
        templateSections.forEach((_, cell) => {
          row.cells[cell] = (row.cells[cell] ?? '') + (pending[cell] ?? '');
          pending[cell] = '';
        });
        if (residual) row.cells[section] += residual;
      }
      rows.push(row);
      lastRow = row;
    });
  }
  const result = document.createElement('div');
  if (headingHtml) result.insertAdjacentHTML('beforeend', headingHtml);
  else {
    const titleNode = document.createElement('h1');
    titleNode.textContent = title;
    result.append(titleNode);
  }
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const headRow = document.createElement('tr');
  for (const label of templateSections) {
    const cell = document.createElement('th');
    const paragraph = document.createElement('p');
    paragraph.textContent = label;
    cell.append(paragraph);
    headRow.append(cell);
  }
  head.append(headRow);
  table.append(head);
  const body = document.createElement('tbody');
  if (!rows.length) {
    rows.push({ cells: pending });
  }
  for (const row of rows) {
    const tr = document.createElement('tr');
    row.cells.forEach((html, index) => {
      const cell = document.createElement('td');
      if (index === 0) {
        if (row.control) fillControlCell(cell, row.control, html);
        else setCellHtml(cell, html);
      } else {
        setCellHtml(cell, html);
      }
      tr.append(cell);
    });
    body.append(tr);
  }
  table.append(body);
  result.append(table);
  return { html: cleanDoc(result.innerHTML), migrated: true };
}

export function nextControlNumber(editor: Editor): number {
  let max = 0;
  editor.state.doc.descendants(node => {
    if (node.type.name !== 'control') return;
    const n = Number(String(node.attrs['data-number'] ?? ''));
    if (Number.isInteger(n) && n > max) max = n;
  });
  return max + 1;
}

// 控件编号永远按正文顺序从 1 重排：删掉中间一个后不留空号，老文档也顺带补上。
export function normalizeControlNumbers(editor: Editor): void {
  const updates: { pos: number; number: number }[] = [];
  let count = 0;
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name !== 'control') return;
    count += 1;
    if (String(node.attrs['data-number'] ?? '') !== String(count)) updates.push({ pos, number: count });
  });
  if (!updates.length) return;
  const tr = editor.state.tr;
  for (const { pos, number } of updates) tr.setNodeAttribute(pos, 'data-number', String(number));
  if (!editor.isEditable) tr.setMeta('preventUpdate', true);
  editor.view.dispatch(tr);
}

export type ControlPinCell = { title: string; text: string };

export type ControlPin = {
  number: number;
  anchor: string;
  label: string;
  /** What the control's row says in its other columns, in table order. Only read from a saved article. */
  cells?: ControlPinCell[];
};

/** One control chip is worth a pin only when it names this page, an element and a positive number. */
function controlPin(page: string, dataPage: unknown, anchor: unknown, number: unknown, label: unknown): ControlPin | null {
  if (String(dataPage ?? '') !== page) return null;
  const pinAnchor = String(anchor ?? '');
  const pinNumber = Number(String(number ?? ''));
  if (!pinAnchor || !Number.isInteger(pinNumber) || pinNumber <= 0) return null;
  return { number: pinNumber, anchor: pinAnchor, label: String(label ?? '') };
}

const byNumber = (a: ControlPin, b: ControlPin) => a.number - b.number;

export function controlPins(editor: Editor, page: string): ControlPin[] {
  const pins: ControlPin[] = [];
  editor.state.doc.descendants(node => {
    if (node.type.name !== 'control') return;
    const pin = controlPin(page, node.attrs['data-page'], node.attrs['data-anchor'], node.attrs['data-number'], node.attrs.label);
    if (pin) pins.push(pin);
  });
  return pins.sort(byNumber);
}

/** A table cell's text, one line per block, so a list stays a list. */
function cellLines(cell: Element): string {
  const blocks = Array.from(cell.querySelectorAll(':scope > p, :scope > ul > li, :scope > ol > li, :scope > div'));
  return (blocks.length > 0 ? blocks : [cell])
    .map((block) => (block.textContent ?? '').replace(/\s+/gu, ' ').trim())
    .filter(Boolean)
    .join('\n');
}

/** The control's row beyond the 页面目标 cell, each column named after the table's header row. */
function controlCells(button: Element): ControlPinCell[] {
  const row = button.closest('tr');
  if (!row) return [];
  const header = button.closest('table')?.querySelector('tr');
  const cells: ControlPinCell[] = [];
  Array.from(row.children).forEach((cell, index) => {
    if (cell.querySelector('button[data-page][data-anchor]')) return;
    const text = cellLines(cell);
    if (!text) return;
    const title = (header?.children[index]?.textContent ?? '').trim() || templateSections[index] || `第 ${index + 1} 列`;
    cells.push({ title, text });
  });
  return cells;
}

/**
 * The pins of a saved article. PRD 预览 (and the shared page built from it)
 * shows the page's 功能说明 as read-only HTML with no editor around, and must
 * still number the same prototype elements the document view numbers. Each pin
 * carries its row's other columns, so a reader can read what a numbered element
 * does without leaving the prototype.
 */
export function controlPinsFromHtml(html: string, page: string): ControlPin[] {
  const pins: ControlPin[] = [];
  // Parsed inertly: nothing in a saved article runs, and none of its resources load.
  new DOMParser().parseFromString(html, 'text/html').querySelectorAll('button[data-page][data-anchor]').forEach((node) => {
    const pin = controlPin(
      page,
      node.getAttribute('data-page'),
      node.getAttribute('data-anchor'),
      node.getAttribute('data-number'),
      node.textContent,
    );
    if (pin) pins.push({ ...pin, cells: controlCells(node) });
  });
  return pins.sort(byNumber);
}

type ControlTarget = { page: string; anchor: string; number?: number };

function controlPosition(editor: Editor, target: ControlTarget): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found >= 0 || node.type.name !== 'control') return;
    if (String(node.attrs['data-page'] ?? '') !== target.page) return;
    const number = Number(String(node.attrs['data-number'] ?? ''));
    const anchor = String(node.attrs['data-anchor'] ?? '');
    if (target.number !== undefined) {
      if (number !== target.number) return;
    } else if (anchor !== target.anchor) return;
    found = pos;
    return false;
  });
  return found;
}

export function updateControlLabel(editor: Editor, target: ControlTarget, label: string): boolean {
  const pos = controlPosition(editor, target);
  if (pos < 0 || !editor.isEditable) return false;
  editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'label', label));
  return true;
}

export function rebindControl(editor: Editor, target: ControlTarget, item: { anchor: string; label: string }): boolean {
  const pos = controlPosition(editor, target);
  if (pos < 0 || !editor.isEditable) return false;
  const tr = editor.state.tr.setNodeAttribute(pos, 'data-anchor', item.anchor);
  tr.setNodeAttribute(pos, 'label', item.label);
  editor.view.dispatch(tr);
  return true;
}

export function insertControl(editor: Editor, page: string, item: { anchor: string; label: string }) {
  const number = nextControlNumber(editor);
  let table = templateTable(editor);
  if (!table) {
    const migrated = migrateLegacyHtml(editor.getHTML(), page);
    if (migrated.migrated) {
      editor.commands.setContent(migrated.html, { emitUpdate: false });
      table = templateTable(editor);
    }
  }
  if (!table) table = firstTable(editor);
  const { tableRow, tableCell, paragraph, control } = editor.schema.nodes;
  if (table && tableRow && tableCell && paragraph && control) {
    const cells = Array.from({ length: Math.max(1, table.cols) }, (_, index) => tableCell.create(null,
      paragraph.create(null, index === 0 ? control.create({
        'data-page': page, 'data-anchor': item.anchor, 'data-number': String(number), label: item.label,
      }) : null)));
    editor.view.dispatch(editor.state.tr.insert(table.pos + table.size - 1, tableRow.create(null, cells)));
    editor.commands.focus();
    return;
  }
  editor.chain().focus().insertContent([
    { type: 'control', attrs: { 'data-page': page, 'data-anchor': item.anchor, 'data-number': String(number), label: item.label } },
    { type: 'text', text: ' ' },
  ]).run();
}

/** 老项目没有 articlePages：从正文里第一个控件的 data-page 推出它属于哪个页面。 */
function pageOf(html: string): string {
  const node = document.createElement('div');
  node.innerHTML = html;
  return node.querySelector('[data-page]')?.getAttribute('data-page')?.trim() ?? '';
}

async function readLinkedDocsData(url: string, signal?: AbortSignal): Promise<{
  articles: LinkedArticle[];
  original: LinkedArticle[];
  migrated: boolean;
}> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (response.status === 404) return { articles: [], original: [], migrated: false };
  if (!response.ok) throw new Error();
  const data = await response.json();
  // 兼容老格式：{ html } 或只有 { articles }，没有 articlePages。
  const raws: unknown = Array.isArray(data?.articles) ? data.articles
    : typeof data?.html === 'string' ? [data.html] : null;
  if (!Array.isArray(raws) || !raws.every((html: unknown) => typeof html === 'string')) throw new Error();
  const explicit = Array.isArray(data?.articlePages) && data.articlePages.length === raws.length
    && data.articlePages.every((page: unknown) => typeof page === 'string');
  const pages: string[] = explicit ? data.articlePages : raws.map((raw: string) => pageOf(raw));
  const seen = new Set<string>();
  const articles: LinkedArticle[] = [];
  const original: LinkedArticle[] = [];
  let migrated = false;
  raws.forEach((raw: string, index: number) => {
    const page = pages[index] as string;
    // 老格式可能多篇指向同一页或没有页面，全部保留，免得下次保存把内容写丢。
    if (explicit && seen.has(page)) return;
    seen.add(page);
    const html = cleanDoc(raw);
    const legacy = migrateLegacyHtml(html, page || '页面目标');
    if (legacy.migrated) migrated = true;
    const title = articleTitle(html, page || '未命名文档');
    original.push({ html, title, page });
    articles.push({ html: legacy.html, title: articleTitle(legacy.html, title), page });
  });
  return { articles, original, migrated };
}

export async function readLinkedDocs(url: string, signal?: AbortSignal): Promise<LinkedArticle[]> {
  return (await readLinkedDocsData(url, signal)).articles;
}

export function useLinkedDocs(projectId: string, readOnly = false, reload = 0) {
  const { workspaceContext } = useProjectCollabContext();
  const url = projectRawUrl(projectId, docFile, workspaceContext);
  const [articles, setArticles] = useState<LinkedArticle[]>();
  const [saved, setSaved] = useState<LinkedArticle[]>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const writable = !readOnly && saved !== undefined;
  const dirty = !readOnly && !!articles && !!saved && articles !== saved;
  const { saving, flush, notice } = useAutosave(docFile, articles, dirty, save);

  // 本地每次改动/落盘递增的序号。磁盘拉取期间只要本地又动过，读回来的旧稿一律不能回灌，
  // 否则刚插入的控件会被 setContent 冲掉，并触发下一轮自动保存把旧稿写回文件。
  const localVersion = useRef(0);
  const live = useRef({ dirty, saving });
  live.current = { dirty, saving };
  const pendingReload = useRef(false);
  const [deferredReload, setDeferredReload] = useState(0);

  // 磁盘读取只由「初次加载 / 项目或文档地址变化 / 外部 reload / 手动重试 / 补同步」触发。
  // 本地编辑与自动保存本身不触发重读（dirty/saving 刻意不进依赖数组），仅在此刻正忙时挂起。
  useEffect(() => {
    if (live.current.dirty || live.current.saving) {
      pendingReload.current = true;
      return undefined;
    }
    const controller = new AbortController();
    const startVersion = localVersion.current;
    setError('');
    void readLinkedDocsData(url, controller.signal).then(({ articles: items }) => {
      if (controller.signal.aborted || localVersion.current !== startVersion) return;
      setArticles(items);
      setSaved(items);
    }).catch(() => {
      if (!controller.signal.aborted) setError('读取失败，请重新打开文档');
    });
    return () => controller.abort();
  }, [url, reload, attempt, deferredReload]);

  // 忙碌期间积压的外部 reload，等保存收尾（dirty 与 saving 都落回 false）后补做一次。
  useEffect(() => {
    if (dirty || saving || !pendingReload.current) return;
    pendingReload.current = false;
    setDeferredReload(value => value + 1);
  }, [dirty, saving]);

  async function save(value?: LinkedArticle[]) {
    if (!value || readOnly) return false;
    localVersion.current += 1;
    const clean = value.map(item => {
      const html = cleanDoc(item.html);
      return { ...item, html, title: articleTitle(html, item.title) };
    });
    const ok = await writeProjectTextFile(projectId, docFile, JSON.stringify({
      articles: clean.map(item => item.html),
      articlePages: clean.map(item => item.page),
    }), undefined, workspaceContext);
    if (!ok) {
      setError('保存失败');
      return false;
    }
    setError('');
    setSaved(clean);
    setArticles(current => current === value ? clean : current);
    return true;
  }

  const edit = useCallback((page: string, title: string, html: string) => {
    localVersion.current += 1;
    setError('');
    setArticles(current => {
      if (!current) return current;
      if (current.some(item => item.page === page)) {
        return current.map(item => item.page === page ? { html, title, page } : item);
      }
      return [...current, { html, title, page }];
    });
  }, []);

  const remove = useCallback((page: string) => {
    localVersion.current += 1;
    setError('');
    setArticles(current => current?.filter(item => item.page !== page));
  }, []);

  const relink = useCallback((page: string, nextPage: string) => {
    if (!writable || !articles?.some(item => item.page === page)) return false;
    if (articles.some(item => item.page === nextPage)) {
      setError('该页面已经有功能说明');
      return false;
    }
    localVersion.current += 1;
    setError('');
    setArticles(current => current?.map(item => item.page === page ? { ...item, page: nextPage } : item));
    return true;
  }, [articles, writable]);

  const retry = useCallback(() => {
    if (saved === undefined) setAttempt(count => count + 1);
    else void flush();
  }, [flush, saved]);

  return {
    articles,
    saved,
    error,
    writable,
    dirty,
    saving,
    notice,
    loading: articles === undefined && !error,
    flush,
    edit,
    remove,
    relink,
    retry,
  };
}

export function LinkedDoc({ projectId, page, orphan, notes, available, book, projectName, onBack, onReload, onOpenNav,
  onSwitchPage, onSend, onRelink, onRemoved, children }: {
  projectId: string;
  page: PageRef & { prd?: import('@open-design/contracts/studio').ProjectPrd | null };
  orphan?: boolean;
  notes?: boolean;
  available: PageRef[];
  book: LinkedDocs;
  projectName?: string;
  onBack?: () => void;
  onReload?: () => void;
  onOpenNav?: () => void;
  onSwitchPage?: (path: string) => void;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
  onRelink?: (page: string) => void;
  onRemoved?: () => void;
  children?: ReactNode;
}) {
  const { locale } = useI18n();
  const text = oneprdEditorText(locale);
  const article = book.articles?.find(item => item.page === page.path);
  const title = article?.title || page.title;
  const [preview, setPreview] = useState(true);
  const [zoom, setZoom] = useState(100);
  const [wide, setWide] = useState(false);
  const [picking, setPicking] = useState(false);
  const [rebinding, setRebinding] = useState('');
  const [controlEdit, setControlEdit] = useState<{ number: number; anchor: string; label: string; left: number; top: number }>();
  const [labelDraft, setLabelDraft] = useState('');
  const [pins, setPins] = useState<{ number: number; anchor: string; label: string }[]>([]);
  const [relinkPage, setRelinkPage] = useState('');
  const [target, setTarget] = useState<Target>({ path: page.path, anchor: '', label: '' });
  const [device, setDevice] = useState<'mobile' | 'desktop'>('mobile');
  const manualDeviceRef = useRef(false);
  const [protoRatio, setProtoRatio] = useState<number | null>(null);
  const [compactWidth, setCompactWidth] = useState(400);
  const pageRef = useRef(page);
  const change = useRef(book.edit);
  const asideRef = useRef<HTMLElement>(null);
  const editPanel = useRef<HTMLFormElement>(null);
  pageRef.current = page;
  change.current = book.edit;
  const writable = book.writable;
  const editing = writable;
  const choices = available.filter(item => !orphan || item.path === page.path
    || !book.articles?.some(entry => entry.page === item.path));
  const { editor, footnotes, paper } = useDocEditor({
    projectId,
    initial: article?.html || pageTemplate(page.title),
    docKey: page.path,
    editable: editing,
    onChange: html => {
      const nextTitle = articleTitle(html, pageRef.current.title);
      change.current(pageRef.current.path, nextTitle, html);
    },
  });

  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(editing, false);
  }, [editor, editing]);

  useEffect(() => {
    manualDeviceRef.current = false;
    setDevice('mobile');
    setProtoRatio(null);
    setPicking(false);
    setRebinding('');
    setControlEdit(undefined);
  }, [page.path]);

  useEffect(() => {
    if (device !== 'mobile' || protoRatio != null) return;
    const aside = asideRef.current;
    const caption = aside?.querySelector<HTMLElement>('.linked-caption');
    if (!aside || !caption) return;
    const measure = () => {
      const stageHeight = aside.clientHeight - caption.offsetHeight - 18;
      if (stageHeight <= 0) return;
      const frameWidth = Math.min(390, stageHeight * 390 / 844);
      setCompactWidth(Math.round(Math.max(300, Math.min(440, frameWidth + 52))));
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(aside);
    observer?.observe(caption);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [device, protoRatio, preview, orphan]);

  useEffect(() => {
    if (!controlEdit) return undefined;
    const close = (event: PointerEvent) => {
      if (rebinding) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target && editPanel.current?.contains(target)) return;
      if (target?.closest('button[data-page][data-anchor]')) return;
      setControlEdit(undefined);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [controlEdit, rebinding]);

  useEffect(() => {
    if (!controlEdit && !picking && !rebinding) return undefined;
    const close = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setPicking(false);
      setRebinding('');
      setControlEdit(undefined);
    };
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [controlEdit, picking, rebinding]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return undefined;
    normalizeControlNumbers(editor);
    const sync = () => {
      const next = controlPins(editor, page.path);
      setPins(prev => JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
    };
    sync();
    editor.on('update', sync);
    return () => { editor.off('update', sync); };
  }, [editor, page.path, editing, article?.html]);

  const pinAnchors = useMemo(() => pins.map(pin => pin.anchor), [pins]);
  const polish = onSend && editor && !editor.isDestroyed ? () => onSend(buildDocPolishPrompt({
    projectName,
    page: page.path,
    title,
    html: editor.getHTML(),
    prd: page.prd,
  }), false) : undefined;

  function relinkCurrent() {
    if (!relinkPage || !book.relink(page.path, relinkPage)) return;
    setRelinkPage('');
    onRelink?.(relinkPage);
  }

  function openControl(button: HTMLButtonElement) {
    if (!editing) return;
    const anchor = button.dataset.anchor ?? '';
    const number = Number(button.dataset.number ?? '');
    const body = button.closest<HTMLElement>('.linked-body');
    if (!anchor || !Number.isInteger(number) || !body) return;
    const label = (button.textContent ?? '').trim();
    const chip = button.getBoundingClientRect();
    const box = body.getBoundingClientRect();
    const width = Math.min(320, Math.max(220, box.width - 16));
    const left = Math.min(Math.max(chip.left - box.left, 8), Math.max(8, box.width - width - 8));
    const top = Math.min(Math.max(chip.bottom - box.top + 8, 8), Math.max(8, box.height - 164));
    setControlEdit({ number, anchor, label, left, top });
    setLabelDraft(label);
    setPicking(false);
    setRebinding('');
  }

  function saveControlLabel(event: React.FormEvent) {
    event.preventDefault();
    if (!controlEdit || !editor || editor.isDestroyed) return;
    const label = labelDraft.trim();
    if (!label) return;
    const key = { page: page.path, anchor: controlEdit.anchor, number: controlEdit.number };
    if (!updateControlLabel(editor, key, label)) return;
    if (target.anchor === controlEdit.anchor) setTarget({ path: page.path, anchor: controlEdit.anchor, label });
    setControlEdit(undefined);
    setLabelDraft('');
  }

  function startRebind() {
    if (!controlEdit) return;
    setPreview(true);
    setPicking(false);
    setRebinding(controlEdit.anchor);
    setTarget({ path: page.path, anchor: controlEdit.anchor, label: controlEdit.label });
  }

  function startResize(event: React.PointerEvent) {
    if (event.button !== 0) return;
    event.preventDefault();
    const startX = event.clientX;
    const aside = asideRef.current;
    const container = aside?.parentElement?.clientWidth ?? 1200;
    const startWidth = aside?.offsetWidth ?? container * 0.5;
    const max = Math.max(300, container - 280);
    const move = (next: PointerEvent) => {
      const width = Math.min(Math.max(startWidth + startX - next.clientX, 300), max);
      setProtoRatio(width / container);
    };
    const stop = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', stop);
      document.body.style.removeProperty('cursor');
      document.body.style.removeProperty('user-select');
    };
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', stop);
  }

  function resizeKey(event: React.KeyboardEvent) {
    const delta = event.key === 'ArrowLeft' ? 24 : event.key === 'ArrowRight' ? -24 : 0;
    if (!delta) return;
    event.preventDefault();
    const container = asideRef.current?.parentElement?.clientWidth ?? 1200;
    const current = asideRef.current?.offsetWidth ?? container * 0.5;
    const max = Math.max(300, container - 280);
    setProtoRatio(Math.min(Math.max(current + delta, 300), max) / container);
  }

  const failNotice = !!book.notice && !book.notice.ok;
  const status = book.saving ? text.saving
    : book.error ? (failNotice ? text.autoSaveFailed : book.error)
    : book.loading ? '读取中…' : !writable ? '只读'
    : failNotice ? text.autoSaveFailed : book.notice?.ok ? text.autoSaved : book.dirty ? text.dirty : '';
  const saveState = book.saving || book.loading ? ''
    : failNotice || book.error ? 'is-error'
    : book.notice?.ok ? 'is-ok' : '';
  const pickMode = rebinding ? 'rebind' : picking ? 'insert' : '';
  const protoWidth = protoRatio != null ? (protoRatio * 100).toFixed(2) + '%'
    : device === 'mobile' ? compactWidth + 'px' : undefined;
  return <section className="linked-doc" aria-label={page.title + ' · 功能说明'}>
    <header className="doc-head">
      <div className="doc-head__lead">
        {onOpenNav && <button type="button" className="oneprd-icon od-tooltip" aria-label="文档目录" title="文档目录"
          data-tooltip="文档目录" data-tooltip-placement="bottom" onClick={onOpenNav}><Icon name="panel-left" size={16} /></button>}
        {onBack && <button type="button" className="oneprd-icon od-tooltip" aria-label="返回" title="返回"
          data-tooltip="返回" data-tooltip-placement="bottom" onClick={onBack}><Icon name="arrow-left" size={15} /></button>}
        {projectName && <span className="doc-head__crumb" title={projectName + ' · PRD 文档'}>{projectName} · PRD 文档</span>}
        {onSwitchPage && !orphan && available.length > 1 ? (
          <select className="oneprd-button doc-title-select" aria-label="切换页面" title="切换页面"
            value={page.path} onChange={event => onSwitchPage(event.target.value)}>
            {available.map(item => <option key={item.path} value={item.path}>{item.title}</option>)}
          </select>
        ) : (
          <strong className="linked-title" title={title}>{title}</strong>
        )}
        {orphan && <span className="linked-orphan-badge">已解绑页面</span>}
        {status && <small className={saveState ? 'doc-save-status ' + saveState : 'doc-save-status'}
          role={saveState === 'is-error' ? 'alert' : 'status'}>{status}</small>}
        {book.error && <button type="button" className="oneprd-link" onClick={book.retry}>重试</button>}
      </div>
      <div className="doc-head__tools">
        {editor && !editor.isDestroyed && <DocToolbar key={page.path} inline editor={editor} projectId={projectId}
          editing={editing} title={title} wide={wide} onWide={() => setWide(!wide)}
          zoom={zoom} onZoom={setZoom} onSend={onSend} onPolish={polish} />}
      </div>
      {!orphan && <div className="linked-controls doc-head__actions">
        {editing && <button type="button" className="oneprd-button" title="在右侧点选控件，插入正文光标处"
          aria-pressed={!!pickMode} onClick={() => {
            setPreview(true);
            if (pickMode) { setPicking(false); setRebinding(''); return; }
            setControlEdit(undefined);
            setPicking(true);
          }}><MousePointer2 size={14} />{pickMode ? '取消点选' : '插入控件'}</button>}
        <button type="button" className="oneprd-icon" title={preview ? '收起原型' : '显示原型'} aria-label="原型预览"
          aria-pressed={preview} onClick={() => { setPreview(!preview); setPicking(false); setRebinding(''); }}><PanelRight size={16} /></button>
      </div>}
      {onReload && <button type="button" className="oneprd-icon od-tooltip" aria-label="重新加载" title="重新加载"
        data-tooltip="重新加载" data-tooltip-placement="bottom" onClick={onReload}><Icon name="reload" size={14} /></button>}
    </header>
    {orphan && <div className="linked-orphan" role="region" aria-label="重新关联页面">
      <span>原关联页面已移除</span>
      <select className="oneprd-button" aria-label="重新关联页面" value={relinkPage} onChange={event => setRelinkPage(event.target.value)}>
        <option value="">选择页面</option>
        {choices.map(item => <option key={item.path} value={item.path}>{item.title}</option>)}
      </select>
      <button type="button" className="oneprd-button oneprd-button--primary" disabled={!relinkPage || book.saving} onClick={relinkCurrent}>重新关联</button>
      <button type="button" className="oneprd-button" disabled={!writable || book.saving}
        onClick={() => { book.remove(page.path); onRemoved?.(); }}>移除文档</button>
    </div>}
    <div className="linked-body" data-device={device}
      style={protoWidth ? { '--proto-width': protoWidth } as React.CSSProperties : undefined}>
      <div className={wide ? 'linked-paper is-wide' : 'linked-paper'} style={{ '--doc-zoom': zoom / 100 } as React.CSSProperties}>
        {notes && <details className="linked-notes">
          <summary>来自需求标注</summary>
          <div className="linked-notes__body">{children}</div>
        </details>}
        <div ref={paper} onClick={event => {
          const chip = (event.target as Element).closest<HTMLButtonElement>('button[data-page][data-anchor]');
          if (!chip || !chip.dataset.page || !chip.dataset.anchor || chip.dataset.page !== page.path) return;
          setPicking(false);
          setRebinding('');
          setPreview(true);
          setTarget({ path: page.path, anchor: chip.dataset.anchor, label: chip.innerText || chip.textContent || chip.dataset.anchor });
          openControl(chip);
        }} />
        <DocFootnotes footnotes={footnotes} />
      </div>
      {controlEdit && editing && <form ref={editPanel} className="doc-control-edit"
        style={{ left: controlEdit.left, top: controlEdit.top }} onSubmit={saveControlLabel}>
        <div className="doc-control-edit__head">
          <strong>要素 #{controlEdit.number}</strong>
          <button type="button" className="oneprd-icon" aria-label="关闭要素设置" title="关闭要素设置"
            onClick={() => { setRebinding(''); setControlEdit(undefined); }}><X size={14} /></button>
        </div>
        {rebinding ? <>
          <p className="doc-control-edit__hint">请在右侧原型中点选要重新绑定的新要素。</p>
          <div className="doc-control-edit__actions">
            <button type="button" className="oneprd-button" onClick={() => setRebinding('')}>取消重绑</button>
          </div>
        </> : <>
          <label className="doc-control-edit__field">
            <span>显示文案</span>
            <input className="oneprd-input" aria-label="编辑要素显示文案" value={labelDraft}
              onChange={event => setLabelDraft(event.target.value)} autoFocus />
          </label>
          <p className="doc-control-edit__hint">只修改显示文案，绑定的页面要素保持不变。</p>
          <div className="doc-control-edit__actions">
            <button type="button" className="oneprd-button" title="重新选择右侧原型中绑定的要素"
              onClick={startRebind}>重新绑定</button>
            <button type="submit" className="oneprd-button oneprd-button--primary"
              disabled={!labelDraft.trim()}>保存文案</button>
          </div>
        </>}
      </form>}
      {!orphan && preview && <div className="linked-splitter" role="separator" aria-orientation="vertical"
        aria-label="调整原型宽度" aria-valuemin={0} aria-valuemax={100}
        aria-valuenow={protoRatio == null ? undefined : Math.round(protoRatio * 100)}
        aria-valuetext={protoRatio == null ? (device === 'mobile' ? '手机紧凑宽度' : '默认宽度') : Math.round(protoRatio * 100) + '%'}
        tabIndex={0} onPointerDown={startResize} onKeyDown={resizeKey} />}
      {!orphan && preview && <aside ref={asideRef}>
        <div className="linked-caption">
          <span>{rebinding ? '点击右侧要素，重新绑定' : picking ? '点击下方控件，插入正文' : target.label ? '已关联 · ' + target.label : '页面原型 · ' + page.title}</span>
          <div className="pvc-segment" role="group" aria-label="原型视图">
            {(['mobile', 'desktop'] as const).map(mode => {
              const active = device === mode;
              return <button key={mode} type="button" aria-pressed={active} className={active ? 'is-active' : ''}
                onClick={() => { manualDeviceRef.current = true; setDevice(mode); }}>{mode === 'mobile' ? '手机' : '桌面'}</button>;
            })}
          </div>
          <button type="button" className="oneprd-icon" aria-label="关闭页面原型" title="关闭页面原型"
            onClick={() => { setPreview(false); setPicking(false); setRebinding(''); }}><X size={14} /></button>
        </div>
        <PrototypePane key={page.path} projectId={projectId} target={target.path ? target : { ...target, path: page.path }}
          device={device} onDeviceDetect={next => { if (!manualDeviceRef.current) setDevice(next); }}
          pins={pinAnchors} docBadges={pins} onPinSelect={anchor => {
            setPicking(false);
            setRebinding('');
            setControlEdit(undefined);
            setPreview(true);
            const pin = pins.find(item => item.anchor === anchor);
            setTarget({ path: page.path, anchor, label: pin?.label ?? '' });
            const chip = Array.from(paper.current?.querySelectorAll<HTMLElement>('button[data-page][data-anchor]') ?? [])
              .find(node => node.dataset.page === page.path && node.dataset.anchor === anchor);
            chip?.scrollIntoView?.({ block: 'nearest' });
          }}
          picking={(!!picking || !!rebinding) && editing} highlight={target.anchor} onEdit={item => {
            setPicking(false);
            if (!item || !editing || !editor) {
              if (!item) setRebinding('');
              return;
            }
            const label = item.rect?.label || '页面控件';
            if (rebinding) {
              const current = controlEdit;
              if (current) {
                const key = { page: page.path, anchor: current.anchor, number: current.number };
                if (rebindControl(editor, key, { anchor: item.anchor, label })) {
                  setTarget({ path: page.path, anchor: item.anchor, label });
                }
              }
              setRebinding('');
              setControlEdit(undefined);
              setLabelDraft('');
              return;
            }
            insertControl(editor, page.path, { anchor: item.anchor, label });
            setTarget({ path: page.path, anchor: item.anchor, label });
          }} />
      </aside>}
    </div>
  </section>;
}
