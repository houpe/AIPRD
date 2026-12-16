import http from 'node:http';
import crypto from 'node:crypto';

// 钉钉登录鉴权服务（单文件、零依赖）。
// 桌面端 daemon 只拿它来换用户身份与校验会话 token，项目数据不经过这里。

const PORT = Number(process.env.PORT || 8787);
const CLIENT_ID = process.env.DINGTALK_CLIENT_ID || '';
const CLIENT_SECRET = process.env.DINGTALK_CLIENT_SECRET || '';
const TOKEN_SECRET = process.env.AUTH_TOKEN_SECRET || '';
const PUBLIC_URL = (process.env.PUBLIC_URL || 'https://onedesign.ztocc.work').replace(/\/+$/, '');
const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000;
const PENDING_TTL_MS = 10 * 60 * 1000;
const STATE_RE = /^[A-Za-z0-9_-]{8,128}$/;

const pending = new Map();

function json(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

function html(res, status, body) {
  res.writeHead(status, { 'content-type': 'text/html; charset=utf-8' });
  res.end(body);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]
  ));
}

function signToken(payload) {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(body).digest('base64url');
  return `${body}.${sig}`;
}

function verifyToken(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1] || !TOKEN_SECRET) return null;
  const expected = crypto.createHmac('sha256', TOKEN_SECRET).update(parts[0]).digest();
  let actual;
  try {
    actual = Buffer.from(parts[1], 'base64url');
  } catch {
    return null;
  }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  try {
    const payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (!payload || typeof payload.exp !== 'number' || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null;
  }
}

function prunePending() {
  const now = Date.now();
  for (const [sid, entry] of pending) {
    if (entry.exp < now) pending.delete(sid);
  }
}

function handleStart(req, res, url) {
  const state = (url.searchParams.get('state') || '').trim();
  if (!STATE_RE.test(state)) {
    return json(res, 400, { error: 'invalid_state' });
  }
  prunePending();
  const sid = crypto.randomBytes(16).toString('hex');
  pending.set(sid, { desktopState: state, exp: Date.now() + PENDING_TTL_MS });
  const authUrl = new URL('https://login.dingtalk.com/oauth2/auth');
  authUrl.searchParams.set('redirect_uri', `${PUBLIC_URL}/auth/dingtalk/callback`);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', CLIENT_ID);
  authUrl.searchParams.set('scope', 'openid');
  authUrl.searchParams.set('state', sid);
  authUrl.searchParams.set('prompt', 'consent');
  res.writeHead(302, { location: authUrl.toString() });
  res.end();
}

async function handleCallback(req, res, url) {
  const authCode = (url.searchParams.get('authCode') || url.searchParams.get('code') || '').trim();
  const sid = (url.searchParams.get('state') || '').trim();
  const entry = pending.get(sid);
  pending.delete(sid);
  if (!entry || entry.exp < Date.now()) {
    return html(res, 400, `<!doctype html><meta charset="utf-8"><body><h2>登录已过期</h2><p>请返回桌面端重新发起钉钉登录。</p></body>`);
  }
  if (!authCode) {
    return html(res, 400, `<!doctype html><meta charset="utf-8"><body><h2>缺少授权码</h2><p>请返回桌面端重新发起钉钉登录。</p></body>`);
  }
  try {
    const tokenResp = await fetch('https://api.dingtalk.com/v1.0/oauth2/userAccessToken', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        clientId: CLIENT_ID,
        clientSecret: CLIENT_SECRET,
        code: authCode,
        grantType: 'authorization_code',
      }),
    });
    if (!tokenResp.ok) throw new Error(`token_exchange_${tokenResp.status}`);
    const tokenJson = await tokenResp.json();
    const accessToken = tokenJson?.accessToken;
    if (!accessToken) throw new Error('missing_access_token');

    const meResp = await fetch('https://api.dingtalk.com/v1.0/contact/users/me', {
      headers: { 'x-acs-dingtalk-access-token': accessToken },
    });
    if (!meResp.ok) throw new Error(`user_info_${meResp.status}`);
    const me = await meResp.json();
    const sub = String(me?.unionId || me?.openId || '');
    if (!sub) throw new Error('missing_user_id');

    const sessionToken = signToken({
      sub,
      nick: String(me?.nick || ''),
      avatarUrl: me?.avatarUrl || null,
      exp: Date.now() + TOKEN_TTL_MS,
    });
    const target = `opendesign://auth/callback?token=${encodeURIComponent(sessionToken)}&state=${encodeURIComponent(entry.desktopState)}`;
    return html(res, 200, `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>登录成功</title>
<style>body{font-family:system-ui,-apple-system,"PingFang SC",sans-serif;display:flex;min-height:100vh;margin:0;align-items:center;justify-content:center;background:#f6f7f9;color:#1f2329}.card{background:#fff;border-radius:12px;padding:32px 40px;box-shadow:0 8px 30px rgba(0,0,0,.08);text-align:center}h1{font-size:20px;margin:0 0 12px}p{color:#646a73;margin:8px 0}a{color:#3370ff}</style>
</head><body><div class="card"><h1>登录成功</h1><p>正在返回 oneDesign 桌面端…</p><p><a href="${escapeHtml(target)}">没有自动打开？点这里返回</a></p></div>
<script>window.location.href=${JSON.stringify(target)};</script></body></html>`);
  } catch (err) {
    console.error('[onedesign-auth] callback failed:', err?.message || err);
    return html(res, 502, `<!doctype html><meta charset="utf-8"><body><h2>钉钉登录失败</h2><p>请返回桌面端重试。</p></body>`);
  }
}

function handleMe(req, res) {
  const header = String(req.headers.authorization || '');
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  const payload = verifyToken(token);
  if (!payload) return json(res, 401, { error: 'unauthorized' });
  json(res, 200, {
    user: { sub: payload.sub, nick: payload.nick, avatarUrl: payload.avatarUrl ?? null },
    expiresAt: payload.exp,
  });
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || '/', PUBLIC_URL);
  if (req.method === 'GET' && url.pathname === '/health') return json(res, 200, { ok: true });
  if (req.method === 'GET' && url.pathname === '/auth/dingtalk/start') return handleStart(req, res, url);
  if (req.method === 'GET' && url.pathname === '/auth/dingtalk/callback') {
    void handleCallback(req, res, url);
    return;
  }
  if (req.method === 'GET' && url.pathname === '/auth/me') return handleMe(req, res);
  if (req.method === 'GET' && url.pathname === '/') {
    return html(res, 200, `<!doctype html><meta charset="utf-8"><body><h2>oneDesign 登录服务</h2><p>请从 oneDesign 桌面端发起登录。</p></body>`);
  }
  json(res, 404, { error: 'not_found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[onedesign-auth] listening on :${PORT}`);
});
