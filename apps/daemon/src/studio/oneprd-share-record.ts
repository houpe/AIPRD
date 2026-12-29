// What each project last shared, kept by the daemon rather than the browser:
// the share host lists a user's shares but cannot say which project a share
// came from, so without this a project that was shared a minute ago looks as
// if it had never been shared, and its page is built and uploaded whole again.
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';

export type OneprdShareRecord = {
  shortId: string;
  /** sha256 of the shared page exactly as it was last uploaded. */
  hash: string;
  /** When that upload succeeded. */
  updatedAt: string;
  /** What the share host answered, so the link and access code can be shown without asking it. */
  share: Record<string, unknown>;
};

type Records = Record<string, OneprdShareRecord>;

const FILE_NAME = 'oneprd-share-record.json';

export function sharePageHash(html: string): string {
  return createHash('sha256').update(html).digest('hex');
}

function isRecord(value: unknown): value is OneprdShareRecord {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<OneprdShareRecord>;
  return typeof record.shortId === 'string' && record.shortId.length > 0
    && typeof record.hash === 'string' && record.hash.length > 0
    && !!record.share && typeof record.share === 'object';
}

async function readRecords(dataDir: string): Promise<Records> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path.join(dataDir, FILE_NAME), 'utf8'));
  } catch {
    // No file yet, or one that cannot be read: nothing is remembered.
    return {};
  }
  const records: Records = {};
  if (parsed && typeof parsed === 'object') {
    for (const [projectId, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (isRecord(value)) records[projectId] = value;
    }
  }
  return records;
}

export async function readShareRecord(dataDir: string, projectId: string): Promise<OneprdShareRecord | null> {
  const records = await readRecords(dataDir);
  return Object.hasOwn(records, projectId) ? records[projectId] ?? null : null;
}

async function updateRecords(dataDir: string, change: (records: Records) => void): Promise<void> {
  const records = await readRecords(dataDir);
  change(records);
  await mkdir(dataDir, { recursive: true });
  const target = path.join(dataDir, FILE_NAME);
  // Written beside the real file and renamed over it, so a reader never sees half a record.
  const temporary = `${target}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(temporary, JSON.stringify(records, null, 2), { mode: 0o600 });
  await rename(temporary, target);
}

export async function saveShareRecord(dataDir: string, projectId: string, record: OneprdShareRecord): Promise<void> {
  if (projectId === '__proto__') return;
  await updateRecords(dataDir, (records) => { records[projectId] = record; });
}

export async function forgetShareRecord(dataDir: string, projectId: string): Promise<void> {
  await updateRecords(dataDir, (records) => { delete records[projectId]; });
}

/** Forgets every project whose share is one of `shortIds`, as after a share is revoked. */
export async function forgetShareRecordsFor(dataDir: string, shortIds: ReadonlySet<string>): Promise<void> {
  if (shortIds.size === 0) return;
  await updateRecords(dataDir, (records) => {
    for (const [projectId, record] of Object.entries(records)) {
      if (shortIds.has(record.shortId)) delete records[projectId];
    }
  });
}
