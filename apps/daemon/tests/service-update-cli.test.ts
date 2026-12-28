import { execFile } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';

const execFileAsync = promisify(execFile);
const CLI_ENTRY = path.resolve(import.meta.dirname, '..', 'dist', 'cli.js');

type MockServer = { baseUrl: string; calls: string[]; close: () => Promise<void> };

async function startMockDaemon(handler: (method: string, url: string) => unknown): Promise<MockServer> {
  const calls: string[] = [];
  const server = http.createServer((req, res) => {
    const url = req.url ?? '/';
    calls.push(`${req.method} ${url}`);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(handler(req.method ?? 'GET', url)));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  const port = typeof address === 'object' && address != null ? address.port : 0;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    calls,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

describe('od service-update CLI', () => {
  let mock: MockServer | null = null;

  afterEach(async () => {
    await mock?.close();
    mock = null;
  });

  it('queries /api/service-update/status and prints machine-readable JSON with --json', async () => {
    mock = await startMockDaemon(() => ({
      supported: true,
      state: 'not-available',
      currentVersion: '0.27.7-onedesign.2',
      availableVersion: null,
      downloadedVersion: null,
      progressPercent: null,
      canRollback: false,
      error: null,
    }));
    const { stdout } = await execFileAsync(process.execPath, [
      CLI_ENTRY,
      'service-update',
      'status',
      '--daemon-url',
      mock.baseUrl,
      '--json',
    ]);
    const parsed = JSON.parse(stdout) as { supported: boolean; state: string };
    expect(parsed.supported).toBe(true);
    expect(parsed.state).toBe('not-available');
    expect(mock.calls).toEqual(['GET /api/service-update/status']);
  });

  it('supports check via POST and exits non-zero when status state is error', async () => {
    mock = await startMockDaemon(() => ({
      supported: true,
      state: 'error',
      currentVersion: '0.27.7-onedesign.2',
      availableVersion: null,
      downloadedVersion: null,
      progressPercent: null,
      canRollback: false,
      error: 'metadata request failed with HTTP 404',
    }));
    let exitCode = 0;
    try {
      await execFileAsync(process.execPath, [
        CLI_ENTRY,
        'service-update',
        'check',
        '--daemon-url',
        mock.baseUrl,
        '--json',
      ]);
    } catch (error) {
      exitCode = (error as { code?: number }).code ?? 0;
    }
    expect(exitCode).toBe(1);
    expect(mock.calls).toEqual(['POST /api/service-update/check']);
  });
});
