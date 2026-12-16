// 钉钉登录鉴权（本地侧）。
//
// 鉴权服务部署在 onedesign.ztocc.work：桌面端把用户送去做钉钉 OAuth，回跳
// onedesign://auth/callback 后由桌面端主进程把 token 交给这里。daemon 只做
// 本地会话文件读写（<RUNTIME_DATA_DIR>/dingtalk-auth.json）与远端 /auth/me
// 校验，不碰项目数据。

import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { Express, Request, Response } from 'express';
import { isLocalSameOrigin } from '../origin-validation.js';

export type DingTalkUser = { sub: string; nick: string; avatarUrl: string | null };

type StoredAuth = {
  token: string;
  user: DingTalkUser;
  expiresAt: number;
  verifiedAt: number;
};

export type DingTalkAuthDeps = {
  dataDir: string;
  getResolvedPort: () => number;
  authServerUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
};

const DEFAULT_AUTH_SERVER_URL = 'https://onedesign.ztocc.work';
const REVERIFY_INTERVAL_MS = 5 * 60 * 1000;
const PENDING_STATE_TTL_MS = 10 * 60 * 1000;
const AUTH_FILE = 'dingtalk-auth.json';

function authFilePath(dataDir: string): string {
  return path.join(dataDir, AUTH_FILE);
}

async function readStoredAuth(dataDir: string): Promise<StoredAuth | null> {
  try {
    const raw = await readFile(authFilePath(dataDir), 'utf8');
    const parsed = JSON.parse(raw) as Partial<StoredAuth> | null;
    if (
      !parsed
      || typeof parsed.token !== 'string'
      || !parsed.user
      || typeof parsed.user.sub !== 'string'
      || typeof parsed.expiresAt !== 'number'
      || typeof parsed.verifiedAt !== 'number'
    ) {
      return null;
    }
    return parsed as StoredAuth;
  } catch {
    return null;
  }
}

async function writeStoredAuth(dataDir: string, auth: StoredAuth): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  await writeFile(authFilePath(dataDir), JSON.stringify(auth), 'utf8');
}

async function clearStoredAuth(dataDir: string): Promise<void> {
  try {
    await unlink(authFilePath(dataDir));
  } catch {
    /* 文件本来就不存在 */
  }
}

type RemoteMe =
  | { ok: true; user: DingTalkUser; expiresAt: number }
  | { ok: false; status: number };

async function fetchRemoteMe(
  baseUrl: string,
  token: string,
  fetchImpl: typeof fetch,
): Promise<RemoteMe> {
  const response = await fetchImpl(new URL('/auth/me', baseUrl), {
    headers: { authorization: `Bearer ${token}` },
  });
  if (!response.ok) return { ok: false, status: response.status };
  const body = (await response.json().catch(() => null)) as
    | { user?: Partial<DingTalkUser>; expiresAt?: unknown }
    | null;
  const user = body?.user;
  if (!user || typeof user.sub !== 'string') return { ok: false, status: 502 };
  return {
    ok: true,
    user: {
      sub: user.sub,
      nick: typeof user.nick === 'string' ? user.nick : '',
      avatarUrl: typeof user.avatarUrl === 'string' ? user.avatarUrl : null,
    },
    expiresAt: typeof body?.expiresAt === 'number' ? body.expiresAt : Date.now() + 30 * 24 * 3600 * 1000,
  };
}

export function registerDingTalkAuthRoutes(app: Express, deps: DingTalkAuthDeps): void {
  const authServerUrl = (deps.authServerUrl || DEFAULT_AUTH_SERVER_URL).replace(/\/+$/, '');
  const fetchImpl = deps.fetch ?? fetch;
  const now = deps.now ?? Date.now;
  const pendingStates = new Map<string, number>();

  const guardLocal = (req: Request, res: Response): boolean => {
    if (isLocalSameOrigin(req, deps.getResolvedPort())) return true;
    res.status(403).json({ error: 'cross-origin request rejected' });
    return false;
  };

  app.get('/api/auth/dingtalk/status', async (req, res) => {
    if (!guardLocal(req, res)) return;
    // 本地测试逃生口：显式设 OD_SKIP_DINGTALK_LOGIN=1 时视为已登录，不落盘任何会话。
    if (process.env.OD_SKIP_DINGTALK_LOGIN === '1') return res.json({ loggedIn: true });
    const stored = await readStoredAuth(deps.dataDir);
    if (!stored) return res.json({ loggedIn: false });
    if (stored.expiresAt <= now()) {
      await clearStoredAuth(deps.dataDir);
      return res.json({ loggedIn: false });
    }
    if (now() - stored.verifiedAt > REVERIFY_INTERVAL_MS) {
      try {
        const remote = await fetchRemoteMe(authServerUrl, stored.token, fetchImpl);
        if (!remote.ok && (remote.status === 401 || remote.status === 403)) {
          await clearStoredAuth(deps.dataDir);
          return res.json({ loggedIn: false });
        }
        if (remote.ok) {
          await writeStoredAuth(deps.dataDir, {
            token: stored.token,
            user: remote.user,
            expiresAt: remote.expiresAt,
            verifiedAt: now(),
          });
          return res.json({ loggedIn: true, user: remote.user });
        }
      } catch {
        // 鉴权服务暂时不可达：保留本地缓存会话，不锁死已登录用户。
      }
    }
    res.json({ loggedIn: true, user: stored.user });
  });

  app.post('/api/auth/dingtalk/start', async (req, res) => {
    if (!guardLocal(req, res)) return;
    const current = now();
    for (const [state, exp] of pendingStates) {
      if (exp < current) pendingStates.delete(state);
    }
    const state = randomBytes(16).toString('hex');
    pendingStates.set(state, current + PENDING_STATE_TTL_MS);
    res.json({ url: `${authServerUrl}/auth/dingtalk/start?state=${state}` });
  });

  app.post('/api/auth/dingtalk/logout', async (req, res) => {
    if (!guardLocal(req, res)) return;
    await clearStoredAuth(deps.dataDir);
    res.json({ loggedIn: false });
  });

  app.post('/api/auth/dingtalk/complete', async (req, res) => {
    if (!guardLocal(req, res)) return;
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const state = typeof req.body?.state === 'string' ? req.body.state.trim() : '';
    const stateExp = pendingStates.get(state);
    pendingStates.delete(state);
    if (!state || !stateExp || stateExp < now()) {
      return res.status(400).json({ error: 'invalid_state' });
    }
    if (!token) return res.status(400).json({ error: 'missing_token' });
    let remote: RemoteMe;
    try {
      remote = await fetchRemoteMe(authServerUrl, token, fetchImpl);
    } catch {
      return res.status(502).json({ error: 'auth_server_unreachable' });
    }
    if (!remote.ok) {
      return res.status(remote.status === 401 || remote.status === 403 ? 401 : 502)
        .json({ error: remote.status === 401 || remote.status === 403 ? 'invalid_token' : 'auth_server_error' });
    }
    await writeStoredAuth(deps.dataDir, {
      token,
      user: remote.user,
      expiresAt: remote.expiresAt,
      verifiedAt: now(),
    });
    res.json({ user: remote.user });
  });
}
