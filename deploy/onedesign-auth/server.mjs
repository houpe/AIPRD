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

function normalizeLoopbackOrigin(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== 'http:') return null;
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname)) return null;
    if (parsed.username || parsed.password || parsed.pathname !== '/' || parsed.search || parsed.hash) {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function handleStart(req, res, url) {
  const state = (url.searchParams.get('state') || '').trim();
  if (!STATE_RE.test(state)) {
    return json(res, 400, { error: 'invalid_state' });
  }
  prunePending();
  const sid = crypto.randomBytes(16).toString('hex');
  const returnOrigin = normalizeLoopbackOrigin(url.searchParams.get('returnOrigin'));
  pending.set(sid, { desktopState: state, returnOrigin, exp: Date.now() + PENDING_TTL_MS });
  const authUrl = new URL('https://login.dingtalk.com/oauth2/auth');
  authUrl.searchParams.set('redirect_uri', `${PUBLIC_URL}/auth/dingtalk/callback`);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('client_id', CLIENT_ID);
  authUrl.searchParams.set('scope', 'openid Contact.User.Read');
  authUrl.searchParams.set('state', sid);
  authUrl.searchParams.set('prompt', 'consent');
  res.writeHead(302, { location: authUrl.toString() });
  res.end();
}

const LOGO_URI = 'data:image/png;base64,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';
const FAVICON_URI = 'data:image/png;base64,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';

// 中通冷链（ZTOCC）品牌：品牌青 #00BEBE、深青 #00263C、悬停 #4ED5CC、浅底 #E8FFFB。
// 零依赖单文件：官方 Logo 与 favicon 以 data URI 内联，容器只拷 server.mjs。
const PAGE_CSS = `
:root{color-scheme:light dark;--bg:#F3F9FE;--card:#FFFFFF;--line:#EBEEF5;--line-strong:#DCDFE6;--tx:#303133;--sub:#606266;--hint:#909399;--brand:#00BEBE;--brand-hover:#4ED5CC;--brand-tint:#E8FFFB;--deep:#00263C;--ok:#00B90B;--ok-bg:#EAF9EA;--warn:#FF7300;--warn-bg:#FFF1E6;--err:#F00000;--err-bg:#FDECEC;--ease:cubic-bezier(.645,.045,.355,1)}
@media (prefers-color-scheme:dark){:root{--bg:#0B1F2A;--card:#102C39;--line:#24485A;--line-strong:#24485A;--tx:#E8F1F5;--sub:#C7D6DE;--hint:#9FB3BE;--brand-tint:#0E2632;--ok:#35C07F;--ok-bg:rgba(53,192,127,.14);--warn:#F0B45A;--warn-bg:rgba(240,180,90,.14);--err:#F06A6F;--err-bg:rgba(240,106,111,.14)}}
*{box-sizing:border-box}
body{margin:0;min-height:100dvh;display:grid;place-items:center;padding:24px;background:var(--bg);color:var(--tx);font-family:"Helvetica Neue","PingFang SC","Microsoft YaHei",sans-serif;font-size:14px;line-height:22px;-webkit-font-smoothing:antialiased}
.card{width:min(420px,100%);border:1px solid var(--line);border-radius:8px;background:var(--card);overflow:hidden;text-align:center;animation:rise 300ms var(--ease) both}
.brand-band{display:flex;align-items:center;justify-content:center;height:80px;padding:0 24px;background:var(--deep)}
.logo{display:block;width:180px;height:40px;object-fit:contain}
.card-body{padding:32px 24px 28px}
.badge{width:56px;height:56px;margin:0 auto 20px;border-radius:50%;display:grid;place-items:center}
.badge svg{display:block;width:28px;height:28px}
.badge svg path{fill:currentColor}
.badge.ok{background:var(--ok-bg);color:var(--ok)}
.badge.warn{background:var(--warn-bg);color:var(--warn)}
.badge.err{background:var(--err-bg);color:var(--err)}
.badge.info{background:var(--brand-tint);color:var(--brand)}
h1{margin:0 0 8px;font-size:20px;line-height:28px;font-weight:600;color:var(--tx)}
p{margin:0;font-size:14px;line-height:22px;color:var(--sub)}
.hint{margin-top:12px;font-size:12px;line-height:20px;color:var(--hint)}
.who{display:inline-flex;align-items:center;gap:8px;margin:0 0 16px;padding:4px 12px 4px 4px;border:1px solid var(--line-strong);border-radius:9999px;background:var(--bg);font-size:14px;line-height:22px;color:var(--tx)}
.who img{width:24px;height:24px;border-radius:50%;object-fit:cover;background:var(--brand-tint);flex:none}
.actions{margin-top:24px}
.btn{display:inline-flex;align-items:center;justify-content:center;width:100%;height:40px;padding:0 16px;border-radius:4px;background:var(--brand);color:#FFFFFF;font-size:14px;font-weight:600;line-height:22px;text-decoration:none;transition:background-color 150ms ease}
.btn:hover{background:var(--brand-hover)}
.btn:active{background:var(--brand)}
.btn:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.status{display:inline-flex;align-items:center;gap:8px;margin-top:24px;padding:4px 12px;border-radius:9999px;background:var(--brand-tint);font-size:12px;line-height:20px;color:var(--sub)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--ok);flex:none}
@keyframes rise{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.card{animation:none}.btn{transition:none}}
@media (max-width:375px){body{padding:16px}.card-body{padding:24px 16px 24px}}
`;

const BRAND = `<header class="brand-band"><img class="logo" src="${LOGO_URI}" width="180" height="40" alt="中通冷链"></header>`;

// 填充式图标：viewBox 0 0 1024 1024、单 path、fill currentColor、无 stroke。
const ICONS = {
  ok: `<svg viewBox="0 0 1024 1024" aria-hidden="true"><path fill-rule="evenodd" d="M512 64a448 448 0 1 0 0 896 448 448 0 0 0 0-896zm202.3 334.7a40 40 0 0 1 0 56.6L509.4 658.2a40 40 0 0 1-56.6 0L349.7 555.1a40 40 0 0 1 56.6-56.6l74.8 74.8 175.6-175.6a40 40 0 0 1 56.6 0z"/></svg>`,
  warn: `<svg viewBox="0 0 1024 1024" aria-hidden="true"><path fill-rule="evenodd" d="M449.2 223.6A72 72 0 0 1 574.8 223.6L883.6 772.7A72 72 0 0 1 820.9 880L203.1 880A72 72 0 0 1 140.4 772.7ZM476 344a36 36 0 0 1 72 0v232a36 36 0 0 1-72 0V344zm36 356a40 40 0 1 1 0 80 40 40 0 0 1 0-80z"/></svg>`,
  err: `<svg viewBox="0 0 1024 1024" aria-hidden="true"><path fill-rule="evenodd" d="M512 64a448 448 0 1 0 0 896 448 448 0 0 0 0-896zm0 176a48 48 0 0 1 48 48v224a48 48 0 0 1-96 0V288a48 48 0 0 1 48-48zm0 416a56 56 0 1 1 0 112 56 56 0 0 1 0-112z"/></svg>`,
  info: `<svg viewBox="0 0 1024 1024" aria-hidden="true"><path fill-rule="evenodd" d="M512 64a448 448 0 1 0 0 896 448 448 0 0 0 0-896zm0 176a56 56 0 1 1 0 112 56 56 0 0 1 0-112zm-48 208a48 48 0 0 1 96 0v184a48 48 0 0 1-96 0V448z"/></svg>`,
};

function renderPage({ tone = 'info', title, desc = '', hint = '', who = '', actionHref = '', actionText = '', autoOpen = '', chip = '' }) {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="theme-color" content="#00263C"><link rel="icon" type="image/png" href="${FAVICON_URI}"><title>${escapeHtml(title)} · oneDesign</title><style>${PAGE_CSS}</style></head>
<body><main class="card">${BRAND}<div class="card-body"><div class="badge ${tone}" aria-hidden="true">${ICONS[tone] || ICONS.info}</div>${who}<h1>${escapeHtml(title)}</h1>${desc ? `<p>${escapeHtml(desc)}</p>` : ''}${hint ? `<p class="hint">${escapeHtml(hint)}</p>` : ''}${actionHref ? `<div class="actions"><a class="btn" href="${escapeHtml(actionHref)}">${escapeHtml(actionText)}</a></div>` : ''}${chip ? `<div class="status" role="status"><span class="dot" aria-hidden="true"></span>${escapeHtml(chip)}</div>` : ''}</div></main>${autoOpen ? `<script>setTimeout(function(){window.location.href=${JSON.stringify(autoOpen)}},260)</script>` : ''}</body></html>`;
}

async function handleCallback(req, res, url) {
  const authCode = (url.searchParams.get('authCode') || url.searchParams.get('code') || '').trim();
  const sid = (url.searchParams.get('state') || '').trim();
  const entry = pending.get(sid);
  pending.delete(sid);
  if (!entry || entry.exp < Date.now()) {
    return html(res, 400, renderPage({
      tone: 'warn',
      title: '登录已过期',
      desc: '这次钉钉登录已超时或已失效。',
      hint: '请返回 oneDesign 桌面端重新发起钉钉登录。',
    }));
  }
  if (!authCode) {
    return html(res, 400, renderPage({
      tone: 'err',
      title: '缺少授权码',
      desc: '钉钉没有返回授权信息。',
      hint: '请返回 oneDesign 桌面端重新发起钉钉登录。',
    }));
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
    if (entry.returnOrigin) {
      const completeUrl = `${entry.returnOrigin}/api/auth/dingtalk/complete`
        + `?token=${encodeURIComponent(sessionToken)}`
        + `&state=${encodeURIComponent(entry.desktopState)}`;
      res.writeHead(302, { location: completeUrl });
      res.end();
      return;
    }
    const target = `onedesign://auth/callback?token=${encodeURIComponent(sessionToken)}&state=${encodeURIComponent(entry.desktopState)}`;
    const nick = String(me?.nick || '').trim();
    const avatarUrl = /^https?:\/\//.test(String(me?.avatarUrl || '')) ? String(me.avatarUrl) : '';
    const who = nick
      ? `<div class="who">${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" alt="" referrerpolicy="no-referrer">` : ''}<span>${escapeHtml(nick)}</span></div>`
      : '';
    return html(res, 200, renderPage({
      tone: 'ok',
      title: '登录成功',
      desc: '正在返回 oneDesign 桌面端…',
      hint: '如未自动跳转，请确认已安装 oneDesign 桌面端。',
      who,
      actionHref: target,
      actionText: '没有自动打开？点这里返回',
      autoOpen: target,
    }));
  } catch (err) {
    console.error('[onedesign-auth] callback failed:', err?.message || err);
    return html(res, 502, renderPage({
      tone: 'err',
      title: '钉钉登录失败',
      desc: '无法完成钉钉授权验证，可能是网络或服务暂时不可用。',
      hint: '请返回 oneDesign 桌面端重试。',
    }));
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
    return html(res, 200, renderPage({
      tone: 'info',
      title: 'oneDesign 登录服务',
      desc: '请从 oneDesign 桌面端发起钉钉登录。',
      chip: '服务运行正常',
    }));
  }
  json(res, 404, { error: 'not_found' });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[onedesign-auth] listening on :${PORT}`);
});
