// Turn a page rendered inside the in-workspace browser into a single editable
// HTML file: clone the live DOM with computed styles inline (survives
// cross-origin stylesheets whose cssRules are unreadable), inline readable
// stylesheet rules, drop scripts, and materialize canvases. Used by the
// 新建 → 拷贝页面 and the browser toolbar copy button.

import { findRealTagOffset, HTML_TAG_PATTERNS } from '@open-design/contracts/runtime/html-injection-points';

export const COPIED_PAGES_DIR = 'copied-pages';

export interface CopiedPageCapture {
  title: string;
  url: string;
  html: string;
}

export function isCopiedPageCapture(value: unknown): value is CopiedPageCapture {
  if (!value || typeof value !== 'object') return false;
  const capture = value as Partial<CopiedPageCapture>;
  return (
    typeof capture.html === 'string'
    && capture.html.length > 0
    && typeof capture.url === 'string'
    && typeof capture.title === 'string'
  );
}

/** `copied-pages/<slug>.html`, auto-suffixed so an existing page is never overwritten. */
export function copiedPageFilePath(files: Array<{ name: string }>, title: string, url: string): string {
  const base = slugifyCopiedPageName(title) || slugifyCopiedPageName(hostOf(url)) || 'page';
  const existing = new Set(files.map((file) => file.name.toLowerCase()));
  for (let index = 1; index < 1000; index += 1) {
    const name = `${COPIED_PAGES_DIR}/${index === 1 ? base : `${base}-${index}`}.html`;
    if (!existing.has(name.toLowerCase())) return name;
  }
  return `${COPIED_PAGES_DIR}/${base}-${Date.now()}.html`;
}

/** Merge a snapshot into one self-contained static HTML (scripts and remote stylesheets stripped). */
export function composeCopiedPageHtml(archive: { title: string; url: string; html: string; css: string }): CopiedPageCapture {
  const title = archive.title.trim() || hostOf(archive.url) || 'page';
  let html = archive.html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/<link\b[^>]*rel\s*=\s*["']?stylesheet["']?[^>]*>/gi, '');
  const style = archive.css.trim()
    ? `<style>\n${archive.css.replace(/<\/style/gi, '<\\/style')}\n</style>\n`
    : '';
  const headClose = findRealTagOffset(html, HTML_TAG_PATTERNS.headClose);
  html = headClose >= 0
    ? `${html.slice(0, headClose)}${style}${html.slice(headClose)}`
    : `<!DOCTYPE html>\n<html><head><meta charset="utf-8">${style}</head><body>${html}</body></html>`;
  return { title, url: archive.url, html };
}

// Runs inside the guest page. Clones the rendered DOM, writing the selected
// computed styles inline per element so the copy keeps its look even when the
// site's stylesheets are cross-origin (cssRules throw). Readable stylesheet
// rules are appended too. Scripts / inline handlers / iframes are neutralised.
export const COPIED_PAGE_INLINE_SCRIPT = `(() => {
  const MAX_NODES = 50000;
  const SKIP_TAGS = new Set(['script', 'noscript', 'template', 'link', 'base', 'meta', 'style']);
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const INHERITED = new Set([
    'color', 'cursor', 'direction', 'font-family', 'font-size', 'font-style',
    'font-variant', 'font-variant-caps', 'font-variant-east-asian',
    'font-variant-ligatures', 'font-variant-numeric', 'font-weight',
    'font-feature-settings', 'font-kerning', 'font-optical-sizing', 'font-stretch',
    'font-synthesis', 'letter-spacing', 'line-height', 'list-style-image',
    'list-style-position', 'list-style-type', 'text-align', 'text-align-last',
    'text-indent', 'text-justify', 'text-transform', 'text-shadow', 'white-space',
    'word-break', 'word-spacing', 'word-wrap', 'overflow-wrap', 'visibility',
    'quotes', 'border-collapse', 'border-spacing', 'caption-side', 'empty-cells',
    'orphans', 'widows', 'writing-mode', 'text-orientation', 'hyphens', 'tab-size',
    'text-rendering', '-webkit-font-smoothing', '-webkit-text-fill-color',
    '-webkit-text-stroke-color', '-webkit-text-stroke-width', 'fill',
    'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
    'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
    'stroke-dashoffset', 'clip-rule', 'marker-start', 'marker-mid', 'marker-end',
    'paint-order', 'shape-rendering', 'text-anchor', 'dominant-baseline',
    'color-interpolation', 'color-interpolation-filters', 'pointer-events',
    'user-select', '-webkit-user-select',
  ]);
  const SKIP_PROP_PREFIXES = ['animation', 'transition'];
  let nodeCount = 0;
  let truncated = false;

  const shadowHost = document.createElement('copied-baseline');
  shadowHost.setAttribute('aria-hidden', 'true');
  shadowHost.style.cssText = 'all:initial;position:fixed;left:-99999px;top:0;width:0;height:0;overflow:hidden;pointer-events:none';
  const shadowRoot = shadowHost.attachShadow ? shadowHost.attachShadow({ mode: 'open' }) : null;
  if (shadowRoot) document.documentElement.appendChild(shadowHost);
  const baselineCache = new Map();
  const explicitSizes = new WeakMap();

  function probeSizes() {
    const nodes = [document.documentElement, document.body].concat(Array.from(document.querySelectorAll('*')));
    for (const el of nodes) {
      if (!el || el.namespaceURI === SVG_NS) continue;
      const tag = el.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag) || tag === 'iframe' || tag === 'frame' || tag === 'canvas') continue;
      const prev = el.getAttribute('style');
      const cs = window.getComputedStyle(el);
      const h0 = parseFloat(cs.height);
      const w0 = parseFloat(cs.width);
      const parent = el.parentElement;
      const parentDisplay = parent ? window.getComputedStyle(parent).display : '';
      el.style.setProperty('transition', 'none', 'important');
      el.style.setProperty('height', 'auto', 'important');
      el.style.setProperty('width', 'auto', 'important');
      el.style.setProperty('block-size', 'auto', 'important');
      el.style.setProperty('inline-size', 'auto', 'important');
      // Grid/flex stretch can keep an auto-sized item at its container's
      // cross size; release both axes so explicit CSS sizes are measurable.
      // Never apply align-self to abspos boxes: it changes top/bottom stretch sizing.
      if (/flex|grid/.test(parentDisplay)) {
        el.style.setProperty('align-self', 'flex-start', 'important');
        el.style.setProperty('justify-self', 'start', 'important');
      }
      const autoCs = window.getComputedStyle(el);
      const h1 = parseFloat(autoCs.height);
      const w1 = parseFloat(autoCs.width);
      if (prev === null) el.removeAttribute('style'); else el.setAttribute('style', prev);
      const hAuto = Number.isFinite(h0) && (!Number.isFinite(h1) || Math.abs(h0 - h1) <= 0.5);
      const wAuto = Number.isFinite(w0) && (!Number.isFinite(w1) || Math.abs(w0 - w1) <= 0.5);
      // Flex/grid children can report the same auto size only because their
      // siblings/container constrain them; keep explicit sizes so pruning
      // one item cannot collapse the rest of the row.
      const flexChild = /flex|grid/.test(parentDisplay);
      explicitSizes.set(el, {
        h: flexChild || !hAuto,
        w: flexChild || !wAuto,
      });
    }
  }

  function readBaseline(probe) {
    const cs = window.getComputedStyle(probe);
    const baseline = {};
    for (let i = 0; i < cs.length; i += 1) {
      const prop = cs[i];
      baseline[prop] = cs.getPropertyValue(prop);
    }
    return baseline;
  }

  function preloadBaselines() {
    const seen = new Set();
    const probes = [];
    function addProbe(tag, isSvg, type) {
      const key = (isSvg ? 'svg:' : '') + tag + (type ? ':' + type : '');
      if (seen.has(key)) return;
      seen.add(key);
      const probe = isSvg
        ? document.createElementNS(SVG_NS, tag)
        : document.createElement(tag);
      if (type) probe.setAttribute('type', type);
      (shadowRoot || shadowHost).appendChild(probe);
      probes.push({ key, probe });
    }
    addProbe('html', false, '');
    addProbe('body', false, '');
    for (const el of Array.from(document.querySelectorAll('*'))) {
      const tag = el.tagName.toLowerCase();
      if (SKIP_TAGS.has(tag) || tag === 'iframe' || tag === 'frame') continue;
      if (tag === 'canvas') { addProbe('canvas', false, ''); continue; }
      const type = (tag === 'input' || tag === 'button')
        ? (el.getAttribute('type') || '').toLowerCase()
        : '';
      addProbe(tag, el.namespaceURI === SVG_NS, type);
    }
    for (const el of Array.from(document.querySelectorAll('[style]'))) {
      const st = el.style;
      for (let i = 0; i < st.length; i += 1) {
        const prop = st[i];
        if (prop.slice(0, 2) !== '--') usedStyleProps.add(prop);
      }
    }
    for (const { key, probe } of probes) {
      baselineCache.set(key, readBaseline(probe));
    }
  }

  function getBaseline(tag, isSvg, type) {
    const key = (isSvg ? 'svg:' : '') + tag + (type ? ':' + type : '');
    const cached = baselineCache.get(key);
    if (cached) return cached;
    const probe = isSvg
      ? document.createElementNS(SVG_NS, tag)
      : document.createElement(tag);
    if (type) probe.setAttribute('type', type);
    (shadowRoot || shadowHost).appendChild(probe);
    const baseline = readBaseline(probe);
    baselineCache.set(key, baseline);
    return baseline;
  }

  const styleRules = [];
  const styleRefs = new Map();

  const SKIP_PROPS = new Set([
    'd', '-webkit-locale',
    'text-emphasis-color', 'text-emphasis-position', 'text-emphasis-style',
  ]);
  const CURRENT_COLOR_PROPS = new Set([
    'outline-color', 'text-decoration-color', 'column-rule-color', 'caret-color',
    '-webkit-text-fill-color',
  ]);
  const LOGICAL_PROP = /^(border|margin|padding|inset)-(block|inline)|^border-(start|end)-(start|end)-radius$/;
  const UA_OVERRIDE_TAGS = new Set(['button', 'input', 'select', 'textarea', 'option', 'optgroup', 'fieldset', 'legend', 'meter', 'progress', 'table', 'td', 'th', 'caption', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'small', 'big', 'sub', 'sup', 'code', 'pre', 'kbd', 'samp', 'tt', 'b', 'strong', 'i', 'em', 'u', 's', 'strike', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'hr']);
  const usedStyleProps = new Set();
  const ALWAYS_PROPS = new Set([
    'display', 'position', 'top', 'right', 'bottom', 'left', 'z-index', 'float', 'clear', 'box-sizing', 'content',
    'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height',
    'inline-size', 'block-size', 'min-inline-size', 'min-block-size', 'max-inline-size', 'max-block-size',
    'margin-top', 'margin-right', 'margin-bottom', 'margin-left',
    'padding-top', 'padding-right', 'padding-bottom', 'padding-left',
    'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width',
    'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style',
    'border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color',
    'border-top-left-radius', 'border-top-right-radius', 'border-bottom-left-radius', 'border-bottom-right-radius',
    'border-collapse', 'border-spacing', 'border-radius',
    'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'justify-content',
    'align-items', 'align-content', 'align-self', 'justify-items', 'justify-self', 'gap', 'row-gap', 'column-gap', 'order',
    'grid-template-columns', 'grid-template-rows', 'grid-auto-flow', 'grid-column', 'grid-row',
    'grid-auto-columns', 'grid-auto-rows', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end',
    'font-family', 'font-size', 'font-weight', 'font-style', 'font-variant', 'line-height',
    'letter-spacing', 'word-spacing', 'text-align', 'text-align-last', 'text-indent', 'text-justify',
    'text-transform', 'text-decoration-line', 'text-decoration-color', 'text-decoration-style', 'text-shadow',
    'white-space', 'word-break', 'overflow-wrap', 'word-wrap', 'hyphens', 'tab-size',
    'color', 'background-color', 'background-image', 'background-position', 'background-size',
    'background-repeat', 'background-clip', 'background-origin',
    'opacity', 'visibility', 'overflow', 'overflow-x', 'overflow-y', 'overflow-block', 'overflow-inline',
    'box-shadow', 'text-overflow', 'vertical-align', 'transform', 'transform-origin', 'translate', 'rotate', 'scale',
    'filter', 'clip-path', 'perspective', 'perspective-origin', 'backdrop-filter', 'mix-blend-mode',
    'list-style-type', 'list-style-position', 'list-style-image', 'caption-side', 'empty-cells', 'orphans', 'widows',
    'writing-mode', 'text-orientation', 'direction', 'unicode-bidi', 'pointer-events', 'cursor',
    'fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-linecap',
    'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray', 'stroke-dashoffset', 'clip-rule',
    'color-interpolation', 'color-interpolation-filters', 'paint-order', 'shape-rendering',
    'marker-start', 'marker-mid', 'marker-end', 'text-anchor', 'dominant-baseline',
    'object-fit', 'object-position', 'aspect-ratio', 'resize', 'table-layout',
    'outline-color', 'outline-style', 'outline-width', 'outline-offset',
    '-webkit-text-fill-color', '-webkit-text-stroke-color', '-webkit-text-stroke-width',
    '-webkit-font-smoothing', '-webkit-user-select', 'user-select', 'view-transition-name', 'rx', 'ry',
    'white-space-collapse', 'text-wrap-mode', 'border-image-source', 'border-image-slice',
    'border-image-width', 'border-image-outset', 'border-image-repeat', '-webkit-box-orient',
    '-webkit-line-clamp', 'mask-image', 'mask-size', 'mask-repeat', 'mask-position', 'mask-origin',
    'mask-clip', 'mask-composite', 'mask-mode', 'mask-type', 'color-scheme', 'scrollbar-width',
    'scrollbar-color', 'column-count', 'column-width', 'column-rule-color', 'column-rule-style',
    'column-rule-width', 'break-inside', 'font-variant-caps', 'font-variant-ligatures',
    'font-variant-numeric', 'font-variant-east-asian', 'font-variant-alternates',
    'text-decoration-thickness', 'appearance', 'accent-color', 'field-sizing', 'line-break',
    'zoom', 'text-rendering', 'font-feature-settings', 'font-kerning', 'font-optical-sizing',
    'font-stretch', 'font-synthesis', 'quotes',
  ]);

  function isIrrelevantProp(prop, ctx) {
    if (prop.slice(0, 2) === '--') return true;
    if (SKIP_PROPS.has(prop)) return true;
    if (prop === 'perspective-origin') return ctx.perspective === 'none';
    if (prop === 'transform-origin') {
      return ctx.transform === 'none' && ctx.translate === 'none' && ctx.rotate === 'none' && ctx.scale === 'none';
    }
    if (ctx.writing === 'horizontal-tb' && LOGICAL_PROP.test(prop)) return true;
    if (/^border-(top|right|bottom|left)-color$/.test(prop)) {
      const side = prop.split('-')[1];
      if (ctx['border-' + side] === 'none') return true;
    }
    if (prop === 'text-decoration-color' && ctx.decoration === 'none') return true;
    if (prop === 'column-rule-color' && ctx.columnRule === 'none') return true;
    if (/^outline-(color|width|offset)$/.test(prop) && ctx.outline === 'none') return true;
    return false;
  }

  const PROP_NAMES = [];
  const PROP_INHERITED = [];
  const PROP_KIND = [];
  const PROP_CURRENT_COLOR = [];
  let stylePropsReady = false;
  // Kinds: 0 normal, 1 logical, 2..5 border side colors, 6 perspective-origin,
  // 7 transform-origin, 8 text-decoration-color, 9 column-rule-color, 10 outline color/width/offset.
  function getStyleProps() {
    if (stylePropsReady) return;
    stylePropsReady = true;
    const set = new Set();
    for (const bl of baselineCache.values()) {
      for (const prop in bl) {
        if (prop.slice(0, 2) === '--' || SKIP_PROPS.has(prop)) continue;
        if (!ALWAYS_PROPS.has(prop)) continue;
        let skip = false;
        for (const prefix of SKIP_PROP_PREFIXES) {
          if (prop.indexOf(prefix) === 0) { skip = true; break; }
        }
        if (!skip) set.add(prop);
      }
    }
    for (const prop of set) {
      let kind = 0;
      if (prop === 'perspective-origin') kind = 6;
      else if (prop === 'transform-origin') kind = 7;
      else if (prop === 'text-decoration-color') kind = 8;
      else if (prop === 'column-rule-color') kind = 9;
      else if (prop === 'outline-color' || prop === 'outline-width' || prop === 'outline-offset') kind = 10;
      else if (LOGICAL_PROP.test(prop)) kind = 1;
      else {
        const m = /^border-(top|right|bottom|left)-color$/.exec(prop);
        if (m) kind = 2 + ['top', 'right', 'bottom', 'left'].indexOf(m[1]);
      }
      PROP_NAMES.push(prop);
      PROP_INHERITED.push(INHERITED.has(prop));
      PROP_KIND.push(kind);
      PROP_CURRENT_COLOR.push(CURRENT_COLOR_PROPS.has(prop));
    }
  }

  function buildStyleText(cs, parentCs, baseline, tag, explicit) {
    getStyleProps();
    const decls = [];
    const hasUaOverride = UA_OVERRIDE_TAGS.has(tag);
    const writing = cs['writing-mode'];
    const color = cs['color'];
    for (let i = 0; i < PROP_NAMES.length; i += 1) {
      const kind = PROP_KIND[i];
      if (kind) {
        if (kind === 1 && writing === 'horizontal-tb') continue;
        if (kind === 2 && cs['border-top-style'] === 'none') continue;
        if (kind === 3 && cs['border-right-style'] === 'none') continue;
        if (kind === 4 && cs['border-bottom-style'] === 'none') continue;
        if (kind === 5 && cs['border-left-style'] === 'none') continue;
        if (kind === 6 && cs['perspective'] === 'none') continue;
        if (kind === 7 && cs['transform'] === 'none' && cs['translate'] === 'none' && cs['rotate'] === 'none' && cs['scale'] === 'none') continue;
        if (kind === 8 && cs['text-decoration-line'] === 'none') continue;
        if (kind === 9 && cs['column-rule-style'] === 'none') continue;
        if (kind === 10 && cs['outline-style'] === 'none') continue;
      }
      const prop = PROP_NAMES[i];
      if (writing === 'horizontal-tb' && /^(?:min-|max-)?(?:block|inline)-size$/.test(prop)) continue;
      const value = cs[prop];
      if (!value) continue;
      if ((PROP_CURRENT_COLOR[i] || prop === '-webkit-text-stroke-color') && value === color) continue;
      const isWidth = prop === 'width' || prop === 'inline-size';
      const isHeight = prop === 'height' || prop === 'block-size';
      if (isWidth && explicit && !explicit.w) continue;
      if (isHeight && explicit && !explicit.h) continue;
      // min-width/height resolve to 0px on the block baseline probe but to
      // 'auto' on flex/grid items; always emit them to preserve flex shrink.
      const force = isWidth || isHeight || prop === 'min-width' || prop === 'min-height';
      if (!force) {
        const baseValue = baseline[prop];
        if (PROP_INHERITED[i]) {
          if (parentCs && value === parentCs[prop]) {
            if (!hasUaOverride || (baseValue !== undefined && value === baseValue)) continue;
          }
        } else if (baseValue !== undefined) {
          if (value === baseValue) continue;
        } else if (parentCs && value === parentCs[prop] && value === baseValue) {
          continue;
        }
      }
      decls.push(prop + ':' + value);
    }
    if (!decls.length) return '';
    return decls.join(';');
  }

  function getStyleRef(cs, parentCs, baseline, tag, explicit) {
    const text = buildStyleText(cs, parentCs, baseline, tag, explicit);
    if (!text) return '';
    const existing = styleRefs.get(text);
    if (existing) return existing;
    const name = 's' + (styleRules.length + 1);
    styleRefs.set(text, name);
    styleRules.push('[data-cp="' + name + '"]{' + text + '}');
    return name;
  }

  const pseudoRefs = new Map();
  const pseudoRules = [];
  const pseudoBaselines = {};

  function readPseudoBaseline(pseudo) {
    const probe = document.createElement('div');
    (shadowRoot || shadowHost).appendChild(probe);
    const cs = window.getComputedStyle(probe, pseudo);
    const bl = {};
    for (let i = 0; i < cs.length; i += 1) {
      const prop = cs[i];
      bl[prop] = cs.getPropertyValue(prop);
    }
    if (probe.parentNode) probe.parentNode.removeChild(probe);
    return bl;
  }

  function stylePseudo(el, node, pseudo, attr, parentCs, tag) {
    const ps = window.getComputedStyle(node, pseudo);
    const content = ps.content;
    if (!content || content === 'none' || content === 'normal') return;
    if (ps.display === 'none') return;
    if (!pseudoBaselines[pseudo]) pseudoBaselines[pseudo] = readPseudoBaseline(pseudo);
    baselineCache.set('pseudo' + pseudo, pseudoBaselines[pseudo]);
    const text = buildStyleText(ps, parentCs, pseudoBaselines[pseudo], tag, { w: true, h: true });
    if (!text) return;
    const key = pseudo + '{' + text;
    let id = pseudoRefs.get(key);
    if (!id) {
      id = (pseudo === '::before' ? 'b' : 'a') + (pseudoRefs.size + 1);
      pseudoRefs.set(key, id);
      pseudoRules.push('[' + attr + '="' + id + '"]' + pseudo + '{' + text + '}');
    }
    el.setAttribute(attr, id);
  }

  function styleElement(el, cs, parentCs, baseline, tag, explicit) {
    const ref = getStyleRef(cs, parentCs, baseline, tag, explicit);
    if (ref) el.setAttribute('data-cp', ref);
  }

  function placeholder(node, label) {
    const div = document.createElement('div');
    div.setAttribute('data-copied-placeholder', label);
    div.textContent = label;
    const r = node.getBoundingClientRect();
    div.style.cssText = 'width:' + Math.max(1, Math.round(r.width)) + 'px;height:' + Math.max(1, Math.round(r.height)) + 'px;display:flex;align-items:center;justify-content:center;border:1px dashed #bbb;color:#888;font-size:12px;background:#f5f5f5;box-sizing:border-box;overflow:hidden;padding:0';
    return div;
  }

  function resolveUrl(value) {
    if (!value || value.charAt(0) === '#' || /^(data:|blob:|https?:|mailto:|tel:|javascript:)/i.test(value)) return value;
    try { return new URL(value, location.href).href; } catch (_) { return value; }
  }

  function copyAttrs(node, el, tag) {
    for (const attr of Array.from(node.attributes || [])) {
      const name = attr.name;
      if (/^on/i.test(name) || name === 'style' || name === 'nonce' || name === 'integrity') continue;
      if ((name === 'data-cp' && /^s\\d+$/.test(attr.value))
        || (name === 'data-cpb' && /^b\\d+$/.test(attr.value))
        || (name === 'data-cpa' && /^a\\d+$/.test(attr.value))) continue;
      if (tag === 'img' && (name === 'srcset' || name === 'sizes' || name === 'loading' || name === 'decoding')) continue;
      let value = attr.value;
      if (tag === 'img' && name === 'src') {
        value = node.currentSrc || node.src || value;
      } else if (tag === 'a' && name === 'href') {
        value = resolveUrl(value);
      } else if ((tag === 'img' || tag === 'source' || tag === 'video' || tag === 'audio') && (name === 'src' || name === 'poster')) {
        value = resolveUrl(value);
      } else if ((tag === 'use' || tag === 'image') && (name === 'href' || name === 'xlink:href')) {
        value = resolveUrl(value);
      }
      try {
        if (attr.namespaceURI) el.setAttributeNS(attr.namespaceURI, name, value);
        else el.setAttribute(name, value);
      } catch (_) {}
    }
  }

  function copyNode(node, parentCs, inForm) {
    if (node.nodeType === 3) return document.createTextNode(node.nodeValue || '');
    if (node.nodeType !== 1) return null;
    if (truncated) return null;
    nodeCount += 1;
    if (nodeCount > MAX_NODES) { truncated = true; return null; }
    const tag = node.tagName.toLowerCase();
    const typeKey = (tag === 'input' || tag === 'button')
      ? (node.getAttribute('type') || '').toLowerCase()
      : '';
    if (SKIP_TAGS.has(tag)) return null;
    if (tag === 'iframe' || tag === 'frame') {
      const frameCs = window.getComputedStyle(node);
      const frameRect = node.getBoundingClientRect();
      if (frameCs.display === 'none' || frameCs.visibility === 'hidden' || frameRect.width < 2 || frameRect.height < 2) return null;
      return placeholder(node, 'iframe 占位');
    }
    // Fixed copy rule: hidden subtrees are dead weight in a static capture.
    if (window.getComputedStyle(node).display === 'none') return null;
    // Fixed copy rule: drop text-free watermark/text-background layers.
    const label = (node.id || '') + ' ' + (node.getAttribute('class') || '');
    if (/watermark|water-mark/i.test(label) && !(node.textContent || '').trim()) return null;
    const isSvg = node.namespaceURI === SVG_NS;
    if (isSvg && tag === 'symbol' && node.id && !referencedIds.has(node.id)) return null;
    if (isSvg && tag === 'svg' && node.children.length > 0) {
      const symbolsOnly = Array.from(node.children).every((child) => (
        child.namespaceURI === SVG_NS
        && child.tagName.toLowerCase() === 'symbol'
      ));
      if (symbolsOnly && !Array.from(node.children).some((child) => child.id && referencedIds.has(child.id))) return null;
    }
    if (tag === 'canvas') {
      try {
        const img = document.createElement('img');
        img.src = node.toDataURL('image/png');
        img.setAttribute('alt', '');
        const cs = window.getComputedStyle(node);
        styleElement(img, cs, parentCs, getBaseline('canvas', false, ''), 'canvas', { w: true, h: true });
        return img;
      } catch (_) {
        return placeholder(node, 'canvas');
      }
    }
    const nestedForm = tag === 'form' && inForm;
    const outTag = nestedForm ? 'div' : tag;
    const el = isSvg
      ? document.createElementNS(SVG_NS, node.tagName)
      : document.createElement(outTag);
    if (nestedForm) el.setAttribute('data-copied-form', '');
    copyAttrs(node, el, tag);
    if (tag === 'dialog' && typeof node.open === 'boolean') {
      if (node.open) el.setAttribute('open', '');
      else el.removeAttribute('open');
    }
    if (tag === 'input') {
      const type = (node.getAttribute('type') || 'text').toLowerCase();
      if (type === 'checkbox' || type === 'radio') {
        if (node.checked) el.setAttribute('checked', '');
        else el.removeAttribute('checked');
      } else if (type !== 'file' && type !== 'password' && node.value) {
        el.setAttribute('value', node.value);
      }
    }
    if (tag === 'option') {
      if (node.selected) el.setAttribute('selected', '');
      else el.removeAttribute('selected');
    }
    const cs = window.getComputedStyle(node);
    styleElement(el, cs, parentCs, getBaseline(tag, isSvg, typeKey), tag, explicitSizes.get(node) || { w: true, h: true });
    if (!isSvg) {
      stylePseudo(el, node, '::before', 'data-cpb', cs, tag);
      stylePseudo(el, node, '::after', 'data-cpa', cs, tag);
    }
    if (tag === 'textarea') {
      el.textContent = node.value;
      return el;
    }
    const childInForm = inForm || tag === 'form';
    for (const child of Array.from(node.childNodes)) {
      const copy = copyNode(child, cs, childInForm);
      if (copy) el.appendChild(copy);
    }
    return el;
  }

  function splitSelectors(selectorText) {
    const out = [];
    let depth = 0;
    let start = 0;
    for (let i = 0; i < selectorText.length; i += 1) {
      const ch = selectorText.charAt(i);
      if (ch === '(' || ch === '[') depth += 1;
      else if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        out.push(selectorText.slice(start, i).trim());
        start = i + 1;
      }
    }
    out.push(selectorText.slice(start).trim());
    return out.filter(Boolean);
  }

  function hasPseudoElement(selector) {
    return /::|:before\\b|:after\\b|:first-line\\b|:first-letter\\b|:placeholder\\b|:marker\\b|:file-selector-button\\b|:backdrop\\b/i.test(selector);
  }

  // Fixed copy rule: keep original pseudo-element rules only when their base selector still matches.
  function selectorMatches(selector) {
    const base = selector.replace(/::?(?:[-a-z]+)\\b/gi, '').trim();
    if (!base) return true;
    try {
      return !!document.querySelector(base);
    } catch (_) {
      return true;
    }
  }

  function matchingPseudoSelectors(selectorText) {
    return splitSelectors(selectorText)
      .filter(hasPseudoElement)
      .filter((selector) => !/^\\[data-(?:cpb|cpa)="[ab]\\d+"\\]::/.test(selector.trim()))
      .filter(selectorMatches);
  }

  // Generated computed rules already resolve var(), so keep only custom properties reachable from retained pseudo/font rules.
  const neededVars = new Set();
  const customValues = [];
  const referencedIds = new Set();

  function addIdRefs(text) {
    if (!text || text.indexOf('#') < 0) return;
    const re = /url\\(\\s*['"]?#([^'")\\s]+)/g;
    let match;
    while ((match = re.exec(text))) referencedIds.add(match[1]);
  }

  function collectReferencedIds(cssText) {
    for (const el of Array.from(document.querySelectorAll('*'))) {
      for (const attr of Array.from(el.attributes)) {
        const value = attr.value || '';
        if ((attr.name === 'href' || attr.name.slice(-5) === ':href') && value.charAt(0) === '#') {
          referencedIds.add(value.slice(1));
        }
        addIdRefs(value);
      }
    }
    addIdRefs(cssText);
  }

  function collectVarRefs(text) {
    const re = /var\\(\\s*(--[\\w-]+)/g;
    let match;
    while ((match = re.exec(text))) neededVars.add(match[1]);
  }

  function scanVars(rule) {
    if (!rule) return;
    if (typeof rule.selectorText === 'string' && rule.style) {
      if (rule.style.length && matchingPseudoSelectors(rule.selectorText).length) {
        collectVarRefs(rule.style.cssText);
      }
      for (let i = 0; i < rule.style.length; i += 1) {
        const name = rule.style[i];
        if (name.slice(0, 2) !== '--') continue;
        const value = rule.style.getPropertyValue(name);
        if (value) customValues.push([name, value]);
      }
      return;
    }
    if (typeof CSSRule !== 'undefined' && rule.type === CSSRule.FONT_FACE_RULE) {
      collectVarRefs(rule.cssText || '');
      return;
    }
    if (typeof CSSRule !== 'undefined' && rule.type === CSSRule.KEYFRAMES_RULE) return;
    if (rule.cssRules && rule.cssRules.length) {
      for (const child of Array.from(rule.cssRules)) scanVars(child);
    }
  }

  function resolveNeededVars() {
    let changed = true;
    while (changed) {
      changed = false;
      for (const [name, value] of customValues) {
        if (!neededVars.has(name)) continue;
        const before = neededVars.size;
        collectVarRefs(value);
        if (neededVars.size !== before) changed = true;
      }
    }
  }

  function customDeclarations(style) {
    const parts = [];
    for (let i = 0; i < style.length; i += 1) {
      const name = style[i];
      if (name.slice(0, 2) !== '--' || !neededVars.has(name)) continue;
      const value = style.getPropertyValue(name);
      if (!value) continue;
      parts.push(name + ':' + value + (style.getPropertyPriority(name) ? ' !important' : ''));
    }
    return parts.join(';');
  }

  function filterRule(rule) {
    if (!rule) return '';
    if (rule.style) {
      for (let i = 0; i < rule.style.length; i += 1) {
        const prop = rule.style[i];
        if (prop.slice(0, 2) !== '--') usedStyleProps.add(prop);
      }
    }
    if (typeof rule.selectorText === 'string') {
      const out = [];
      const pseudoSelectors = matchingPseudoSelectors(rule.selectorText);
      if (pseudoSelectors.length && rule.style && rule.style.length) {
        out.push(pseudoSelectors.join(',') + '{' + rule.style.cssText + '}');
      }
      const custom = rule.style ? customDeclarations(rule.style) : '';
      if (custom) out.push(rule.selectorText + '{' + custom + '}');
      return out.join('\\n');
    }
    if (typeof CSSRule !== 'undefined' && rule.type === CSSRule.FONT_FACE_RULE) {
      return rule.cssText || '';
    }
    if (typeof CSSRule !== 'undefined' && rule.type === CSSRule.KEYFRAMES_RULE) return '';
    if (rule.cssRules && rule.cssRules.length) {
      const inner = Array.from(rule.cssRules).map(filterRule).filter(Boolean).join('\\n');
      if (!inner) return '';
      const text = rule.cssText || '';
      const brace = text.indexOf('{');
      const head = brace >= 0 ? text.slice(0, brace + 1) : '';
      if (!head) return inner;
      return head + '\\n' + inner + '\\n}';
    }
    return '';
  }

  function absolutizeCss(cssText) {
    if (cssText.indexOf('url(') < 0) return cssText;
    return cssText.replace(/url\\(\\s*(['"]?)([^'")]+)\\1\\s*\\)/g, (match, quote, url) => {
      if (/^(data:|blob:|https?:|#)/i.test(url)) return match;
      try {
        const abs = new URL(url, location.href).href.replace(/"/g, '%22');
        return 'url("' + abs + '")';
      } catch (_) {
        return match;
      }
    });
  }

  function escapeAttr(value) {
    return String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  }

  let bodyHtml = '';
  let css = '';
  try {
    probeSizes();
    preloadBaselines();
    const retainedCss = [];
    const sheets = Array.from(document.styleSheets || []);
    for (const sheet of sheets) {
      try {
        const rules = sheet.cssRules;
        if (!rules) continue;
        for (const rule of Array.from(rules)) scanVars(rule);
      } catch (_) {}
    }
    resolveNeededVars();
    for (const sheet of sheets) {
      try {
        const rules = sheet.cssRules;
        if (!rules) continue;
        for (const rule of Array.from(rules)) {
          const kept = filterRule(rule);
          if (kept) retainedCss.push(kept);
        }
      } catch (_) {
        // Cross-origin sheet: per-element computed styles already carry the look.
      }
    }
    collectReferencedIds(retainedCss.join('\\n'));
    const htmlCs = window.getComputedStyle(document.documentElement);
    const htmlRef = getStyleRef(htmlCs, null, getBaseline('html', false, ''), 'html', explicitSizes.get(document.documentElement));
    const bodyClone = copyNode(document.body, htmlCs, false);
    css = absolutizeCss(retainedCss.join('\\n'));
    if (styleRules.length) {
      css = css ? css + '\\n' + styleRules.join('\\n') : styleRules.join('\\n');
    }
    if (pseudoRules.length) {
      const pseudoCss = pseudoRules.join('\\n');
      css = css ? css + '\\n' + pseudoCss : pseudoCss;
    }
    const htmlEl = document.createElement('html');
    copyAttrs(document.documentElement, htmlEl, 'html');
    if (htmlRef) htmlEl.setAttribute('data-cp', htmlRef);
    const htmlAttrs = Array.from(htmlEl.attributes)
      .map((attr) => ' ' + attr.name + '="' + escapeAttr(attr.value) + '"')
      .join('');
    const titleText = String(document.title || '').replace(/\\s+/g, ' ').trim();
    const safeTitle = titleText.replace(/[<>&]/g, '');
    bodyHtml = bodyClone ? bodyClone.outerHTML : (document.body ? document.body.innerHTML : '');
    const styleBlock = css
      ? '<style>\\n' + css.replace(/<\\/style/gi, '<\\\\/style') + '\\n</style>'
      : '';
    const html = '<!DOCTYPE html>\\n<html' + htmlAttrs + '><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + safeTitle + '</title>' + styleBlock + '</head>' + bodyHtml + '</html>';
    return { title: titleText || location.hostname, url: location.href, html, css: '', truncated };
  } catch (_) {
    bodyHtml = document.body ? document.body.innerHTML : '';
    const titleText = String(document.title || '').replace(/[<>&]/g, '');
    const html = '<!DOCTYPE html>\\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + titleText + '</title></head>' + bodyHtml + '</html>';
    return { title: titleText || location.hostname, url: location.href, html, css: '' };
  } finally {
    if (shadowHost.parentNode) shadowHost.parentNode.removeChild(shadowHost);
  }
})()`;

function slugifyCopiedPageName(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
