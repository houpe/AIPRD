// A project that was already shared must not be shared as if for the first
// time: the dialog asks what the project last shared, and an update uploads
// only when the page differs from what the share host holds.
import http, { type Server } from 'node:http';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
  forgetShareRecord,
  forgetShareRecordsFor,
  readShareRecord,
  saveShareRecord,
  sharePageHash,
} from '../src/studio/oneprd-share-record.js';

const TOKEN = 'share-test-token';
const SHORT_ID = 'abc123';

type Answer = Record<string, unknown> & { short_id?: string; hash?: string; unchanged?: boolean; created?: boolean };

describe('share records', () => {
  let dataDir: string;
  beforeAll(async () => { dataDir = await mkdtemp(path.join(os.tmpdir(), 'od-share-record-')); });
  afterAll(async () => { await rm(dataDir, { force: true, recursive: true }); });

  it('remembers the last share per project and forgets it by project or by share', async () => {
    expect(await readShareRecord(dataDir, 'a')).toBeNull();
    const record = { shortId: 's1', hash: 'h1', updatedAt: 'now', share: { short_id: 's1', url: 'u' } };
    await saveShareRecord(dataDir, 'a', record);
    await saveShareRecord(dataDir, 'b', { ...record, shortId: 's2', share: { short_id: 's2' } });
    expect(await readShareRecord(dataDir, 'a')).toEqual(record);
    await forgetShareRecord(dataDir, 'a');
    expect(await readShareRecord(dataDir, 'a')).toBeNull();
    expect(await readShareRecord(dataDir, 'b')).not.toBeNull();
    await forgetShareRecordsFor(dataDir, new Set(['s2']));
    expect(await readShareRecord(dataDir, 'b')).toBeNull();
  });

  it('ignores a record file it cannot make sense of instead of failing', async () => {
    await writeFile(path.join(dataDir, 'oneprd-share-record.json'), '{not json');
    expect(await readShareRecord(dataDir, 'a')).toBeNull();
    await writeFile(path.join(dataDir, 'oneprd-share-record.json'), JSON.stringify({ a: { shortId: 's1' }, b: 'junk' }));
    expect(await readShareRecord(dataDir, 'a')).toBeNull();
    await saveShareRecord(dataDir, 'c', { shortId: 's3', hash: 'h3', updatedAt: 'now', share: {} });
    // What could not be read is dropped when the next record is written.
    expect(JSON.parse(await readFile(path.join(dataDir, 'oneprd-share-record.json'), 'utf8'))).toEqual({
      c: { shortId: 's3', hash: 'h3', updatedAt: 'now', share: {} },
    });
  });

  it('hashes the page, so the same page is the same hash and any change is a different one', () => {
    expect(sharePageHash('<p>a</p>')).toHaveLength(64);
    expect(sharePageHash('<p>a</p>')).toBe(sharePageHash('<p>a</p>'));
    expect(sharePageHash('<p>a</p>')).not.toBe(sharePageHash('<p>a </p>'));
  });
});

describe('onePRD share routes against a share host', () => {
  let dataDir: string;
  let host: Server;
  let hostUrl: string;
  let server: http.Server;
  let apiUrl: string;
  let projectId: string;
  const uploads: number[] = [];
  let lastUpload = '';
  let shares: Record<string, Answer>;
  const padding = (seed: string, size: number) => (seed + 'x').repeat(Math.ceil(size / (seed.length + 1))).slice(0, size);

  const json = (method: string, url: string, body?: unknown) => fetch(`${apiUrl}${url}`, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const postShare = async (body: object) => await (await json('POST', `/api/projects/${projectId}/oneprd/share`, body)).json() as Answer;
  const getShare = async () => await (await json('GET', `/api/projects/${projectId}/oneprd/share`)).json() as { shared?: Answer | null };

  beforeAll(async () => {
    dataDir = await mkdtemp(path.join(os.tmpdir(), 'od-oneprd-share-route-'));
    shares = {};
    // Stands in for axure.houpe.top: it can create and update one share per
    // project key, list a user's shares, and revoke one.
    host = http.createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const reply = (status: number, value: unknown) => {
          response.writeHead(status, { 'content-type': 'application/json' });
          response.end(JSON.stringify(value));
        };
        if (request.headers.authorization !== `Bearer ${TOKEN}`) return reply(401, { message: 'no token' });
        const body = Buffer.concat(chunks).toString('utf8');
        if (request.method === 'POST' && request.url === '/api/oneprd/share') {
          uploads.push(Buffer.byteLength(body));
          lastUpload = body;
          const created = shares[SHORT_ID] === undefined;
          shares[SHORT_ID] = {
            short_id: SHORT_ID, name: 'p', url: `${hostUrl}/s/${SHORT_ID}/`, access_code: '2468',
            views: 0, viewers: 0, project_id: null, project_name: null,
            updated_at: new Date().toISOString(), created_at: '2026-12-29T00:00:00Z',
          };
          return reply(200, { ...shares[SHORT_ID], created });
        }
        if (request.method === 'GET' && request.url === '/api/oneprd/shares') return reply(200, { shares: Object.values(shares) });
        if (request.method === 'DELETE' && request.url === `/api/oneprd/shares/${SHORT_ID}`) {
          delete shares[SHORT_ID];
          return reply(200, { ok: true });
        }
        return reply(404, { message: 'not found' });
      });
    });
    await new Promise<void>((resolve) => host.listen(0, '127.0.0.1', resolve));
    const address = host.address();
    if (!address || typeof address === 'string') throw new Error('share host did not listen');
    hostUrl = `http://127.0.0.1:${address.port}`;
    await writeFile(path.join(dataDir, 'oneprd-share.json'), JSON.stringify({ baseUrl: hostUrl, token: TOKEN, username: 'u' }));

    // The daemon resolves its data root once, at import: keep it out of every other data root.
    vi.stubEnv('OD_DATA_DIR', dataDir);
    const { startServer } = await import('../src/server.js');
    const started = await startServer({ port: 0, returnServer: true }) as { url: string; server: http.Server };
    apiUrl = started.url;
    server = started.server;

    projectId = randomUUID();
    const block = `<script type="application/json" id="spec-data">${padding('{"规则":1}', 12_000)}</script>`;
    const page = (name: string) => `<!doctype html><html><head>${block}</head><body><h1>${name}</h1></body></html>`;
    expect((await json('POST', '/api/projects', { id: projectId, name: 'Share route' })).status).toBe(200);
    for (const name of ['a.html', 'b.html']) {
      expect((await json('POST', `/api/projects/${projectId}/files`, { name, content: page(name) })).status).toBe(200);
    }
  }, 120_000);

  afterAll(async () => {
    await fetch(`${apiUrl}/api/projects/${projectId}`, { method: 'DELETE' }).catch(() => undefined);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await new Promise<void>((resolve) => host.close(() => resolve()));
    vi.unstubAllEnvs();
    await rm(dataDir, { force: true, recursive: true });
  });

  it('makes a share the first time, and only then', async () => {
    expect(await getShare()).toEqual({ shared: null });
    const made = await postShare({ path: '', css: '' });
    expect(made).toMatchObject({ short_id: SHORT_ID, created: true });
    expect(made.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(uploads).toHaveLength(1);
    // The page that went up is the deduplicated one: the block both pages carry is in it once.
    expect(lastUpload).toContain('sharedBlocks');
    expect(lastUpload.match(/spec-data/g)).toHaveLength(1);
  });

  it('answers with the existing share, and an update with nothing changed uploads nothing', async () => {
    const current = await getShare();
    expect(current.shared).toMatchObject({ short_id: SHORT_ID, access_code: '2468', url: `${hostUrl}/s/${SHORT_ID}/` });
    expect((current.shared as Answer).hash).toMatch(/^[0-9a-f]{64}$/);

    const first = await postShare({ path: '', css: '' });
    expect(first).not.toHaveProperty('unchanged');
    const again = await postShare({ path: '', css: '', onlyIfChanged: true });
    expect(again).toMatchObject({ short_id: SHORT_ID, unchanged: true, hash: first.hash });
    expect(uploads).toHaveLength(2);
  });

  it('uploads again once the project has changed, and keeps the same share', async () => {
    const before = await postShare({ path: '', css: '' });
    expect((await json('POST', `/api/projects/${projectId}/files`, { name: 'b.html', content: '<!doctype html><html><body><h1>b changed</h1></body></html>' })).status).toBe(200);
    const after = await postShare({ path: '', css: '', onlyIfChanged: true });
    expect(after).toMatchObject({ short_id: SHORT_ID, created: false });
    expect(after).not.toHaveProperty('unchanged');
    expect(after.hash).not.toBe(before.hash);
    const settled = await postShare({ path: '', css: '', onlyIfChanged: true });
    expect(settled).toMatchObject({ unchanged: true, hash: after.hash });
  });

  it('stops showing a share that was revoked, and shares afresh after that', async () => {
    expect((await json('DELETE', `/api/oneprd/shares/${SHORT_ID}`)).status).toBe(200);
    expect(await getShare()).toEqual({ shared: null });
    const fresh = await postShare({ path: '', css: '', onlyIfChanged: true });
    expect(fresh).toMatchObject({ short_id: SHORT_ID, created: true });
    expect(fresh).not.toHaveProperty('unchanged');
    expect(await readShareRecord(dataDir, projectId)).not.toBeNull();
  });
});
