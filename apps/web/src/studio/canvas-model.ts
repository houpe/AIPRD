import {
  findRealTagEnd,
  findRealTagOffset,
  HTML_TAG_PATTERNS,
} from '@open-design/contracts/runtime/html-injection-points';
import type { Bundle, Rule } from './types';

// Preview sandbox: scripts only, so prototype code can never read the host.
export const PREVIEW_SANDBOX = 'allow-scripts';
export const BADGE_SIZE = 22;
export const NODE_SIZE = { width: 176, height: 60 } as const;
const LAYER_GAP = 36;
const BADGE_STACK = 24;
const GAP_X = 72;
const PAD = 24;
const BADGE_GAP = 8;
export const PICK_HINT = '点选原型中的元素';

export function previewCsp(): string {
  return [
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    'img-src data: blob:',
    'media-src data: blob:',
    'font-src data:',
    "connect-src 'none'",
    "form-action 'none'",
    "frame-src 'none'",
    "base-uri 'none'",
  ].join('; ');
}

// Runs inside the sandbox. It never receives user text: it reads anchors off the
// document and only ever posts rectangles and anchors back.
const BRIDGE_SCRIPT = `(function () {
  /* aiprd-bridge */
  var pick = false, hovered = null, timer = 0;
  function union(map, anchor, r) {
    var old = map[anchor];
    if (!old) { map[anchor] = { anchor: anchor, x: r.x, y: r.y, width: r.width, height: r.height }; return; }
    var x1 = Math.min(old.x, r.x), y1 = Math.min(old.y, r.y);
    var x2 = Math.max(old.x + old.width, r.x + r.width);
    var y2 = Math.max(old.y + old.height, r.y + r.height);
    old.x = x1; old.y = y1; old.width = x2 - x1; old.height = y2 - y1;
  }
  function collect() {
    var map = {}, els = document.querySelectorAll('[data-aiprd]'), out = [];
    for (var i = 0; i < els.length; i++) {
      var anchor = els[i].getAttribute('data-aiprd');
      if (!anchor) continue;
      var r = els[i].getBoundingClientRect();
      if (!r.width && !r.height) continue;
      union(map, anchor, r);
    }
    for (var key in map) out.push(map[key]);
    return out;
  }
  function send() {
    if (timer) return;
    timer = requestAnimationFrame(function () {
      timer = 0;
      parent.postMessage({ type: 'anchors', rects: collect() }, '*');
    });
  }
  function simpleId(node) {
    var id = node && node.getAttribute ? node.getAttribute('id') : '';
    return id && /^[A-Za-z][\\w-]*$/.test(id) ? id : '';
  }
  // <seg> = tag when it is the only same-tag sibling, else tag:nth-of-type(n).
  function segOf(node) {
    var tag = node.tagName.toLowerCase(), count = 0, index = 0;
    var parent = node.parentElement;
    if (parent) {
      for (var i = 0; i < parent.children.length; i++) {
        var child = parent.children[i];
        if (child.tagName !== node.tagName) continue;
        count++;
        if (child === node) index = count;
      }
    }
    return count > 1 ? tag + ':nth-of-type(' + index + ')' : tag;
  }
  function pathOf(el) {
    var parts = [], node = el, scope = '';
    while (node && node.nodeType === 1) {
      var id = simpleId(node);
      if (id) { scope = '#' + id; break; }
      if (node === document.body) { parts.unshift('body'); break; }
      parts.unshift(segOf(node));
      node = node.parentElement;
    }
    var chain = parts.join('>');
    if (!chain) return scope ? '@' + scope : '';
    return scope ? '@' + scope + ' ' + chain : '@' + chain;
  }
  function resolve(anchor) {
    if (anchor.charAt(0) === '@') {
      try { return document.querySelector(anchor.slice(1)); } catch (e) { return null; }
    }
    var els = document.querySelectorAll('[data-aiprd]');
    for (var i = 0; i < els.length; i++) if (els[i].getAttribute('data-aiprd') === anchor) return els[i];
    return null;
  }
  function mark(el, on) {
    if (!el) return;
    if (on) { el.style.setProperty('outline', '2px solid #76adff'); el.style.setProperty('outline-offset', '1px'); }
    else { el.style.removeProperty('outline'); el.style.removeProperty('outline-offset'); }
  }
  function onMove(e) {
    if (!pick) return;
    var el = e.target && e.target.nodeType === 1 ? e.target : null;
    if (el === hovered) return;
    mark(hovered, false);
    hovered = el;
    mark(hovered, true);
  }
  function onDown(e) {
    if (!pick) return;
    e.preventDefault();
    e.stopPropagation();
    var el = e.target && e.target.nodeType === 1 ? e.target : null;
    if (!el) return;
    var anchor = el.getAttribute('data-aiprd') || pathOf(el);
    if (!anchor) return;
    if (!el.getAttribute('data-aiprd')) el.setAttribute('data-aiprd', anchor);
    mark(hovered, false);
    hovered = null;
    parent.postMessage({ type: 'picked', anchor: anchor }, '*');
    send();
  }
  window.addEventListener('message', function (e) {
    if (e.source !== parent) return;
    var d = e.data || {};
    if (d.type === 'probe' && Array.isArray(d.anchors)) {
      for (var i = 0; i < d.anchors.length; i++) {
        var a = d.anchors[i];
        if (typeof a !== 'string' || !a) continue;
        var el = resolve(a);
        if (el && !el.getAttribute('data-aiprd')) el.setAttribute('data-aiprd', a);
      }
      send();
    } else if (d.type === 'pick') {
      pick = !!d.on;
      document.documentElement.style.cursor = pick ? 'crosshair' : '';
      if (!pick) { mark(hovered, false); hovered = null; }
    } else if (d.type === 'focus' && typeof d.anchor === 'string') {
      var target = resolve(d.anchor);
      if (target && target.scrollIntoView) target.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  });
  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  window.addEventListener('scroll', send, true);
  window.addEventListener('resize', send);
  new MutationObserver(send).observe(document.documentElement, { subtree: true, childList: true, attributes: true });
  if (document.readyState === 'complete') send();
  else window.addEventListener('load', send);
})();`;

function insertAfter(html: string, pattern: RegExp, text: string): string {
  const at = findRealTagEnd(html, pattern);
  return at < 0 ? html : `${html.slice(0, at)}${text}${html.slice(at)}`;
}

function shell(html: string): string {
  const out = /^\s*<!doctype/i.test(html) ? html : `<!doctype html>\n${html}`;
  if (findRealTagOffset(out, HTML_TAG_PATTERNS.htmlOpen) >= 0) {
    return findRealTagOffset(out, HTML_TAG_PATTERNS.headOpen) >= 0
      ? out
      : insertAfter(out, HTML_TAG_PATTERNS.htmlOpen, '<head></head>');
  }
  return `<!doctype html><html><head></head><body>${out.replace(/^\s*<!doctype[^>]*>/i, '')}</body></html>`;
}

const CSP_META = `<meta http-equiv="Content-Security-Policy" content="${previewCsp()}">`;
const BRIDGE_TAG = `<script>${BRIDGE_SCRIPT}</script>`;

function stripOwn(html: string): string {
  return html.split(CSP_META).join('').split(BRIDGE_TAG).join('');
}

// Untrusted HTML can fake any marker text, so the policy is re-asserted first on every render.
export function buildPreviewDocument(html: string): string {
  const doc = insertAfter(shell(stripOwn(html)), HTML_TAG_PATTERNS.headOpen, CSP_META);
  const at = findRealTagOffset(doc, HTML_TAG_PATTERNS.bodyClose);
  return at < 0 ? `${doc}${BRIDGE_TAG}` : `${doc.slice(0, at)}${BRIDGE_TAG}${doc.slice(at)}`;
}

export type AnchorRect = { anchor: string; x: number; y: number; width: number; height: number };
export type Badge = { ruleId: string; number: number; anchor: string; x: number; y: number };

function toRect(raw: unknown): AnchorRect | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  const { anchor, x, y, width, height } = row;
  if (typeof anchor !== 'string' || anchor.length === 0 || anchor.length > 500) return null;
  if (![x, y, width, height].every((v) => typeof v === 'number' && Number.isFinite(v))) return null;
  return {
    anchor,
    x: x as number,
    y: y as number,
    width: width as number,
    height: height as number,
  };
}

export type BridgeMessage =
  | { type: 'anchors'; rects: AnchorRect[] }
  | { type: 'picked'; anchor: string };

// Anything that is not a well-formed message is dropped, not coerced.
export function readBridgeMessage(raw: unknown): BridgeMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const row = raw as Record<string, unknown>;
  if (row['type'] === 'picked') {
    const anchor = row['anchor'];
    if (typeof anchor !== 'string' || anchor.length === 0 || anchor.length > 500) return null;
    return { type: 'picked', anchor };
  }
  if (row['type'] === 'anchors') {
    const list: unknown[] = Array.isArray(row['rects']) ? row['rects'] : [];
    if (!Array.isArray(row['rects']) || list.length > 1000) return null;
    return { type: 'anchors', rects: list.map(toRect).filter((r): r is AnchorRect => r !== null) };
  }
  return null;
}

// Anchors must survive aiprd-validate (LIMITS.id); longer ones cannot be saved.
export const ANCHOR_MAX = 120;

export function anchorFits(anchor: string): boolean {
  return anchor.length > 0 && anchor.length <= ANCHOR_MAX;
}

// A rule is only "missing" once the frame has reported its anchors at least once.
export function reportableMissing(ready: boolean, missing: Rule[]): Rule[] {
  return ready ? missing : [];
}

export function isSelectorAnchor(anchor: string): boolean {
  return anchor.startsWith('@');
}

export function layoutBadges(
  rules: readonly Rule[],
  rects: readonly AnchorRect[],
  size: { width: number; height: number },
): { badges: Badge[]; missing: Rule[] } {
  const merged = new Map<string, AnchorRect>();
  for (const raw of rects) {
    const rect = toRect(raw);
    if (!rect || rect.width <= 0 || rect.height <= 0) continue;
    const old = merged.get(rect.anchor);
    if (!old) {
      merged.set(rect.anchor, { ...rect });
      continue;
    }
    const x = Math.min(old.x, rect.x);
    const y = Math.min(old.y, rect.y);
    merged.set(rect.anchor, {
      ...old,
      x,
      y,
      width: Math.max(old.x + old.width, rect.x + rect.width) - x,
      height: Math.max(old.y + old.height, rect.y + rect.height) - y,
    });
  }
  const badges: Badge[] = [];
  const missing: Rule[] = [];
  const taken = new Set<string>();
  for (const rule of [...rules].sort((a, b) => a.number - b.number)) {
    if (!rule.anchor) continue;
    const rect = merged.get(rule.anchor);
    if (!rect) {
      missing.push(rule);
      continue;
    }
    const maxX = Math.max(0, size.width - BADGE_SIZE);
    const maxY = Math.max(0, size.height - BADGE_SIZE);
    // A scrolled-away control gets no badge instead of one pinned to the frame edge.
    if (
      rect.x + rect.width <= 0 ||
      rect.y + rect.height <= 0 ||
      rect.x >= size.width ||
      rect.y >= size.height
    ) {
      continue;
    }
    const inside = (cx: number, cy: number) => cx >= 0 && cy >= 0 && cx <= maxX && cy <= maxY;
    const spots: [number, number][] = (
      [
        [rect.x + rect.width + BADGE_GAP, rect.y - BADGE_GAP],
        [rect.x - BADGE_SIZE - BADGE_GAP, rect.y - BADGE_GAP],
        [rect.x, rect.y - BADGE_SIZE - BADGE_GAP],
        [rect.x, rect.y + rect.height + BADGE_GAP],
      ] as [number, number][]
    ).filter(([cx, cy]) => inside(cx, cy));
    const first = spots[0];
    let x = first ? first[0] : Math.min(Math.max(rect.x, 0), maxX);
    let y = first ? first[1] : Math.min(Math.max(rect.y, 0), maxY);
    // Collisions move to the next free side, then stack, staying off the edges.
    for (let i = 0; i < 12 && taken.has(`${x}:${y}`); i += 1) {
      const spot = spots[i + 1];
      if (spot) {
        x = spot[0];
        y = spot[1];
        continue;
      }
      const down = y + BADGE_STACK;
      y = down <= maxY ? down : Math.max(y - BADGE_STACK, 0);
    }
    taken.add(`${x}:${y}`);
    badges.push({ ruleId: rule.id, number: rule.number, anchor: rule.anchor, x, y });
  }
  return { badges, missing };
}

export type PositionedNode = { id: string; label: string; ruleIds: string[]; x: number; y: number };

// Deterministic top-down layout: roots on top, cycles and leftovers on a last row.
// Levels are centered on one column so branches stay readable in a tall narrow canvas.
export function graphLayout(
  nodes: Bundle['nodes'],
  edges: Bundle['edges'],
): { nodes: PositionedNode[]; edges: Bundle['edges'] } {
  const ids = new Set(nodes.map((n) => n.id));
  const valid = edges.filter((e) => ids.has(e.from) && ids.has(e.to) && e.from !== e.to);
  const depth = new Map<string, number>();
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, number>();
  for (const e of valid) {
    outgoing.set(e.from, [...(outgoing.get(e.from) ?? []), e.to]);
    incoming.set(e.to, (incoming.get(e.to) ?? 0) + 1);
  }
  // Only nodes that actually start a path are roots; isolated nodes fall to the last row.
  const queue = nodes
    .filter((n) => !incoming.get(n.id) && (outgoing.get(n.id)?.length ?? 0) > 0)
    .map((n) => n.id);
  const seeded = queue.length > 0 ? queue : nodes.slice(0, 1).map((n) => n.id);
  for (const id of seeded) depth.set(id, 0);
  for (let i = 0; i < seeded.length; i += 1) {
    const id = seeded[i];
    if (id === undefined) continue;
    const base = depth.get(id) ?? 0;
    for (const next of outgoing.get(id) ?? []) {
      if (depth.has(next)) continue;
      depth.set(next, base + 1);
      seeded.push(next);
    }
  }
  let maxDepth = 0;
  for (const value of depth.values()) maxDepth = Math.max(maxDepth, value);
  const levels = new Map<number, string[]>();
  for (const node of nodes) {
    const level = depth.get(node.id) ?? maxDepth + 1;
    levels.set(level, [...(levels.get(level) ?? []), node.id]);
  }
  let span = 0;
  for (const list of levels.values()) {
    span = Math.max(span, list.length * NODE_SIZE.width + Math.max(0, list.length - 1) * GAP_X);
  }
  const placed: PositionedNode[] = nodes.map((node) => {
    const level = depth.get(node.id) ?? maxDepth + 1;
    const list = levels.get(level) ?? [];
    const index = list.indexOf(node.id);
    const rowWidth = list.length * NODE_SIZE.width + Math.max(0, list.length - 1) * GAP_X;
    return {
      ...node,
      x: PAD + (span - rowWidth) / 2 + index * (NODE_SIZE.width + GAP_X),
      y: PAD + level * (NODE_SIZE.height + LAYER_GAP),
    };
  });
  return { nodes: placed, edges: valid };
}

export function nextRuleNumber(rules: readonly Rule[]): number {
  return rules.reduce((max, rule) => Math.max(max, rule.number), 0) + 1;
}

export function createRule(rules: readonly Rule[], anchor: string): Rule {
  const number = nextRuleNumber(rules);
  const ids = new Set(rules.map((r) => r.id));
  let id = `r${number}`;
  for (let i = 2; ids.has(id); i += 1) id = `r${number}-${i}`;
  return { id, number, title: '', detail: '', acceptance: '', status: 'draft', anchor };
}

export function rebindAnchor(bundle: Bundle, ruleId: string, anchor: string): Bundle {
  return { ...bundle, rules: bundle.rules.map((r) => (r.id === ruleId ? { ...r, anchor } : r)) };
}

export function ruleByAnchor(rules: readonly Rule[], anchor: string): Rule | undefined {
  return rules.find((r) => r.anchor === anchor);
}

export type DocDraft = { background: string; goal: string };

export function toDocDraft(bundle: Bundle): DocDraft {
  return { background: bundle.background, goal: bundle.goal };
}

export function applyDoc(bundle: Bundle, draft: DocDraft): Bundle {
  return { ...bundle, background: draft.background, goal: draft.goal };
}

// shortcut: same-title designs count as one document until the host carries a real id.
export function isDocumentSwitch(prev: Bundle, next: Bundle): boolean {
  return prev.title !== next.title;
}

export function changedRuleIds(base: Bundle, next: Bundle): string[] {
  const before = new Map(base.rules.map((r) => [r.id, r]));
  return next.rules
    .filter((rule) => {
      const old = before.get(rule.id);
      return (
        !old ||
        old.title !== rule.title ||
        old.detail !== rule.detail ||
        old.acceptance !== rule.acceptance ||
        old.status !== rule.status ||
        old.anchor !== rule.anchor
      );
    })
    .map((rule) => rule.id);
}

export function summarizeChange(base: Bundle, next: Bundle): string {
  const parts: string[] = [];
  if (base.background !== next.background) parts.push('背景');
  if (base.goal !== next.goal) parts.push('目标');
  const rules = changedRuleIds(base, next).length;
  if (rules > 0) parts.push(`${rules} 条规则`);
  if (JSON.stringify(base.nodes) !== JSON.stringify(next.nodes)) parts.push('流程节点');
  if (JSON.stringify(base.edges) !== JSON.stringify(next.edges)) parts.push('流程连线');
  return parts.length === 0 ? '无改动' : `更新 PRD：${parts.join('、')}`;
}

// Only rule text goes to the model; the HTML source is never pasted in.
export function buildSyncPrompt(next: Bundle, ruleIds: readonly string[]): string {
  const lines = next.rules
    .filter((r) => ruleIds.includes(r.id))
    .map(
      (r) =>
        `- 规则${r.number}「${r.title}」：${r.detail}${r.acceptance ? `（验收：${r.acceptance}）` : ''}`,
    );
  return [
    '把原型同步到最新需求，只改动下列规则涉及的范围，其他已确认内容保持不变。',
    ...lines,
  ].join('\n');
}

function nextNodeId(nodes: Bundle['nodes']): string {
  const ids = new Set(nodes.map((n) => n.id));
  let i = nodes.length + 1;
  while (ids.has(`n${i}`)) i += 1;
  return `n${i}`;
}

export function addNode(bundle: Bundle, label: string): Bundle {
  const node = { id: nextNodeId(bundle.nodes), label, ruleIds: [] };
  return { ...bundle, nodes: [...bundle.nodes, node] };
}

export function renameNode(bundle: Bundle, id: string, label: string): Bundle {
  return { ...bundle, nodes: bundle.nodes.map((n) => (n.id === id ? { ...n, label } : n)) };
}

export function removeNode(bundle: Bundle, id: string): Bundle {
  return {
    ...bundle,
    nodes: bundle.nodes.filter((n) => n.id !== id),
    edges: bundle.edges.filter((e) => e.from !== id && e.to !== id),
  };
}

export function addEdge(bundle: Bundle, from: string, to: string, label: string): Bundle {
  const ids = new Set(bundle.nodes.map((n) => n.id));
  const exists = bundle.edges.some((e) => e.from === from && e.to === to);
  if (from === to || !ids.has(from) || !ids.has(to) || exists) return bundle;
  return { ...bundle, edges: [...bundle.edges, { from, to, label }] };
}

export function removeEdge(bundle: Bundle, index: number): Bundle {
  if (index < 0 || index >= bundle.edges.length) return bundle;
  return { ...bundle, edges: bundle.edges.filter((_, i) => i !== index) };
}
