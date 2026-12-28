import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@open-design/components';
import { useI18n } from '../i18n';
import { dingtalkStartBody } from '../lib/dingtalk-login';
import { openExternalTarget } from '../providers/registry';
import styles from './DingTalkLoginGate.module.css';

// 钉钉登录门槛：未登录时只显示登录卡片。登录走后端鉴权服务（onedesign.ztocc.work），
// 浏览器完成钉钉 OAuth 后经 onedesign:// deeplink 把 token 交回本地 daemon，
// 这里轮询 /api/auth/dingtalk/status 直到登录态就绪。
const POLL_INTERVAL_MS = 1500;

type GateState = 'checking' | 'login' | 'ready';

/** 本地地址（localhost / 127.0.0.1）默认跳过登录门槛；浏览器常驻服务构建（NEXT_PUBLIC_ONEDESIGN_SERVICE=1）不跳过。 */
function shouldBypassLogin(): boolean {
  if (typeof window === 'undefined') return false;
  if (process.env.NEXT_PUBLIC_ONEDESIGN_SERVICE === '1') return false;
  const host = window.location.hostname;
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
}

const TEXT = {
  checking: { zh: '正在检查登录状态…', en: 'Checking sign-in status…' },
  title: { zh: '登录 oneDesign', en: 'Sign in to oneDesign' },
  body: {
    zh: '使用钉钉账号登录后即可开始工作。项目与文档仍然保存在本机。',
    en: 'Sign in with your DingTalk account to get started. Projects and documents stay on this computer.',
  },
  button: { zh: '使用钉钉登录', en: 'Sign in with DingTalk' },
  waiting: {
    zh: '已在浏览器打开钉钉登录页，完成登录后会自动返回。',
    en: 'DingTalk sign-in is open in your browser and will return here after you finish.',
  },
  reopen: { zh: '重新打开登录页', en: 'Open the sign-in page again' },
  failed: {
    zh: '无法启动钉钉登录，请稍后重试。',
    en: 'Could not start DingTalk sign-in. Please try again.',
  },
} as const;

/** true = 已登录；false = 未登录；null = daemon 暂不可用（放行，让应用自己展示现有界面）。 */
async function readLoginStatus(): Promise<boolean | null> {
  try {
    const response = await fetch('/api/auth/dingtalk/status');
    if (!response.ok) return null;
    const body = (await response.json()) as { loggedIn?: boolean };
    return body?.loggedIn === true;
  } catch {
    return null;
  }
}

export function DingTalkLoginGate({ children }: { children: ReactNode }) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const text = (key: keyof typeof TEXT) => TEXT[key][zh ? 'zh' : 'en'];
  const [gate, setGate] = useState<GateState>(() => (shouldBypassLogin() ? 'ready' : 'checking'));
  const [waiting, setWaiting] = useState(false);
  const [failed, setFailed] = useState(false);
  const pollTimer = useRef<number | null>(null);

  const stopPolling = useCallback(() => {
    if (pollTimer.current != null) {
      window.clearInterval(pollTimer.current);
      pollTimer.current = null;
    }
  }, []);

  useEffect(() => {
    if (shouldBypassLogin()) return;
    let cancelled = false;
    const syncGate = () => {
      void readLoginStatus().then((loggedIn) => {
        if (cancelled) return;
        setGate(loggedIn === false ? 'login' : 'ready');
      });
    };
    syncGate();
    window.addEventListener('od:dingtalk-auth-changed', syncGate);
    return () => {
      cancelled = true;
      window.removeEventListener('od:dingtalk-auth-changed', syncGate);
    };
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const startPolling = useCallback(() => {
    if (pollTimer.current != null) return;
    pollTimer.current = window.setInterval(() => {
      void readLoginStatus().then((loggedIn) => {
        if (loggedIn === true) {
          stopPolling();
          setGate('ready');
        }
      });
    }, POLL_INTERVAL_MS);
  }, [stopPolling]);

  const beginLogin = useCallback(async () => {
    setFailed(false);
    setWaiting(true);
    try {
      const response = await fetch('/api/auth/dingtalk/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(dingtalkStartBody()),
      });
      if (!response.ok) throw new Error('start failed');
      const body = (await response.json()) as { url?: string };
      if (!body?.url) throw new Error('missing url');
      const opened = await openExternalTarget(body.url);
      if (!opened) throw new Error('open failed');
      startPolling();
    } catch {
      setWaiting(false);
      setFailed(true);
    }
  }, [startPolling]);

  if (gate === 'ready') return <>{children}</>;
  if (gate === 'checking') {
    return (
      <div className={styles.screen}>
        <p className={styles.checking} role="status">{text('checking')}</p>
      </div>
    );
  }
  return (
    <div className={styles.screen}>
      <div className={styles.card}>
        <div className={styles.logo} aria-hidden="true">oneDesign</div>
        <h1 className={styles.title}>{text('title')}</h1>
        <p className={styles.body}>{text('body')}</p>
        <Button
          className={styles.action}
          variant="primary"
          disabled={waiting}
          onClick={() => void beginLogin()}
        >
          {text('button')}
        </Button>
        {waiting ? <p className={styles.hint} role="status">{text('waiting')}</p> : null}
        {waiting && !failed ? (
          <button type="button" className={styles.link} onClick={() => void beginLogin()}>
            {text('reopen')}
          </button>
        ) : null}
        {failed ? <p className={styles.error} role="alert">{text('failed')}</p> : null}
      </div>
    </div>
  );
}
