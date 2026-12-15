// Frozen onePRD deliveries: a delivery stores the exact StudioBundle it was
// frozen from, so later renames, edits or deletions in the project cannot
// change what a reviewer sees. Storage lives beside `.file-versions` inside
// the project directory (dot-directories never show up in file listings).
import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { ProjectPrd, StudioBundle } from '@open-design/contracts/studio';
import { bundleStandaloneHtml, type StandaloneAssetReader } from './artifacts/standalone-html.js';
import { reviewDocument } from './studio/review.js';

export type DeliveryErrorCode =
  | 'BAD_INPUT'
  | 'DELIVERY_NOT_FOUND'
  | 'DELIVERY_STORE_CORRUPT'
  | 'UNBUNDLEABLE';

export class DeliveryError extends Error {
  constructor(
    message: string,
    readonly code: DeliveryErrorCode,
  ) {
    super(message);
    this.name = 'DeliveryError';
  }
}

export type FrozenPage = {
  path: string;
  versionId: string;
  /** Saved version number, so a review can name it without the version store. */
  version?: number;
  title: string;
  bundle: StudioBundle;
};

export type Delivery = {
  id: string;
  name: string;
  createdAt: number;
  issues: string[];
  pages: FrozenPage[];
};

export type DeliveryPageSummary = {
  path: string;
  versionId: string;
  version?: number;
  title: string;
};

export type DeliverySummary = Omit<Delivery, 'pages'> & {
  pageCount: number;
  pages: DeliveryPageSummary[];
};

const STORE_DIR = '.oneprd';
const STORE_FILE = 'deliveries.json';

function storePath(projectDir: string): string {
  return path.join(projectDir, STORE_DIR, STORE_FILE);
}

// Freeze is read-modify-write on one JSON file; serialize per store so two
// tabs cannot drop each other's delivery.
const locks = new Map<string, Promise<unknown>>();

function withStoreLock<T>(store: string, run: () => Promise<T>): Promise<T> {
  const previous = locks.get(store) ?? Promise.resolve();
  const next = previous.then(run, run);
  locks.set(store, next.catch(() => undefined));
  return next;
}

function corrupt(detail: string): DeliveryError {
  return new DeliveryError(`交付记录已损坏，无法读取：${detail}`, 'DELIVERY_STORE_CORRUPT');
}

function readDeliveryRow(raw: unknown): Delivery {
  const row = raw as Partial<Delivery> | null;
  if (
    !row
    || typeof row.id !== 'string'
    || typeof row.name !== 'string'
    || typeof row.createdAt !== 'number'
    || !Array.isArray(row.issues)
    || !Array.isArray(row.pages)
  ) {
    throw corrupt('条目结构不完整');
  }
  const pages = row.pages.map((page) => {
    const bundle = page?.bundle as StudioBundle | undefined;
    if (
      typeof page?.path !== 'string'
      || typeof page.versionId !== 'string'
      || !bundle
      || typeof bundle.html !== 'string'
      || typeof bundle.title !== 'string'
    ) {
      throw corrupt(`页面 ${String(page?.path ?? '?')} 缺少冻结内容`);
    }
    return {
      path: page.path,
      versionId: page.versionId,
      ...(typeof page.version === 'number' ? { version: page.version } : {}),
      title: typeof page.title === 'string' ? page.title : bundle.title,
      bundle,
    };
  });
  return {
    id: row.id,
    name: row.name,
    createdAt: row.createdAt,
    issues: row.issues.filter((issue): issue is string => typeof issue === 'string'),
    pages,
  };
}

async function readStore(projectDir: string): Promise<Delivery[]> {
  let text: string;
  try {
    text = await readFile(storePath(projectDir), 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw corrupt('不是有效 JSON');
  }
  const rows = (parsed as { deliveries?: unknown })?.deliveries;
  if (!Array.isArray(rows)) throw corrupt('缺少 deliveries 数组');
  return rows.map(readDeliveryRow);
}

async function writeStore(projectDir: string, deliveries: Delivery[]): Promise<void> {
  const store = storePath(projectDir);
  await mkdir(path.dirname(store), { recursive: true });
  const tmp = `${store}.${randomUUID()}.tmp`;
  await writeFile(tmp, JSON.stringify({ deliveries }, null, 2));
  await rename(tmp, store);
}

export function summarizeDelivery(delivery: Delivery): DeliverySummary {
  const { pages, ...rest } = delivery;
  return {
    ...rest,
    pageCount: pages.length,
    pages: pages.map(({ path: pagePath, versionId, version, title }) => ({
      path: pagePath,
      versionId,
      ...(version === undefined ? {} : { version }),
      title,
    })),
  };
}

export async function listDeliveries(projectDir: string): Promise<DeliverySummary[]> {
  const deliveries = await readStore(projectDir);
  return deliveries.map(summarizeDelivery).reverse();
}

export async function readDelivery(projectDir: string, deliveryId: string): Promise<Delivery> {
  const found = (await readStore(projectDir)).find((delivery) => delivery.id === deliveryId);
  if (!found) throw new DeliveryError('交付记录不存在。', 'DELIVERY_NOT_FOUND');
  return found;
}

export async function createDelivery(
  projectDir: string,
  input: { name?: string; issues?: string[]; pages: FrozenPage[] },
): Promise<Delivery> {
  if (input.pages.length === 0) throw new DeliveryError('至少需要一页。', 'BAD_INPUT');
  const store = storePath(projectDir);
  return withStoreLock(store, async () => {
    const deliveries = await readStore(projectDir);
    const delivery: Delivery = {
      id: randomUUID(),
      name: input.name?.trim() || `交付 ${deliveries.length + 1}`,
      createdAt: Date.now(),
      issues: (input.issues ?? []).map((issue) => issue.trim()).filter(Boolean).slice(0, 50),
      pages: input.pages,
    };
    await writeStore(projectDir, [...deliveries, delivery]);
    return delivery;
  });
}

export function deliveryReviewHtml(delivery: Delivery): string {
  return reviewDocument({
    title: delivery.name,
    pages: delivery.pages.map((page) => page.bundle),
    issues: delivery.issues,
  });
}

/**
 * Assemble the bundle for one saved version: local references are inlined and
 * the result is what gets frozen. External dependencies that cannot be inlined
 * block the delivery instead of shipping an incomplete offline copy.
 */
export async function buildVersionBundle(input: {
  entryPath: string;
  html: string;
  prd?: ProjectPrd;
  readAsset: StandaloneAssetReader;
}): Promise<StudioBundle> {
  const bundled = await bundleStandaloneHtml({
    entryPath: input.entryPath,
    html: input.html,
    readAsset: input.readAsset,
  });
  if (bundled.externalDependencies.length > 0) {
    throw new DeliveryError(
      `外部依赖无法内联：${bundled.externalDependencies.join('、')}`,
      'UNBUNDLEABLE',
    );
  }
  const fallbackTitle =
    path.posix.basename(input.entryPath, path.posix.extname(input.entryPath)) || input.entryPath;
  if (!input.prd) {
    return {
      title: fallbackTitle,
      background: '',
      goal: '',
      ideal: '',
      testCases: '',
      risks: '',
      html: bundled.html,
      rules: [],
      nodes: [],
      edges: [],
    };
  }
  const { pending, runId, suggestions, ...rest } = input.prd;
  return { ...rest, title: rest.title || fallbackTitle, html: bundled.html };
}
