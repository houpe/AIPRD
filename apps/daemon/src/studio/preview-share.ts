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
  // A page's repeated blocks were stored once and left a placeholder behind;
  // put them back before the viewer sees the page. A page without placeholders
  // is returned as it is, so data written before this exists still loads.
  function expand(html, rel) {
    if (data.sharedBlocks) {
      html = html.replace(/\uE000(\d+)\uE001/g, function (_, index) { return data.sharedBlocks[+index]; });
    }
    if (data.sharedScripts) {
      html = html.replace(/\uE100(\d+)\uE101/g, function (_, index) {
        var group = data.sharedScripts[+index];
        return group.pre + (group.mids[rel] || '') + group.suf;
      });
    }
    return html;
  }
  window.fetch = function (input) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    var path = url;
    try { path = decodeURIComponent(new URL(url, 'https://share.invalid/').pathname); } catch (e) {}
    if (/^\/api\/projects\/[^/]+\/oneprd\/pages$/.test(path)) return json(data.payload);
    var raw = /^\/api\/projects\/[^/]+\/raw\/(.+)$/.exec(path);
    if (raw) {
      var rel = raw[1];
      if (rel === 'oneprd-project.json') return data.projectDoc == null ? missing() : text(data.projectDoc, 'application/json');
      if (Object.prototype.hasOwnProperty.call(data.raw, rel)) return text(expand(data.raw[rel], rel), /\.json$/i.test(rel) ? 'application/json' : /\.md$/i.test(rel) ? 'text/markdown; charset=utf-8' : 'text/html; charset=utf-8');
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

/*
 * The pages of a project carry the same big inline blocks over and over: a
 * spec-data <script>, a shared <style>, near-identical framework bundles. A
 * shared page used to carry every copy; a 28-page project came to 19.7 MB and
 * is refused above 25 MB. Each block is now stored once and named inside the
 * page by a placeholder, which the boot shim expands before the viewer sees
 * the page. The page stays one file and needs nothing from the share host.
 */

/** The smallest inline block worth storing apart from its pages (characters). */
const MIN_SHARED_BLOCK = 10_000;
/** Below this a near-identical script is left alone: too little to save. */
const MIN_SHARED_SCRIPT = 40_000;
/** Private-use characters: they cannot turn up in a page by accident. */
const BLOCK_OPEN = '\uE000';
const BLOCK_CLOSE = '\uE001';
const SCRIPT_OPEN = '\uE100';
const SCRIPT_CLOSE = '\uE101';
const ANY_MARKER = /[\uE000\uE001\uE100\uE101]/u;
/** An inline block, ended where the HTML parser would end it. */
const INLINE_BLOCK = /<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const SHARED_PART_AT_LEAST = 0.5;

export type SharedRaw = {
  raw: Record<string, string>;
  sharedBlocks?: string[];
  sharedScripts?: Array<{ pre: string; suf: string; mids: Record<string, string> }>;
};

function commonPrefixLength(a: string, b: string, limit: number): number {
  let index = 0;
  while (index < limit && a.charCodeAt(index) === b.charCodeAt(index)) index += 1;
  return index;
}

function commonSuffixLength(a: string, b: string, limit: number): number {
  let count = 0;
  while (count < limit && a.charCodeAt(a.length - 1 - count) === b.charCodeAt(b.length - 1 - count)) count += 1;
  return count;
}

/**
 * Stores what the project's HTML pages repeat once, leaving a placeholder in
 * each page. Nothing else in `raw` is touched, and a project with nothing to
 * share comes back as it went in, without the fields the page would have to
 * carry. Expanding the placeholders gives every page back exactly as it was.
 */
export function dedupeSharedRaw(source: Record<string, string>): SharedRaw {
  const pages = new Map<string, string>();
  for (const [name, html] of Object.entries(source)) {
    if (/\.html?$/iu.test(name)) pages.set(name, html);
  }
  // A page that already holds a marker could not tell its own text from a placeholder.
  for (const html of pages.values()) {
    if (ANY_MARKER.test(html)) return { raw: source };
  }

  // Identical blocks on two or more pages are stored once.
  const copies = new Map<string, Set<string>>();
  for (const [name, html] of pages) {
    for (const block of html.match(INLINE_BLOCK) ?? []) {
      if (block.length < MIN_SHARED_BLOCK) continue;
      const names = copies.get(block) ?? new Set<string>();
      names.add(name);
      copies.set(block, names);
    }
  }
  const sharedBlocks: string[] = [];
  for (const [block, names] of copies) {
    if (names.size < 2) continue;
    const placeholder = BLOCK_OPEN + sharedBlocks.length + BLOCK_CLOSE;
    sharedBlocks.push(block);
    for (const name of names) pages.set(name, (pages.get(name) ?? '').split(block).join(placeholder));
  }

  // What is left of the large scripts often differs between pages only in a
  // short middle: one group keeps what they share, each page only its own part.
  // Only a page's largest script is grouped, so a page has at most one part per group.
  const largest = new Map<string, string>();
  for (const [name, html] of pages) {
    for (const block of html.match(INLINE_BLOCK) ?? []) {
      if (block.length >= MIN_SHARED_SCRIPT && /^<script\b/i.test(block)
        && block.length > (largest.get(name)?.length ?? 0)) largest.set(name, block);
    }
  }
  const sharedScripts: NonNullable<SharedRaw['sharedScripts']> = [];
  const grouped = new Set<string>();
  for (const [anchorName, anchor] of largest) {
    if (grouped.has(anchorName)) continue;
    const group = [...largest].filter(([name, text]) => !grouped.has(name)
      && Math.abs(text.length - anchor.length) <= anchor.length / 4);
    if (group.length < 2) continue;
    const shortest = Math.min(...group.map(([, text]) => text.length));
    let head = shortest;
    let tail = shortest;
    for (const [, text] of group) {
      head = Math.min(head, commonPrefixLength(anchor, text, head));
      tail = Math.min(tail, commonSuffixLength(anchor, text, tail));
    }
    if (head + tail > shortest) tail = Math.max(0, shortest - head);
    // Two scripts that merely start and end alike are not worth a group.
    if (head + tail < shortest * SHARED_PART_AT_LEAST) continue;
    const index = sharedScripts.length;
    const mids: Record<string, string> = {};
    for (const [name, text] of group) {
      mids[name] = text.slice(head, text.length - tail);
      grouped.add(name);
      pages.set(name, (pages.get(name) ?? '').split(text).join(SCRIPT_OPEN + index + SCRIPT_CLOSE));
    }
    sharedScripts.push({ pre: anchor.slice(0, head), suf: tail > 0 ? anchor.slice(anchor.length - tail) : '', mids });
  }

  if (sharedBlocks.length === 0 && sharedScripts.length === 0) return { raw: source };
  const raw = { ...source };
  for (const [name, html] of pages) raw[name] = html;
  return {
    raw,
    ...(sharedBlocks.length > 0 ? { sharedBlocks } : {}),
    ...(sharedScripts.length > 0 ? { sharedScripts } : {}),
  };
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
  const shared = dedupeSharedRaw(input.raw);
  const data = JSON.stringify({
    projectId: input.projectId,
    initialPath: input.initialPath ?? '',
    payload: input.payload,
    raw: shared.raw,
    projectDoc: input.projectDoc,
    ...(shared.sharedBlocks ? { sharedBlocks: shared.sharedBlocks } : {}),
    ...(shared.sharedScripts ? { sharedScripts: shared.sharedScripts } : {}),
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
