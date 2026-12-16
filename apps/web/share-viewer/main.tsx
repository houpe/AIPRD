// Standalone mount of the real "PRD 预览" page for shared links: the same
// ProjectPreviewPage component (阅读 / 画布 / 脑图), fed by data embedded in
// the shared HTML. Built by share-viewer/build.mjs into
// apps/web/public/oneprd-share/viewer.{js,css}.
import { createRoot } from 'react-dom/client';
import { I18nProvider } from '../src/i18n';
import { ProjectPreviewPage } from '../src/oneprd/ProjectPreviewPage';
import '../src/styles/tokens.css';
import '../src/styles/vercel.css';
import '../src/styles/base.css';
import '../src/styles/primitives.css';

const root = document.getElementById('oneprd-share-root');
if (root) {
  createRoot(root).render(
    <I18nProvider initial="zh-CN">
      <ProjectPreviewPage />
    </I18nProvider>,
  );
}
