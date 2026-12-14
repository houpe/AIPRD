import type { Bundle, DesignItem, LocalDesign } from './types';

export type Folder = { id: string; name: string };
export type PageMeta = { order: string[]; folders: Folder[]; folderOf: Record<string, string> };
export type PageRef = { id: string; title: string; version: number };
export type Iteration = {
  id: string;
  name: string;
  at: number;
  pages: PageRef[];
  issues: string[];
};
export type Library = { meta: PageMeta; iterations: Iteration[] };
export type PageGroup = { folder: Folder | null; pages: DesignItem[] };

export const emptyLibrary: Library = {
  meta: { order: [], folders: [], folderOf: {} },
  iterations: [],
};

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

// 本地元数据是缓存，任何破损都回落到空库，不阻断工作台。
export function parseLibrary(raw: string | null): Library {
  if (!raw) return emptyLibrary;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return emptyLibrary;
  }
  return parseLibraryValue(data);
}

export function parseLibraryValue(data: unknown): Library {
  if (!data || typeof data !== 'object') return emptyLibrary;
  const root = data as { meta?: unknown; iterations?: unknown };
  const metaRaw = (root.meta ?? {}) as { order?: unknown; folders?: unknown; folderOf?: unknown };

  const order = Array.isArray(metaRaw.order) ? metaRaw.order.filter(isText) : [];
  const folders = Array.isArray(metaRaw.folders)
    ? metaRaw.folders.filter(
        (f): f is Folder =>
          !!f && typeof f === 'object' && isText((f as Folder).id) && isText((f as Folder).name),
      )
    : [];
  const folderIds = new Set(folders.map((f) => f.id));
  const folderOf: Record<string, string> = {};
  if (metaRaw.folderOf && typeof metaRaw.folderOf === 'object') {
    for (const [pageId, folderId] of Object.entries(metaRaw.folderOf as Record<string, unknown>)) {
      if (isText(pageId) && isText(folderId) && folderIds.has(folderId))
        folderOf[pageId] = folderId;
    }
  }

  const iterations = Array.isArray(root.iterations)
    ? root.iterations.flatMap((v): Iteration[] => {
        if (!v || typeof v !== 'object') return [];
        const it = v as Partial<Iteration>;
        if (!isText(it.id) || !isText(it.name)) return [];
        const pages = Array.isArray(it.pages)
          ? it.pages
              .filter(
                (p): p is PageRef =>
                  !!p &&
                  typeof p === 'object' &&
                  isText((p as PageRef).id) &&
                  isNum((p as PageRef).version),
              )
              .map((p) => ({ ...p, title: isText(p.title) ? p.title : p.id }))
          : [];
        const issues = Array.isArray(it.issues) ? it.issues.filter(isText) : [];
        return [{ id: it.id, name: it.name, at: isNum(it.at) ? it.at : 0, pages, issues }];
      })
    : [];

  return { meta: { order, folders, folderOf }, iterations };
}

export function serializeLibrary(lib: Library): string {
  return JSON.stringify(lib);
}

export function parseIssues(text: string): string[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

export function sortPages(items: DesignItem[], meta: PageMeta): DesignItem[] {
  const rank = new Map(meta.order.map((id, index) => [id, index]));
  const known = items
    .filter((p) => rank.has(p.id))
    .sort((a, b) => (rank.get(a.id) ?? 0) - (rank.get(b.id) ?? 0));
  const rest = items.filter((p) => !rank.has(p.id));
  return [...known, ...rest];
}

export function groupPages(items: DesignItem[], meta: PageMeta, query: string): PageGroup[] {
  const q = query.trim().toLowerCase();
  const sorted = sortPages(items, meta).filter((p) =>
    q ? p.title.toLowerCase().includes(q) : true,
  );
  const loose = sorted.filter((p) => !meta.folderOf[p.id]);
  const groups: PageGroup[] = [{ folder: null, pages: loose }];
  for (const folder of meta.folders) {
    const pages = sorted.filter((p) => meta.folderOf[p.id] === folder.id);
    if (q && pages.length === 0) continue;
    groups.push({ folder, pages });
  }
  return q ? groups.filter((g) => g.pages.length > 0) : groups;
}

export function assignFolder(meta: PageMeta, pageId: string, folderId: string | null): PageMeta {
  const folderOf = { ...meta.folderOf };
  if (folderId) folderOf[pageId] = folderId;
  else delete folderOf[pageId];
  return { ...meta, folderOf };
}

export function normalizeOrder(ids: string[], known: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...ids, ...known]) {
    if (known.includes(id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

export function movePage(meta: PageMeta, ids: string[], pageId: string, delta: number): PageMeta {
  const order = normalizeOrder(meta.order, ids);
  const from = order.indexOf(pageId);
  const to = from + delta;
  if (from < 0 || to < 0 || to >= order.length) return meta;
  const next = [...order];
  next.splice(from, 1);
  next.splice(to, 0, pageId);
  return { ...meta, order: next };
}

export function addFolder(meta: PageMeta, name: string, id: string): PageMeta {
  const clean = name.trim();
  if (!clean) return meta;
  if (meta.folders.some((f) => f.name === clean)) return meta;
  return { ...meta, folders: [...meta.folders, { id, name: clean }] };
}

export function createIteration(lib: Library, iteration: Iteration): Library {
  if (!iteration.name.trim() || iteration.pages.length === 0) return lib;
  return { ...lib, iterations: [iteration, ...lib.iterations] };
}

// 回看只读固定版本；版本号超过现存数量时退到最新，不触碰 LocalDesign。
// 冻结引用一律严格取版本：缺版本返回 null，绝不回落到别的版本。
export function exactBundle(ref: PageRef, doc: LocalDesign | undefined): Bundle | null {
  const index = Math.floor(ref.version) - 1;
  if (!doc || index < 0) return null;
  return doc.versions[index]?.bundle ?? null;
}

export function validDestination(url: string): boolean {
  if (!url || url.trim() !== url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
}
