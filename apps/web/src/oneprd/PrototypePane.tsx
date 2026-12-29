import { useEffect, useRef, useState } from 'react';
import type { StudioRule } from '@open-design/contracts/studio';
import { appendResourceQuery } from '../collab/workspace-identity';
import { useProjectCollabContext } from '../collab/collab-context';
import { useI18n } from '../i18n';
import { fetchProjectFileText, fetchProjectPreviewBaseHref, projectRawUrl } from '../providers/registry';
import { buildSrcdoc } from '../runtime/srcdoc';
import type { EditTarget } from './QuickNote';
import { setOneprdPicking, focusOneprd, probeOneprd, readOneprdMessage, type OneprdRect } from './bridge';
import { oneprdEditorText } from './editor-i18n';
import { badgeLayout } from './editor-model';
import { AnnotationOverlay } from './AnnotationOverlay';
import styles from './AnnotationOverlay.module.css';
import { useDesignRevision } from './design-preview';
import { isSharePreview } from './share-mode';

export type Target = { path: string; anchor: string; label: string };

function linkedStylesheets(html: string, pagePath: string): string[] {
  const folder = pagePath.slice(0, pagePath.lastIndexOf('/') + 1);
  const paths: string[] = [];
  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    if (!/\brel\s*=\s*["'][^"']*\bstylesheet\b/i.test(tag)) continue;
    const href = tag.match(/\bhref\s*=\s*["']([^"']+)["']/i)?.[1]?.trim();
    if (!href || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href)) continue;
    try {
      const name = decodeURIComponent(new URL(href, 'http://local/' + folder).pathname.slice(1));
      if (name && !paths.includes(name)) paths.push(name);
      if (paths.length >= 6) break;
    } catch {
      // Ignore malformed stylesheet URLs and keep inspecting the rest.
    }
  }
  return paths;
}

export function detectPrototypeDevice(html: string, externalCss = ''): 'mobile' | 'desktop' {
  const viewportTag = html.match(/<meta\b[^>]*name=["']viewport["'][^>]*>/i)?.[0]
    ?? html.match(/<meta\b[^>]*content=["'][^"']*["'][^>]*name=["']viewport["'][^>]*>/i)?.[0]
    ?? '';
  const viewport = viewportTag.match(/content=["']([^"']*)["']/i)?.[1]?.toLowerCase() ?? '';
  const fixedWidth = viewport.match(/width\s*=\s*(\d+)/);
  if (fixedWidth) return Number(fixedWidth[1]) >= 720 ? 'desktop' : 'mobile';
  if (
    /<meta\b[^>]*name=["'](?:mobile-web-app-capable|apple-mobile-web-app-capable)["']/i.test(html)
    || /data-(?:device|layout)=["']mobile["']/i.test(html)
  ) return 'mobile';
  const style = (html.match(/<style\b[^>]*>[\s\S]*?<\/style>/gi)?.join('\n') ?? '').toLowerCase() + '\n' + externalCss.toLowerCase();
  const hasPhoneClass = /class=["'][^"']*\b(?:phone|mobile)(?:[-_][\w-]+)?\b/i.test(html);
  const hasDesktopClass = /class=["'][^"']*\b(?:desktop|workbench)(?:[-_][\w-]+)?\b/i.test(html);
  const hasMobileQuery = /@media[^{]*max-width\s*:\s*(?:480|576|640|768)px/.test(style);
  const hasDesktopQuery = /@media[^{]*min-width\s*:\s*(?:768|900|1024|1200)px/.test(style);
  const hasDesktopWidth = /(?:^|[;{])\s*(?:min-width|width)\s*:\s*(?:9\d\d|[1-9]\d{3,})px/.test(style);
  const hasPhoneStyle = /\.(?:phone|mobile)(?:[-_][\w-]+)?\b/.test(style);
  const hasPhoneMarkup = hasPhoneClass || hasPhoneStyle;
  const hasNarrowPhone = /(?:^|[;{])\s*(?:width|max-width)\s*:\s*(?:3\d{2}|4\d{2}|5[0-2]\d)px/.test(style)
    || /style=["'][^"']*(?:width|max-width)\s*:\s*(?:3\d{2}|4\d{2}|5[0-2]\d)px/i.test(html);
  if (hasPhoneMarkup && hasNarrowPhone && !hasDesktopClass) return 'mobile';
  if (hasDesktopClass || hasDesktopWidth || hasDesktopQuery) return 'desktop';
  if (hasPhoneMarkup || hasMobileQuery) return 'mobile';
  return 'desktop';
}

export function PrototypePane({ projectId, target, onClose, rules, selected, onSelect, onRects, query, picking, onEdit, highlight, pins, device, onDeviceDetect, docBadges, onPinSelect }: {
  projectId: string;
  target: Target;
  onClose?: () => void;
  rules?: StudioRule[];
  selected?: string | null;
  onSelect?: (id: string | null) => void;
  onRects?: (rects: OneprdRect[]) => void;
  query?: string;
  picking?: boolean;
  onEdit?: (target: EditTarget | null) => void;
  highlight?: string;
  pins?: string[];
  device?: 'mobile' | 'desktop';
  onDeviceDetect?: (device: 'mobile' | 'desktop') => void;
  /** 文档里插入的要素编号：在原型上画同号角标。 */
  docBadges?: Array<{ number: number; anchor: string }>;
  onPinSelect?: (anchor: string) => void;
}) {
  const { workspaceContext } = useProjectCollabContext();
  const { locale, t } = useI18n();
  const text = oneprdEditorText(locale);
  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [source, setSource] = useState<string | null>();
  const [rects, setRects] = useState<OneprdRect[]>([]);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const { path, anchor } = target;
  const revision = useDesignRevision(projectId, path);
  const rect = rects.find(item => item.anchor === anchor);
  const edit = useRef(onEdit);
  const report = useRef(onRects);
  const detect = useRef(onDeviceDetect);
  const editable = !!onEdit;
  useEffect(() => {
    edit.current = onEdit;
    report.current = onRects;
    detect.current = onDeviceDetect;
  }, [onEdit, onRects, onDeviceDetect]);
  useEffect(() => {
    const win = frame.current?.contentWindow;
    if (!win || !editable) return;
    const sync = () => {
      setOneprdPicking(win, !!picking, pins ?? [], highlight, !!picking);
      if (pins?.length) probeOneprd(win, pins);
    };
    function receive(event: MessageEvent) {
      if (event.source !== win) return;
      const message = readOneprdMessage(event.data);
      if (message?.type === 'ready') sync();
      if (message?.type === 'rects' && pins?.length) report.current?.(message.rects.filter(item => pins.includes(item.anchor)));
      if (message?.type === 'edit' && picking) edit.current?.(message);
      if (message?.type === 'cancel' && picking) edit.current?.(null);
    }
    window.addEventListener('message', receive);
    sync();
    return () => window.removeEventListener('message', receive);
  }, [source, picking, highlight, editable, pins]);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void Promise.all([
      query ? fetch(appendResourceQuery(projectRawUrl(projectId, path), query), { signal, cache: 'no-store' })
        .then(response => response.ok ? response.text() : null) : fetchProjectFileText(projectId, path, { signal, workspaceContext, cache: 'no-store' }),
      fetchProjectPreviewBaseHref(projectId, path, workspaceContext),
    ]).then(async ([html, scope]) => {
      if (signal.aborted) return;
      const folder = path.slice(0, path.lastIndexOf('/') + 1);
      // A shared page carries the prototype's HTML and nothing beside it, so
      // relative URLs have no folder to resolve against; and its CSP forbids
      // setting a base URI, so injecting one only raises a violation.
      const baseHref = isSharePreview() ? undefined
        : scope?.href ?? new URL(projectRawUrl(projectId, folder, workspaceContext), location.href).href;
      setSource(html === null ? null : buildSrcdoc(html, { ...(baseHref ? { baseHref } : {}), aiprdBridge: true, previewFocusGuard: true }));
      if (html !== null) {
        const sheets = linkedStylesheets(html, path);
        const css = await Promise.all(sheets.map(name =>
          fetchProjectFileText(projectId, name, { signal, workspaceContext, cache: 'no-store' })));
        if (signal.aborted) return;
        detect.current?.(detectPrototypeDevice(html, css.filter((text): text is string => text !== null).join('\n')));
      }
    }).catch(() => { if (!signal.aborted) setSource(null); });
    return () => controller.abort();
  }, [projectId, path, workspaceContext, query, revision]);
  useEffect(() => {
    const node = stage.current;
    if (!device || !node) return;
    const measure = () => setStageSize({ width: node.clientWidth, height: node.clientHeight });
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(node);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [device, source]);

  useEffect(() => {
    const win = frame.current?.contentWindow;
    const anchors = [...new Set([
      ...(rules ? rules.map(rule => rule.anchor) : [anchor]),
      ...(pins ?? []),
    ].filter(Boolean))];
    if (!win || !anchors.length) return;
    let focused = false;
    const probe = () => probeOneprd(win, anchors);
    const receive = (event: MessageEvent) => {
      if (event.source !== win) return;
      const message = readOneprdMessage(event.data);
      if (message?.type === 'ready') probe();
      if (message?.type !== 'rects') return;
      const hit = message.rects.find(item => item.anchor === anchor);
      setRects(message.rects);
      onRects?.(message.rects);
      if (hit?.count === 1 && hit.visible && !focused) {
        focused = true;
        focusOneprd(win, anchor);
      }
    };
    window.addEventListener('message', receive);
    probe();
    return () => window.removeEventListener('message', receive);
  }, [source, target, rules, anchor, onRects, pins]);

  const deviceSize = device === 'desktop' ? { width: 1280, height: 800 } : { width: 390, height: 844 };
  const scale = device && stageSize.width > 0 && stageSize.height > 0
    ? Math.min(1, stageSize.width / deviceSize.width, stageSize.height / deviceSize.height) : 1;
  const overlaySize = { width: frame.current?.clientWidth ?? 0, height: frame.current?.clientHeight ?? 0 };
  const overlay = rules && onSelect && <AnnotationOverlay
    badges={badgeLayout(rules, rects, overlaySize)}
    missing={[]} selected={selected ?? null} onSelect={onSelect} onRebind={() => {}} />;
  const pinEntries = (docBadges ?? []).map((pin, index) => ({
    id: 'doc:' + pin.number + ':' + index, number: pin.number, anchor: pin.anchor,
  }));
  const pinOverlay = pinEntries.length > 0 && (
    <div className={styles.overlay} data-testid="oneprd-doc-pins">
      {badgeLayout(pinEntries, rects, overlaySize).map((badge) => {
        const entry = pinEntries.find(item => item.id === badge.ruleId);
        if (!entry) return null;
        const on = !!highlight && highlight === entry.anchor;
        return <button key={badge.ruleId} type="button" data-oneprd-pin={badge.ruleId}
          className={on ? `${styles.badge} ${styles.docBadge} ${styles.badgeOn}` : `${styles.badge} ${styles.docBadge}`}
          style={{ left: badge.x, top: badge.y }} aria-label={'序号 ' + badge.number}
          onClick={() => onPinSelect?.(entry.anchor)}>{badge.number}</button>;
      })}
    </div>
  );
  return <section className="oneprd-prototype">
    {onClose && <header><strong title={path}>{target.label}</strong>
      <button type="button" className="oneprd-link" onClick={onClose}>{text.close}</button>
    </header>}
    {source ? <div ref={stage} className="oneprd-prototype-stage">
      {device ? <div className={'oneprd-device-frame is-' + device} style={{
        width: deviceSize.width, height: deviceSize.height,
        transform: 'translate(-50%, -50%) scale(' + scale + ')',
      }}>
        <iframe ref={frame} sandbox="allow-scripts" title={path} srcDoc={source} />
        {overlay}
        {pinOverlay}
      </div> : <iframe ref={frame} sandbox="allow-scripts" title={path} srcDoc={source} />}
      {!device && overlay}
      {!device && pinOverlay}
    </div> :
      <p>{source === null ? text.loadFailed : t('common.loading')}</p>}
    {rect && (rect.count !== 1 || !rect.visible) && <p>{rect.count > 1 ? text.duplicate : rect.deferred ? text.deferred : !rect.count ? text.missing : text.hidden}</p>}
    {rect?.count === 1 && !!rect.states?.length && <header>{rect.states.map(state => <button type="button" className="oneprd-button" key={state}
      onClick={() => frame.current?.contentWindow?.postMessage({ type: 'oneprd:state', anchor, state }, '*')}>{state}</button>)}</header>}
  </section>;
}
