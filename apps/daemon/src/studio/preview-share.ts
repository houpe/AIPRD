// Shared "PRD 预览" page built around the REAL app viewer: the page embeds
// the preview data (pages payload, standalone prototype HTML, project doc)
// and the prebuilt ProjectPreviewPage bundle (apps/web/share-viewer), so the
// shared link renders the same 阅读 / 画布 / 脑图 views as the in-app preview.
// Everything user-supplied travels in one escaped JSON block; the viewer
// reads it through a fetch shim because the page has no backend.

const CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src data: blob:",
  "media-src data: blob:",
  "font-src data:",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join('; ');

// Installed before the viewer bundle runs: answers every daemon request from
// the embedded data and neutralises the History API (opaque origin throws).
const BOOT = String.raw`(function () {
  var data = JSON.parse(document.getElementById('oneprd-share-data').textContent);
  window.__ONEPRD_SHARE_PARAMS__ = { projectId: data.projectId, page: data.initialPath || '' };
  function json(body) { return Promise.resolve(new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })); }
  function text(body, type) { return Promise.resolve(new Response(body, { status: 200, headers: { 'content-type': type } })); }
  function missing() { return Promise.resolve(new Response('', { status: 404 })); }
  window.fetch = function (input) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var path = url;
    try { path = decodeURIComponent(new URL(url, 'https://share.invalid/').pathname); } catch (e) {}
    if (/^\/api\/projects\/[^/]+\/oneprd\/pages$/.test(path)) return json(data.payload);
    var raw = /^\/api\/projects\/[^/]+\/raw\/(.+)$/.exec(path);
    if (raw) {
      var rel = raw[1];
      if (rel === 'oneprd-project.json') return data.projectDoc == null ? missing() : text(data.projectDoc, 'application/json');
      if (Object.prototype.hasOwnProperty.call(data.raw, rel)) return text(data.raw[rel], /\.json$/i.test(rel) ? 'application/json' : /\.md$/i.test(rel) ? 'text/markdown; charset=utf-8' : 'text/html; charset=utf-8');
      return missing();
    }
    return missing();
  };
  try {
    history.replaceState = function () {};
    history.pushState = function () {};
  } catch (e) {}
})();`;

function escapeHtml(value: string): string {
  const map: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return value.replace(/[&<>"']/gu, (char) => map[char] as string);
}

export type ViewerShareInput = {
  projectId: string;
  projectName: string;
  /** Same shape as GET /api/projects/:id/oneprd/pages. */
  payload: {
    project: { id: string; name: string };
    pages: unknown[];
    markdownFiles?: Array<{ path: string; title: string }>;
  };
  /** Standalone prototype HTML keyed by page path. */
  raw: Record<string, string>;
  /** Raw text of oneprd-project.json, or null when the project has none. */
  projectDoc: string | null;
  viewerJs: string;
  viewerCss: string;
  initialPath?: string;
};

export function viewerShareDocument(input: ViewerShareInput): string {
  const data = JSON.stringify({
    projectId: input.projectId,
    initialPath: input.initialPath ?? '',
    payload: input.payload,
    raw: input.raw,
    projectDoc: input.projectDoc,
  }).replace(/[<>]/gu, (char) => (char === '<' ? '\\u003c' : '\\u003e'));
  // Inline scripts/CSS must not be able to close their own element.
  // `</script` and `<!--` both change how the HTML parser tokenizes an inline
  // script (the latter can swallow the closing tag); escape them in place.
  const viewerJs = input.viewerJs
    .replace(/<\/script/giu, '<\\/script')
    .replace(/<!--/gu, '\\x3C!--');
  const viewerCss = input.viewerCss.replace(/<\//gu, '<\\/');
  return `<!doctype html>
<html lang="zh-CN" data-theme="light">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(input.projectName)} · PRD 预览</title>
<style>${viewerCss}</style>
</head>
<body>
<div id="oneprd-share-root"></div>
<script type="application/json" id="oneprd-share-data">${data}</script>
<script>${BOOT}</script>
<script>${viewerJs}</script>
</body>
</html>`;
}
