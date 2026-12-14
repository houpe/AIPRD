// 页面目录的纯逻辑：分组、排序和「打开哪一版」都由这里决定。
// 分组和顺序只是展示层（原生文件操作仍然是唯一写入途径），按项目存本地。
export interface PageDoc {
  path: string;
  title: string;
  mtime: number;
}

/** 目录面板只需要文件列表里这几个字段，ProjectFile 结构上兼容。 */
export interface PageFile {
  name: string;
  path?: string;
  kind?: string;
  mtime?: number;
}

export interface PageFolder {
  id: string;
  name: string;
}

export interface PageMeta {
  order: string[];
  folders: PageFolder[];
  folderOf: Record<string, string>;
}

export interface FrozenPageRef {
  path: string;
  versionId: string;
  title: string;
}

export interface PageDelivery {
  id: string;
  name: string;
  createdAt: number;
  pages: FrozenPageRef[];
}

export interface PageIteration {
  id: string;
  name: string;
  createdAt: number;
  pages: FrozenPageRef[];
}

export interface PageGroup {
  folder: PageFolder | null;
  pages: PageDoc[];
}

export type PageOpenPlan =
  | { kind: 'latest'; path: string }
  | { kind: 'frozen'; path: string; versionId: string; url: string }
  | { kind: 'blocked'; path: string };

const STORAGE_PREFIX = 'open-design:oneprd-pages:v1';

export const emptyPageMeta = (): PageMeta => ({ order: [], folders: [], folderOf: {} });

const isHtmlPath = (path: string): boolean => /\.html?$/iu.test(path);

const pageTitle = (path: string): string => {
  const name = path.split('/').pop() || path;
  return name.replace(/\.html?$/iu, '') || name;
};

export function htmlPageDocs(files: PageFile[]): PageDoc[] {
  const docs: PageDoc[] = [];
  for (const file of files) {
    const path = file.path || file.name;
    if (!isHtmlPath(path)) continue;
    docs.push({ path, title: pageTitle(path), mtime: file.mtime ?? 0 });
  }
  return docs;
}

export function sortPages(pages: PageDoc[], meta: PageMeta): PageDoc[] {
  const rank = new Map(meta.order.map((path, index) => [path, index]));
  return [...pages].sort((left, right) => {
    const a = rank.get(left.path);
    const b = rank.get(right.path);
    if (a === undefined && b === undefined) return 0;
    if (a === undefined) return 1;
    if (b === undefined) return -1;
    return a - b;
  });
}

export function groupPages(pages: PageDoc[], meta: PageMeta, query: string): PageGroup[] {
  const needle = query.trim().toLowerCase();
  const match = (page: PageDoc) => !needle || page.title.toLowerCase().includes(needle);
  const loose: PageDoc[] = [];
  const buckets = new Map<string, PageDoc[]>(meta.folders.map((folder) => [folder.id, []]));
  for (const page of sortPages(pages, meta)) {
    if (!match(page)) continue;
    const bucket = buckets.get(meta.folderOf[page.path] ?? '');
    (bucket ?? loose).push(page);
  }
  const groups: PageGroup[] = [{ folder: null, pages: loose }];
  for (const folder of meta.folders) groups.push({ folder, pages: buckets.get(folder.id) ?? [] });
  return needle ? groups.filter((group) => group.pages.length > 0) : groups;
}

/** 把已知顺序收敛到当前文件集合，未知页面按传入顺序追加。 */
export function normalizeOrder(ids: string[], order: string[]): string[] {
  const present = new Set(ids);
  const kept = order.filter((id) => present.has(id));
  const seen = new Set(kept);
  for (const id of ids) {
    if (seen.has(id)) continue;
    seen.add(id);
    kept.push(id);
  }
  return kept;
}

export function movePage(meta: PageMeta, ids: string[], pageId: string, delta: number): PageMeta {
  const order = normalizeOrder(ids, [...meta.order]);
  const from = order.indexOf(pageId);
  if (from < 0) return meta;
  const to = from + delta;
  if (to < 0 || to >= order.length) return meta;
  order.splice(from, 1);
  order.splice(to, 0, pageId);
  return { ...meta, order };
}

export function assignFolder(meta: PageMeta, pageId: string, folderId: string | null): PageMeta {
  const folderOf = { ...meta.folderOf };
  if (folderId) folderOf[pageId] = folderId;
  else delete folderOf[pageId];
  return { ...meta, folderOf };
}

export function addFolder(meta: PageMeta, name: string, id: string): PageMeta {
  const trimmed = name.trim();
  if (!trimmed || !id) return meta;
  if (meta.folders.some((folder) => folder.name === trimmed)) return meta;
  return { ...meta, folders: [...meta.folders, { id, name: trimmed }] };
}

export function parsePageMeta(raw: string | null): PageMeta {
  if (!raw) return emptyPageMeta();
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyPageMeta();
  }
  if (!data || typeof data !== 'object') return emptyPageMeta();
  const record = data as Record<string, unknown>;
  const folders: PageFolder[] = [];
  if (Array.isArray(record.folders)) {
    for (const entry of record.folders) {
      if (!entry || typeof entry !== 'object') continue;
      const { id, name } = entry as Record<string, unknown>;
      if (typeof id === 'string' && id && typeof name === 'string') folders.push({ id, name });
    }
  }
  const known = new Set(folders.map((folder) => folder.id));
  const folderOf: Record<string, string> = {};
  if (record.folderOf && typeof record.folderOf === 'object') {
    for (const [page, folder] of Object.entries(record.folderOf as Record<string, unknown>)) {
      if (typeof folder === 'string' && known.has(folder)) folderOf[page] = folder;
    }
  }
  const order = Array.isArray(record.order)
    ? record.order.filter((id): id is string => typeof id === 'string')
    : [];
  return { order, folders, folderOf };
}

export const serializePageMeta = (meta: PageMeta): string => JSON.stringify(meta);

export const pageStorageKey = (projectId: string): string => `${STORAGE_PREFIX}:${projectId}`;

const pageStorage = (): Storage | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

export function readPageMeta(projectId: string): PageMeta {
  return parsePageMeta(pageStorage()?.getItem(pageStorageKey(projectId)) ?? null);
}

export function writePageMeta(projectId: string, meta: PageMeta): void {
  pageStorage()?.setItem(pageStorageKey(projectId), serializePageMeta(meta));
}

export function deliveriesToIterations(deliveries: PageDelivery[]): PageIteration[] {
  return deliveries.map((delivery) => ({
    id: delivery.id,
    name: delivery.name,
    createdAt: delivery.createdAt,
    pages: delivery.pages,
  }));
}

/**
 * 冻结页只能按交付文档里的页号打开：原文件改名/删除后按 path+version 取页会丢，
 * 交付文档是那次冻结的完整快照。
 */
export function deliveryReviewUrl(projectId: string, deliveryId: string, pageNumber: number): string {
  return `/api/projects/${encodeURIComponent(projectId)}/oneprd/deliveries/${encodeURIComponent(deliveryId)}/review.html#page=${pageNumber}`;
}

/**
 * 冻结版本缺 versionId 或缺页号时只能拒绝打开：回落到最新文件等于篡改了那次交付。
 */
export function planPageOpen(
  projectId: string,
  target: { path: string; versionId?: string; pageNumber?: number },
  frozen: { deliveryId: string } | null,
): PageOpenPlan {
  if (!frozen) return { kind: 'latest', path: target.path };
  const versionId = (target.versionId ?? '').trim();
  const pageNumber = Math.floor(target.pageNumber ?? 0);
  if (!versionId || pageNumber < 1) return { kind: 'blocked', path: target.path };
  return {
    kind: 'frozen',
    path: target.path,
    versionId,
    url: deliveryReviewUrl(projectId, frozen.deliveryId, pageNumber),
  };
}
