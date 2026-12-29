// onePRD 分享到 AxureShare 的两个界面：分享面板（预览区左上角「分享」）与首页「我的分享」。
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/Icon';
import { copyToClipboard } from '../lib/copy-to-clipboard';
// 分享页要带走预览页的样式，所以这几个样式表必须随本模块一起加载。
import './ProjectPreviewPage.css';
import './ProjectFileTree.css';
import './editor.css';

export type SharePayload = {
  short_id: string;
  name: string;
  url: string;
  access_code: string;
  views: number;
  viewers: number;
  project_id: number | null;
  project_name: string | null;
  updated_at: string | null;
  created_at: string | null;
  created?: boolean;
  /** sha256 of the page as last uploaded; the daemon adds it to every share answer. */
  hash?: string;
  /** The page was the one already on the share host, so nothing was uploaded. */
  unchanged?: boolean;
};

type ProjectOption = { id: number; name: string };

const DIR_STORAGE_KEY = 'od.oneprdShare.projectId';

function readRememberedDir(): string {
  try { return localStorage.getItem(DIR_STORAGE_KEY) || ''; } catch { return ''; }
}

function rememberDir(dir: string): void {
  try { localStorage.setItem(DIR_STORAGE_KEY, dir); } catch { /* ignore */ }
}

const overlayStyle: React.CSSProperties = {
  position: 'fixed', inset: 0, background: 'rgba(15, 23, 42, 0.28)', display: 'flex',
  alignItems: 'center', justifyContent: 'center', zIndex: 10000,
};
const panelStyle: React.CSSProperties = {
  width: 'min(420px, calc(100vw - 32px))', maxHeight: 'calc(100vh - 48px)', overflow: 'auto',
  background: 'var(--bg, #fff)', color: 'var(--text, #0f172a)', borderRadius: 20, padding: 24,
  boxShadow: '0 24px 64px rgba(15, 23, 42, 0.28)', fontSize: 14, lineHeight: 1.6,
};
const titleStyle: React.CSSProperties = { margin: 0, fontSize: 22, lineHeight: 1.3, fontWeight: 650 };
const closeStyle: React.CSSProperties = {
  position: 'absolute', top: 18, right: 18, width: 32, height: 32, borderRadius: 8, border: 0,
  background: 'transparent', color: 'inherit', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
};
const rowTitleStyle: React.CSSProperties = { margin: 0, fontSize: 17, fontWeight: 600, lineHeight: 1.4 };
const hintStyle: React.CSSProperties = { margin: '4px 0 0', color: 'var(--text-muted, #64748b)', fontSize: 14 };
const primaryStyle: React.CSSProperties = {
  width: '100%', marginTop: 16, height: 48, borderRadius: 12, border: 0, cursor: 'pointer',
  background: 'var(--text-strong, #111)', color: 'var(--bg, #fff)', fontSize: 16, fontWeight: 600,
  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
};
const linkBoxStyle: React.CSSProperties = {
  marginTop: 16, height: 46, borderRadius: 12, border: '1px solid var(--border, #e5e7eb)',
  display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px', color: 'var(--text, #0f172a)',
  overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis',
};
const settingRowStyle: React.CSSProperties = {
  marginTop: 22, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12,
};
const selectStyle: React.CSSProperties = {
  maxWidth: 180, height: 36, padding: '0 10px', borderRadius: 10, border: '1px solid var(--border, #e5e7eb)',
  background: 'var(--bg-panel, #fff)', color: 'inherit', font: 'inherit', fontSize: 14,
};
const errorStyle: React.CSSProperties = { margin: '12px 0 0', color: '#dc2626' };
const buttonStyle: React.CSSProperties = {
  padding: '6px 12px', borderRadius: 8, border: '1px solid var(--border, #cbd5e1)', background: 'transparent',
  color: 'inherit', cursor: 'pointer', fontSize: 13,
};

/** 只打开 https（本机联调的 http 除外）：服务端返回的地址不拿来执行 javascript: 之类的协议。 */
export function openShareUrl(url: string): void {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return; }
  const local = parsed.protocol === 'http:' && (parsed.hostname === '127.0.0.1' || parsed.hostname === 'localhost');
  if (parsed.protocol !== 'https:' && !local) return;
  window.open(parsed.href, '_blank', 'noopener,noreferrer');
}

async function readShareError(response: Response): Promise<string> {
  const body = await response.json().catch(() => null) as {
    error?: { message?: string };
    message?: string;
  } | null;
  return body?.error?.message ?? body?.message ?? `HTTP ${response.status}`;
}

/** 分享页要和预览页一个样子：把应用里 pv-* / oneprd-* 的样式和当前主题变量原样带走。 */
export function collectPreviewCss(doc: Document = document): string {
  const rules: string[] = [];
  const hasPreviewClass = (selector: string) => /\.(pv|oneprd)-/.test(selector);
  const matches = (rule: CSSRule): boolean => {
    const styleRule = rule as CSSStyleRule;
    if (typeof styleRule.selectorText === 'string') return hasPreviewClass(styleRule.selectorText);
    return 'cssRules' in rule && Array.from((rule as CSSGroupingRule).cssRules).some(matches);
  };
  const walk = (list: CSSRuleList) => {
    for (const rule of Array.from(list)) {
      if (matches(rule)) rules.push(rule.cssText);
    }
  };
  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      walk(sheet.cssRules);
    } catch {
      // 跨域样式表读不到规则，跳过。
    }
  }
  const vars: string[] = [];
  const computed = doc.defaultView?.getComputedStyle(doc.documentElement);
  for (let index = 0; computed && index < computed.length; index += 1) {
    const name: string | undefined = computed[index];
    if (name?.startsWith('--')) vars.push(`${name}:${computed.getPropertyValue(name)}`);
  }
  return `:root{${vars.join(';')}}\n${rules.join('\n')}`;
}

function useAxureLogin(onLoggedIn: () => void) {
  const [waiting, setWaiting] = useState(false);
  const [error, setError] = useState('');
  const timer = useRef<number>();
  useEffect(() => () => window.clearInterval(timer.current), []);
  const start = useCallback(async () => {
    setError('');
    try {
      const response = await fetch('/api/oneprd/share/auth/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
      });
      if (!response.ok) throw new Error(await readShareError(response));
      const { url } = await response.json() as { url: string };
      window.open(url, '_blank', 'noopener,noreferrer');
      setWaiting(true);
      timer.current = window.setInterval(async () => {
        try {
          const cfg = await fetch('/api/oneprd/share/config').then((res) => res.json()) as { loggedIn?: boolean };
          if (!cfg.loggedIn) return;
          window.clearInterval(timer.current);
          setWaiting(false);
          onLoggedIn();
        } catch {
          // 继续轮询，直到授权回调写入 token
        }
      }, 1500);
    } catch (failure) {
      setError((failure as Error).message);
    }
  }, [onLoggedIn]);
  return { waiting, error, start };
}

function LoginPrompt({ onLoggedIn }: { onLoggedIn: () => void }) {
  const login = useAxureLogin(onLoggedIn);
  return (
    <div>
      <p style={{ margin: 0 }}>第一次分享前，需要用钉钉登录一次 AxureShare（之后不用再登录）。</p>
      <button type="button" style={primaryStyle} disabled={login.waiting} onClick={() => void login.start()}>
        {login.waiting ? <><Icon name="spinner" size={16} />等待钉钉授权…</> : '登录 AxureShare'}
      </button>
      {login.waiting ? <p style={hintStyle}>已在新页面打开钉钉授权，完成后会自动继续。</p> : null}
      {login.error ? <p style={errorStyle} role="alert">{login.error}</p> : null}
    </div>
  );
}

function Shell({ title, onClose, children }: {
  title: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return createPortal(
    <div style={overlayStyle} role="dialog" aria-modal="true" aria-label={title} onClick={(event) => {
      if (event.target === event.currentTarget) onClose();
    }}>
      <div style={{ ...panelStyle, position: 'relative' }}>
        <h2 style={titleStyle}>{title}</h2>
        <button type="button" style={closeStyle} onClick={onClose} aria-label="关闭"><Icon name="close" size={18} /></button>
        {children}
      </div>
    </div>,
    document.body,
  );
}

export function OneprdShareDialog({ projectId, path, onClose }: {
  projectId: string;
  path: string;
  onClose: () => void;
}) {
  const [phase, setPhase] = useState<'loading' | 'login' | 'ready' | 'uploading' | 'done' | 'error'>('loading');
  const [projects, setProjects] = useState<ProjectOption[]>([]);
  const [dirId, setDirId] = useState(readRememberedDir);
  const [result, setResult] = useState<SharePayload | null>(null);
  // What this project last shared. Until it is known the dialog cannot say
  // whether it is about to create a share or update one.
  const [shared, setShared] = useState<SharePayload | null | undefined>(undefined);
  const [outcome, setOutcome] = useState<'created' | 'updated' | 'unchanged' | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  const shareText = (share: SharePayload) => `${share.url} 访问密码：${share.access_code}`;

  // projectDir: null = 不改动目录（老分享保持原目录），'' = 移出目录，其余 = 目标目录 id。
  const upload = useCallback(async (projectDir: string | null, onlyIfChanged = false): Promise<SharePayload | null> => {
    setError('');
    setCopied(false);
    try {
      const body: { path: string; css: string; project_id?: number | null; onlyIfChanged?: boolean } = { path, css: collectPreviewCss() };
      if (projectDir !== null) body.project_id = projectDir === '' ? null : Number(projectDir);
      if (onlyIfChanged) body.onlyIfChanged = true;
      const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/oneprd/share`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (response.status === 401) { setPhase('login'); return null; }
      if (!response.ok) throw new Error(await readShareError(response));
      const data = await response.json() as SharePayload;
      setResult(data);
      setOutcome(data.unchanged ? 'unchanged' : data.created ? 'created' : 'updated');
      // 目录以服务端返回为准：老分享可能已经在某个目录里，不能显示成「不放入」。
      const actualDir = data.project_id === null || data.project_id === undefined ? '' : String(data.project_id);
      setDirId(actualDir);
      return data;
    } catch (failure) {
      setError((failure as Error).message);
      setPhase('error');
      return null;
    }
  }, [projectId, path]);

  const prepare = useCallback(async () => {
    setPhase('loading');
    setOutcome(null);
    try {
      const cfg = await fetch('/api/oneprd/share/config').then((res) => res.json()) as { loggedIn?: boolean };
      if (!cfg.loggedIn) { setPhase('login'); return; }
      const [dirs, existing] = await Promise.all([
        fetch('/api/oneprd/share/projects'),
        fetch(`/api/projects/${encodeURIComponent(projectId)}/oneprd/share`).catch(() => null),
      ]);
      if (dirs.status === 401) { setPhase('login'); return; }
      if (!dirs.ok) throw new Error(await readShareError(dirs));
      setProjects((await dirs.json() as { projects?: ProjectOption[] }).projects ?? []);
      // The daemon answers { shared: null } for a project that has nothing on
      // the share host. Any other answer, or none at all, leaves the question
      // open and the dialog falls back to making a share.
      const known = existing?.ok ? (await existing.json().catch(() => null)) as { shared?: SharePayload | null } | null : null;
      setShared(known?.shared ?? null);
      setPhase('ready');
    } catch (failure) {
      setError((failure as Error).message);
      setPhase('error');
    }
  }, [projectId]);

  useEffect(() => { void prepare(); }, [prepare]);

  const generate = async () => {
    setPhase('uploading');
    // 先按「不改动目录」上传：已有分享留在原目录；只有新建的分享才套用上次记住的目录。
    // 必须先读记忆再上传，上传回包里的目录不能反过来覆盖用户的偏好。
    const remembered = readRememberedDir();
    const first = await upload(null);
    if (!first) return;
    let final = first;
    if (first.created && remembered && projects.some((item) => String(item.id) === remembered)) {
      final = (await upload(remembered)) ?? first;
    }
    setShared(final);
    setPhase('done');
    setCopied(await copyToClipboard(`${final.url} 访问密码：${final.access_code}`));
  };

  // The project already has a share. The daemon uploads only if the page
  // differs from what the host holds, so this costs one small request when
  // nothing has changed.
  const update = async () => {
    setPhase('uploading');
    const latest = await upload(null, true);
    if (!latest) return;
    setShared(latest);
    setPhase('done');
    setCopied(await copyToClipboard(`${latest.url} 访问密码：${latest.access_code}`));
  };

  const changeDir = (next: string) => {
    setDirId(next);
    rememberDir(next);
    void upload(next);
  };

  const done = phase === 'done' && result ? result : null;
  const outcomeText = outcome === 'created' ? '已创建分享。'
    : outcome === 'unchanged' ? '内容没有变化，分享已是最新，没有重新上传。'
      : '已更新到最新版本，链接和密码不变。';
  const sharedWhen = shared?.updated_at ? new Date(shared.updated_at).toLocaleString() : '';
  return (
    <Shell title="分享" onClose={onClose}>
      <p style={{ ...hintStyle, marginTop: 22 }}>接收者可查看整个项目的 PRD 预览和原型，不包含对话和代码。</p>

      {phase === 'login' ? <div style={{ marginTop: 16 }}><LoginPrompt onLoggedIn={() => void prepare()} /></div> : null}
      {phase === 'loading' || phase === 'uploading' ? (
        <button type="button" style={{ ...primaryStyle, cursor: 'default' }} disabled aria-busy="true">
          <Icon name="spinner" size={16} />
          {phase === 'loading' ? '加载中…' : phase === 'uploading' && shared ? '检查是否有更新…' : '上传中…'}
        </button>
      ) : null}
      {phase === 'ready' && !shared ? (
        <button type="button" style={primaryStyle} onClick={() => void generate()}>
          <Icon name="upload" size={17} />生成并复制链接
        </button>
      ) : null}
      {phase === 'ready' && shared ? (
        <>
          <div style={linkBoxStyle} title={shared.url}>
            <Icon name="link" size={16} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{shared.url}</span>
          </div>
          <button type="button" style={primaryStyle} onClick={() => void update()}>
            <Icon name="upload" size={17} />更新分享
          </button>
          <p style={hintStyle} role="status">
            这个项目已经分享过，链接和密码不变。{sharedWhen ? `上次更新：${sharedWhen}。` : ''}内容有改动才会重新上传。
          </p>
        </>
      ) : null}
      {phase === 'error' ? (
        <>
          <p style={errorStyle} role="alert">{error}</p>
          <button type="button" style={primaryStyle} onClick={() => void prepare()}>重试</button>
        </>
      ) : null}
      {done ? (
        <>
          <div style={linkBoxStyle} title={done.url}>
            <Icon name="link" size={16} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{done.url}</span>
          </div>
          <button type="button" style={primaryStyle} onClick={() => void copyToClipboard(shareText(done)).then(setCopied)}>
            <Icon name="link" size={16} />{copied ? '已复制链接和访问密码' : '复制链接'}
          </button>
          <p style={hintStyle} role="status">{outcomeText}</p>
          <div style={settingRowStyle}>
            <div>
              <div style={rowTitleStyle}>访问密码</div>
              <p style={hintStyle}>钉钉已登录的同事免密，未登录的访问者输入这 4 位。</p>
            </div>
            <strong style={{ fontSize: 20, letterSpacing: 3, fontVariantNumeric: 'tabular-nums' }}>{done.access_code}</strong>
          </div>
          <div style={settingRowStyle}>
            <div>
              <div style={rowTitleStyle}>项目目录</div>
              <p style={hintStyle}>分享在 AxureShare 里放在哪个目录下。</p>
            </div>
            <select style={selectStyle} value={dirId} aria-label="项目目录" onChange={(event) => changeDir(event.target.value)}>
              <option value="">不放入目录</option>
              {projects.map((item) => <option key={item.id} value={String(item.id)}>{item.name}</option>)}
            </select>
          </div>
        </>
      ) : null}
    </Shell>
  );
}

export function MySharesPage() {
  const [loggedIn, setLoggedIn] = useState<boolean | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [shares, setShares] = useState<SharePayload[]>([]);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState('');
  const [copiedId, setCopiedId] = useState('');

  const load = useCallback(async () => {
    setError('');
    setLoaded(false);
    try {
      const cfg = await fetch('/api/oneprd/share/config').then((res) => res.json()) as { loggedIn?: boolean };
      setLoggedIn(Boolean(cfg.loggedIn));
      if (!cfg.loggedIn) return;
      const response = await fetch('/api/oneprd/shares');
      if (!response.ok) throw new Error(await readShareError(response));
      setShares((await response.json() as { shares?: SharePayload[] }).shares ?? []);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const resetCode = async (shortId: string) => {
    setBusyId(shortId);
    setError('');
    try {
      const response = await fetch(`/api/oneprd/shares/${encodeURIComponent(shortId)}/access-code`, { method: 'POST' });
      if (!response.ok) throw new Error(await readShareError(response));
      const updated = await response.json() as SharePayload;
      setShares((list) => list.map((item) => item.short_id === shortId ? updated : item));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const removeShare = async (shortId: string) => {
    if (!window.confirm('撤销后链接立即失效，确定撤销这个分享吗？')) return;
    setBusyId(shortId);
    setError('');
    try {
      const response = await fetch(`/api/oneprd/shares/${encodeURIComponent(shortId)}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(await readShareError(response));
      setShares((list) => list.filter((item) => item.short_id !== shortId));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusyId('');
    }
  };

  const copyLink = async (share: SharePayload) => {
    if (await copyToClipboard(`${share.url} 访问密码：${share.access_code}`)) {
      setCopiedId(share.short_id);
      window.setTimeout(() => setCopiedId(''), 1500);
    }
  };

  return (
    <section className="community-template-view" aria-labelledby="my-shares-title" data-testid="my-shares-page">
      <div className="community-template-view__header">
        <header className="community-template-view__hero">
          <div>
            <h1 id="my-shares-title" className="entry-section__title">我的分享</h1>
          </div>
        </header>
      </div>
      {loggedIn === null || (loggedIn && !loaded) ? <p style={hintStyle}>正在加载…</p> : null}
      {loggedIn === false ? (
        <div style={{ maxWidth: 420 }}>
          <LoginPrompt onLoggedIn={() => void load()} />
        </div>
      ) : null}
      {loggedIn && loaded && shares.length === 0 && !error ? (
        <div className="community-template-view__no-results">
          <p className="community-template-view__no-results-title">还没有分享</p>
          <p>在原型预览左上角或 PRD 文档里点「分享」，即可上传整个项目的最新版本。</p>
        </div>
      ) : null}
      {error ? <p style={errorStyle} role="alert">{error}</p> : null}
      <div className="community-template-grid">
        {loggedIn ? shares.map((share) => (
          <article key={share.short_id} className="community-template-card">
            <div className="community-template-card__plate">
              <div className="community-template-card__preview" style={{ '--template-accent': '#0f766e' } as CSSProperties} aria-hidden>
                <Icon name="link" size={36} />
              </div>
              <div className="community-template-card__actions">
                <button type="button" onClick={() => openShareUrl(share.url)}>
                  <Icon name="link" size={14} />打开
                </button>
                <button type="button" className="community-template-card__prompt-btn" onClick={() => void copyLink(share)}>
                  <Icon name="copy" size={14} />{copiedId === share.short_id ? '已复制' : '复制链接'}
                </button>
              </div>
            </div>
            <footer className="community-template-card__foot">
              <span className="community-template-card__title" title={share.name}>{share.name}</span>
              <span className="community-template-card__byline">
                <span className="community-template-card__avatar" aria-hidden>
                  {(share.project_name || share.name || '?').trim().charAt(0).toUpperCase()}
                </span>
                <span className="community-template-card__author">
                  {share.project_name ? `目录：${share.project_name}` : '未放入项目目录'}
                </span>
                <span className="community-template-card__meta">访问 {share.views} 次</span>
              </span>
              <span style={{ fontSize: 12, color: 'var(--text-muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={share.url}>{share.url}</span>
              <span style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                访问密码：<strong style={{ letterSpacing: 2 }}>{share.access_code}</strong>
                {share.updated_at ? ` · 更新于 ${new Date(share.updated_at).toLocaleString()}` : ''}
              </span>
              <span style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                <button type="button" style={buttonStyle} disabled={busyId === share.short_id} onClick={() => void resetCode(share.short_id)}>重置密码</button>
                <button type="button" style={{ ...buttonStyle, color: '#dc2626', borderColor: '#fca5a5' }} disabled={busyId === share.short_id} onClick={() => void removeShare(share.short_id)}>撤销</button>
              </span>
            </footer>
          </article>
        )) : null}
      </div>
    </section>
  );
}
