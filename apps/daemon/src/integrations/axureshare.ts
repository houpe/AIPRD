// onePRD 评审页分享到 AxureShare：配置(API Token)、钉钉授权回跳与远端调用。
import { randomBytes } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

export const DEFAULT_AXURE_BASE = (process.env.OD_AXURE_SHARE_BASE || 'https://axure.houpe.top').replace(/\/+$/, '');

export interface AxureShareConfig {
  baseUrl: string;
  token: string;
  username: string;
}

export class AxureShareError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'AxureShareError';
  }
}

const configFile = (dataDir: string) => path.join(dataDir, 'oneprd-share.json');

export async function readAxureShareConfig(dataDir: string): Promise<AxureShareConfig | null> {
  try {
    const raw = JSON.parse(await readFile(configFile(dataDir), 'utf8')) as Partial<AxureShareConfig>;
    if (!raw.token) return null;
    return { baseUrl: raw.baseUrl || DEFAULT_AXURE_BASE, token: raw.token, username: raw.username || '' };
  } catch {
    return null;
  }
}

export async function writeAxureShareConfig(dataDir: string, cfg: AxureShareConfig): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  await writeFile(configFile(dataDir), JSON.stringify(cfg), { mode: 0o600 });
}

export async function axureShareFetch(
  cfg: AxureShareConfig,
  pathname: string,
  init: RequestInit = {},
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${cfg.baseUrl}${pathname}`, {
      ...init,
      headers: { ...(init.headers ?? {}), Authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    throw new AxureShareError(`无法连接 AxureShare：${(error as Error).message}`, 502);
  }
  const body = await response.json().catch(() => null) as Record<string, unknown> | null;
  if (!response.ok) {
    throw new AxureShareError(String(body?.message || `AxureShare 返回 ${response.status}`), response.status);
  }
  return body ?? {};
}

let pendingLogin: Server | null = null;

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]!));
}

/** 拉起本机一次性回调：钉钉登录后 AxureShare 回跳 /callback?code= 换 API Token。 */
export async function startAxureLogin(dataDir: string, baseUrl: string): Promise<{ url: string }> {
  if (pendingLogin) {
    pendingLogin.close();
    pendingLogin = null;
  }
  // 回跳必须带回本次登录的 state：否则别人的网页可以趁窗口期把自己的授权码塞进来，换成他的账号。
  const state = randomBytes(12).toString('hex');
  const server = createServer(async (req, res) => {
    // 浏览器顶层导航不带 Origin；带 Origin 的请求来自页面脚本，一律拒绝。
    if (req.headers.origin) {
      res.writeHead(403);
      res.end('forbidden');
      return;
    }
    const incoming = new URL(req.url || '/', 'http://127.0.0.1');
    if (incoming.pathname !== '/callback') {
      res.writeHead(404);
      res.end();
      return;
    }
    if (incoming.searchParams.get('state') !== state) {
      res.writeHead(403, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><body style="font-family:sans-serif;padding:32px"><h2>授权失败</h2><p>回跳校验未通过，请回到 onePRD 重新发起登录。</p></body></html>');
      server.close();
      if (pendingLogin === server) pendingLogin = null;
      return;
    }
    const code = incoming.searchParams.get('code') || '';
    try {
      const reply = await fetch(`${baseUrl}/api/auth/exchange`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ code }),
        signal: AbortSignal.timeout(15_000),
      });
      const data = await reply.json().catch(() => ({})) as { token?: string; username?: string; message?: string };
      if (!reply.ok || !data.token) throw new Error(data.message || '授权失败');
      await writeAxureShareConfig(dataDir, { baseUrl, token: data.token, username: data.username || '' });
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><body style="font-family:sans-serif;padding:32px"><h2>授权成功</h2><p>可以关闭此页面，返回 onePRD 继续分享。</p></body></html>');
    } catch (error) {
      res.writeHead(400, { 'content-type': 'text/html; charset=utf-8' });
      res.end(`<html><body style="font-family:sans-serif;padding:32px"><h2>授权失败</h2><p>${escapeHtml((error as Error).message)}</p></body></html>`);
    } finally {
      server.close();
      if (pendingLogin === server) pendingLogin = null;
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });
  pendingLogin = server;
  const timer = setTimeout(() => {
    server.close();
    if (pendingLogin === server) pendingLogin = null;
  }, 180_000);
  timer.unref();
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return { url: `${baseUrl}/desktop-auth/start?port=${port}&state=${state}` };
}
