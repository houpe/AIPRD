// Standalone mount of the real "PRD 预览" page for shared links: the same
// ProjectPreviewPage component (阅读 / 画布 / 脑图), fed by data embedded in
// the shared HTML. Built by share-viewer/build.mjs into
// apps/web/public/oneprd-share/viewer.{js,css}.
import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Moon, Sun } from 'lucide-react';
import { I18nProvider } from '../src/i18n';
import { ProjectPreviewPage } from '../src/oneprd/ProjectPreviewPage';
import '../src/styles/tokens.css';
import '../src/styles/vercel.css';
import '../src/styles/base.css';
import '../src/styles/primitives.css';

type Theme = 'light' | 'dark';

function initialTheme(): Theme {
  const current = document.documentElement.dataset.theme;
  if (current === 'dark' || current === 'light') return current;
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
}

// 分享页的明暗切换：固定在左下角，切换 <html data-theme>，样式跟着 vercel.css 的主题变量走。
// 沙箱页面没有本地存储，刷新后回到当前系统的明暗偏好。
function ShareThemeToggle() {
  const [theme, setTheme] = useState<Theme>(() => {
    const start = initialTheme();
    document.documentElement.dataset.theme = start;
    return start;
  });
  const toggle = () => {
    const next: Theme = theme === 'dark' ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    setTheme(next);
  };
  return (
    <button
      type="button"
      data-testid="share-theme-toggle"
      aria-label={theme === 'dark' ? '切换到明亮模式' : '切换到暗黑模式'}
      title={theme === 'dark' ? '切换到明亮模式' : '切换到暗黑模式'}
      onClick={toggle}
      style={{
        position: 'fixed', left: 16, bottom: 16, zIndex: 50,
        display: 'inline-flex', alignItems: 'center', gap: 6, height: 32, padding: '0 12px',
        borderRadius: 999, border: '1px solid var(--border)', background: 'var(--bg-panel)',
        color: 'var(--text-strong)', font: 'inherit', fontSize: 12, fontWeight: 600,
        cursor: 'pointer', boxShadow: '0 2px 8px rgba(0, 0, 0, 0.12)',
      }}
    >
      {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
      {theme === 'dark' ? '明亮' : '暗黑'}
    </button>
  );
}

const root = document.getElementById('oneprd-share-root');
if (root) {
  createRoot(root).render(
    <I18nProvider initial="zh-CN">
      <ProjectPreviewPage />
      <ShareThemeToggle />
    </I18nProvider>,
  );
}
