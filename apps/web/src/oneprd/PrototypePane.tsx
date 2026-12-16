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
import { useDesignRevision } from './design-preview';

export type Target = { path: string; anchor: string; label: string };

export function PrototypePane({ projectId, target, onClose, rules, selected, onSelect, onRects, query, picking, onEdit, highlight, pins }: {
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
}) {
  const { workspaceContext } = useProjectCollabContext();
  const { locale, t } = useI18n();
  const text = oneprdEditorText(locale);
  const frame = useRef<HTMLIFrameElement>(null);
  const [source, setSource] = useState<string | null>();
  const [rects, setRects] = useState<OneprdRect[]>([]);
  const { path, anchor } = target;
  const revision = useDesignRevision(projectId, path);
  const rect = rects.find(item => item.anchor === anchor);
  const edit = useRef(onEdit);
  const report = useRef(onRects);
  const editable = !!onEdit;
  useEffect(() => { edit.current = onEdit; report.current = onRects; }, [onEdit, onRects]);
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
    ]).then(([html, scope]) => {
      if (signal.aborted) return;
      const folder = path.slice(0, path.lastIndexOf('/') + 1);
      const baseHref = scope?.href ?? new URL(projectRawUrl(projectId, folder, workspaceContext), location.href).href;
      setSource(html === null ? null : buildSrcdoc(html, { baseHref, aiprdBridge: true, previewFocusGuard: true }));
    }).catch(() => { if (!signal.aborted) setSource(null); });
    return () => controller.abort();
  }, [projectId, path, workspaceContext, query, revision]);

  useEffect(() => {
    const win = frame.current?.contentWindow;
    const anchors = rules ? rules.map(rule => rule.anchor).filter(Boolean) : [anchor].filter(Boolean);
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
  }, [source, target, rules, anchor, onRects]);

  return <section className="oneprd-prototype">
    {onClose && <header><strong title={path}>{target.label}</strong>
      <button type="button" className="oneprd-link" onClick={onClose}>{text.close}</button>
    </header>}
    {source ? <div className="oneprd-prototype-stage">
      <iframe ref={frame} sandbox="allow-scripts" title={path} srcDoc={source} />
      {rules && onSelect && <AnnotationOverlay
        badges={badgeLayout(rules, rects, { width: frame.current?.clientWidth ?? 0, height: frame.current?.clientHeight ?? 0 })}
        missing={[]} selected={selected ?? null} onSelect={onSelect} onRebind={() => {}} />}
    </div> :
      <p>{source === null ? text.loadFailed : t('common.loading')}</p>}
    {rect && (rect.count !== 1 || !rect.visible) && <p>{rect.count > 1 ? text.duplicate : rect.deferred ? text.deferred : !rect.count ? text.missing : text.hidden}</p>}
    {rect?.count === 1 && !!rect.states?.length && <header>{rect.states.map(state => <button type="button" className="oneprd-button" key={state}
      onClick={() => frame.current?.contentWindow?.postMessage({ type: 'oneprd:state', anchor, state }, '*')}>{state}</button>)}</header>}
  </section>;
}
