import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointer, type Ref } from 'react';
import { Circle, Frame, Hand, Layers, MessageSquare, MousePointer2, PanelRight, PenTool, Play, Redo2, Ruler, Square, Type, Undo2 } from 'lucide-react';
import { DesignLayers } from './DesignLayers';
import { DesignInspector } from './DesignInspector';
import { useI18n } from '../i18n';
import { applyChange, syncShapes, designLayers, designPrompt, layerName, type Layer } from './design-layers';
import { designKeys, readDesign, saveDesign, type Change, type Design } from './design-store';
import { exportDesign } from './design-export';
import { designEdits, type DesignEdit } from './design-source';
import './design.css';

const tools = [
  ['select', MousePointer2, '选择', 'Select', 'v'], ['hand', Hand, '平移', 'Pan', 'h'],
  ['frame', Frame, '框架', 'Frame', 'f'], ['rect', Square, '矩形', 'Rectangle', 'r'],
  ['ellipse', Circle, '椭圆', 'Ellipse', 'e'], ['pen', PenTool, '自由绘制', 'Freehand', 'p'],
  ['text', Type, '文字', 'Text', 't'], ['note', MessageSquare, '图层备注', 'Layer note', 'c'],
] as const;
type Tool = typeof tools[number][0];

type Props = {
  pages?: string[];
  onPage?: (path: string) => void;
  onPreview?: () => void;
  previewRef?: Ref<() => void>;
  scope: string;
  path: string;
  source?: string;
  original?: string;
  onApply?: (draft: Design, edits: DesignEdit[]) => Promise<string>;
  capture?: () => Promise<Design>;
  onPrompt?: (prompt: string, draft: boolean) => Promise<boolean>;
};

export function DesignEditor({ scope, path, source, original, capture, onApply, onPrompt, pages, onPage, onPreview, previewRef }: Props) {
  const zh = useI18n().locale.startsWith('zh');
  const [versions, setVersions] = useState<number[]>([]);
  const [design, setDesign] = useState<Design>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(true);
  const [saved, setSaved] = useState(true);
  const captureRef = useRef(capture);
  captureRef.current = capture;

  useEffect(() => {
    let cancelled = false;
    void designKeys(scope, path).then(async keys => {
      if (cancelled) return;
      setVersions(keys.map(key => key[2]));
      const latest = keys[0]?.[2];
      if (latest || captureRef.current) await open(latest, () => cancelled);
      else setFailed(true);
    }).catch(() => setFailed(true)).finally(() => setBusy(false));
    return () => { cancelled = true; };
  }, [scope, path]);

  async function open(created?: number, cancelled = () => false) {
    setBusy(true);
    setFailed(false);
    try {
      const next = created ? await readDesign(scope, path, created) : await captureRef.current!();
      if (cancelled()) return;
      if (!created) {
        await saveDesign(scope, path, next);
        next.revision++;
        setVersions(list => [next.created, ...list]);
      }
      setDesign(next);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return <section className="op-design" aria-label={zh ? '设计稿' : 'Design'}>
    <header>
      {versions.length > 1 && <select className="oneprd-button" aria-label={zh ? '设计稿版本' : 'Design version'} disabled={busy || !saved}
        value={design?.created} onChange={e => void open(Number(e.target.value))}>
        {versions.map(id => <option key={id} value={id}>{new Date(id).toLocaleString()}</option>)}
      </select>}
      {design && <span>{design.width} × {design.height}</span>}
      {saved && source && design && design.source !== source && <span>{zh ? '原型已更新，请从预览新建' : 'Source changed. Start from preview.'}</span>}
      {busy && <span role="status">{zh ? '正在打开设计稿…' : 'Opening design…'}</span>}
      {failed && <span role="alert">{path} · {zh ? '无法读取画面或本机存储，请重试' : 'Could not read preview or storage'}</span>}
      {capture && <button className="oneprd-button" disabled={busy || !saved} onClick={() => void open()}>
        {zh ? '从当前预览新建' : 'New from preview'}
      </button>}
    </header>
    {design && <DesignCanvas key={design.created} scope={scope} path={path} design={design} readOnly={!capture}
      pages={pages} onPage={onPage} onPreview={onPreview} onSaved={setSaved} onPrompt={onPrompt} original={design.source === source ? original : undefined}
      previewRef={previewRef} onApply={onApply} onSynced={setDesign} />}
  </section>;
}

function DesignCanvas({ scope, path, design, readOnly, onSaved, onPrompt, original, onApply, onSynced, pages: files = [], onPage, onPreview, previewRef }: Props & {
  onSynced: (draft: Design) => void;
  design: Design; readOnly: boolean; onSaved: (saved: boolean) => void;
}) {
  const zh = useI18n().locale.startsWith('zh');
  const area = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLIFrameElement>(null);
  const handle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const [fit, setFit] = useState(1);
  const [zoom, setZoom] = useState(1);
  const scale = Math.min(3, fit * zoom);
  const [layers, setLayers] = useState<Layer[]>([]);
  const [changes, setChanges] = useState(design.changes);
  const [selection, setSelection] = useState<Layer[]>([]);
  const selected = selection[0];
  const [tool, setTool] = useState<Tool>('select');
  const [tab, setTab] = useState('design');
  const [tree, setTree] = useState<boolean>();
  const [properties, showProperties] = useState(true);
  const [rulers, setRulers] = useState(true);
  const [origin, setOrigin] = useState({ x: 12, y: 12 });
  const [outline, setOutline] = useState<Change>();
  const clipboard = useRef<Change[]>([]);
  const pages = [...new Set([path, ...files])];
  const locked = selection.some(layer => changes[layer.id]?.locked);
  const multi = selection.length > 1;
  const live = useRef({ pick, drag, keydown, tool });
  live.current = { pick, drag, keydown, tool };
  const [status, setStatus] = useState<'saved' | 'saving' | 'error' | 'conflict' | 'retry' | 'stale'>(
    design.pendingSync ? 'retry' : 'saved',
  );
  const [message, setMessage] = useState('');
  const [exporting, setExporting] = useState(false);
  const latest = useRef(design.changes);
  const draft = useRef(design);
  // The iframe's pointer handlers are installed before the layer list renders.
  const layerList = useRef<Layer[]>([]);
  const pending = useRef(false);
  const previewQueued = useRef(false);
  useImperativeHandle(previewRef, () => preview, [onPreview]);
  useLayoutEffect(() => () => { previewQueued.current = false; }, []);
  const undo = useRef<Design['changes'][]>([]);
  const redo = useRef<Design['changes'][]>([]);

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      const { width, height } = entry.contentRect;
      setFit(Math.max(0.05, Math.min(1, width / design.width, height / design.height)));
    });
    observer.observe(area.current!);
    return () => observer.disconnect();
  }, [design.width, design.height]);

  useLayoutEffect(() => {
    const box = area.current!;
    const rect = selected?.el.getBoundingClientRect();
    const x = rect ? rect.left + rect.width / 2 : design.width / 2;
    const y = rect ? rect.top + rect.height / 2 : design.height / 2;
    box.scrollLeft = x * scale - box.clientWidth / 2 + 12;
    box.scrollTop = y * scale - box.clientHeight / 2 + 12;
  }, [scale]);

  function preview() {
    if (pending.current) previewQueued.current = true;
    else onPreview?.();
  }

  async function save() {
    onSaved(false);
    if (pending.current) return;
    pending.current = true;
    setStatus('saving');
    try {
      let snapshot;
      do {
        snapshot = latest.current;
        const local = { ...draft.current, base: draft.current.base ?? original, changes: snapshot, pendingSync: Boolean(onApply) };
        await store(local);
        if (!onApply) continue;
        // Coalesce typing into a single file version while retaining the local draft first.
        if (!previewQueued.current) await new Promise(resolve => setTimeout(resolve, 350));
        if (snapshot !== latest.current) continue;
        let source;
        try {
          const edits = designEdits(layerList.current, snapshot);
          source = await onApply(local, edits);
        } catch (error) {
          if (snapshot !== latest.current) continue;
          setStatus(error instanceof Error && error.message === 'source-changed' ? 'stale' : 'retry');
          onSaved(true);
          return;
        }
        await store({ ...draft.current, source, pendingSync: false });
        onSynced(draft.current);
      } while (snapshot !== latest.current);
      setStatus('saved');
      onSaved(true);
      if (previewQueued.current) onPreview?.();
    } catch (error) {
      setStatus(error instanceof Error && error.message === 'conflict' ? 'conflict' : 'error');
    } finally {
      previewQueued.current = false;
      pending.current = false;
    }
  }

  async function store(next: Design) {
    await saveDesign(scope, path, next);
    draft.current = { ...next, revision: next.revision + 1 };
  }

  function change(layer: Layer, patch: Change | null, merge = false) {
    commit({ [layer.id]: patch }, merge);
  }

  function commit(patches: Record<string, Change | null>, merge = false) {
    const before = latest.current;
    const next = { ...before };
    for (const [id, patch] of Object.entries(patches)) {
      const value = patch && { ...before[id], ...patch };
      if (value) {
        for (const key of Object.keys(value) as (keyof Change)[]) if (value[key] === undefined) delete value[key];
      }
      if (value && Object.keys(value).length) next[id] = value;
      else delete next[id];
    }
    redo.current.length = 0;
    if (!merge) undo.current.push(before);
    if (undo.current.length > 50) undo.current.shift();
    renderChanges(next);
  }

  function renderChanges(next: Design['changes']) {
    const doc = frame.current!.contentDocument!;
    const list = [...layerList.current];
    syncShapes(doc, list, next);
    if (list.length !== layerList.current.length || list.some((layer, i) => layer !== layerList.current[i])) {
      setLayers(list);
      layerList.current = list;
      setSelection(prev => prev.filter(layer => list.includes(layer)));
    }
    for (const layer of list) {
      if (next[layer.id] !== latest.current[layer.id]) applyChange(layer, next[layer.id] ?? {});
    }
    latest.current = next;
    setChanges(next);
    void save();
  }

  function restore(forward: boolean) {
    const previous = (forward ? redo : undo).current.pop();
    if (!previous) return;
    (forward ? undo : redo).current.push(latest.current);
    renderChanges(previous);
  }

  function pick(layer?: Layer, extend = false, fromTree = false) {
    const group = layer && changes[layer.id]?.group;
    const picked = group ? layers.filter(item => changes[item.id]?.group === group) : layer ? [layer] : [];
    if (extend && layer) {
      setSelection(selection.includes(layer) ? selection.filter(item => !picked.includes(item)) : [...selection, ...picked]);
    } else setSelection(picked);
    if (fromTree) {
      layer?.el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      if (!extend && area.current!.closest('.op-design')!.clientWidth < 860) setTree(false);
    }
    if (tool === 'note') setTab('note');
    if (tool === 'note' || fromTree) setTool('select');
    showProperties(true);
  }

  function update(patch: Change, merge = false) {
    if (locked) return;
    const items = selected ? selection : layers.slice(0, 1);
    commit(Object.fromEntries(items.map(layer => [layer.id, patch])), merge);
  }

  function insert(shapes: Change[]) {
    const entries = shapes.map(shape => ['new-' + crypto.randomUUID(), shape] as const);
    commit(Object.fromEntries(entries));
    setSelection(layerList.current.filter(layer => entries.some(([id]) => layer.id === id)));
    setTool('select');
    setTab('design');
    showProperties(true);
  }

  function copy() {
    clipboard.current = selection.map(({ el, id, text }) => {
      const patch = changes[id];
      if (patch?.shape) return { ...patch, group: undefined, locked: undefined };
      const css = el.ownerDocument.defaultView!.getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return { shape: text ? 'text' : 'rect', text: text?.nodeValue ?? undefined,
        width: rect.width, height: rect.height, x: rect.left, y: rect.top,
        background: css.backgroundImage.startsWith('linear-gradient(') ? css.backgroundImage : css.backgroundColor,
        color: css.color, size: parseFloat(css.fontSize), weight: Number(css.fontWeight),
        align: css.textAlign, radius: parseFloat(css.borderTopLeftRadius) };
    });
  }

  function paste() {
    if (!clipboard.current.length) return;
    clipboard.current = clipboard.current.map(shape => ({ ...shape, x: (shape.x ?? 0) + 16, y: (shape.y ?? 0) + 16 }));
    insert(clipboard.current);
  }

  function remove() {
    if (locked || !selected) return;
    commit(Object.fromEntries(selection.map(({ id }) => [id, changes[id]?.shape ? null : { hidden: true }])));
    setSelection([]);
  }

  function keydown(event: KeyboardEvent) {
    if (event.isComposing || (event.target as Element)?.closest?.('input,textarea,select,[contenteditable=true]')) return;
    const key = event.key.toLowerCase();
    const cmd = event.ctrlKey || event.metaKey;
    const shortcut = tools.find(item => item[4] === key);
    if (cmd && key === 'z') restore(event.shiftKey);
    else if (cmd && key === 'c' && selected) copy();
    else if (cmd && key === 'v' && clipboard.current.length) paste();
    else if (cmd && key === 'd' && selected) { copy(); paste(); }
    else if (cmd && key === 'g' && multi) update({ group: event.shiftKey ? undefined : crypto.randomUUID() });
    else if (cmd) return;
    else if (key === 'escape') { setTool('select'); setSelection([]); setTab('design'); }
    else if (shortcut) setTool(shortcut[0]);
    else if (key === 'delete' || key === 'backspace') remove();
    else if (selected && !locked && key.startsWith('arrow')) {
      const axis = key === 'arrowleft' || key === 'arrowright' ? 'x' : 'y';
      const step = (event.shiftKey ? 10 : 1) * (key === 'arrowleft' || key === 'arrowup' ? -1 : 1);
      commit(Object.fromEntries(selection.map(({ id }) => [id, { [axis]: (changes[id]?.[axis] ?? 0) + step }])));
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function load() {
    const doc = frame.current?.contentDocument;
    if (!doc?.body || doc.URL === 'about:blank') return;
    const list = designLayers(doc, { ...design, changes: latest.current }, readOnly);
    layerList.current = list;
    setLayers(list);
    doc.addEventListener('click', event => event.preventDefault());
    if (readOnly) return;
    if (draft.current.pendingSync && onApply) void save();
    setSelection([]);
    doc.addEventListener('keydown', event => live.current.keydown(event));
    doc.addEventListener('pointerup', event => {
      if (!event.isPrimary || event.pointerType !== 'touch') return;
      const el = (event.target as Element).closest('[data-design-layer]');
      live.current.pick(layerList.current.find(item => item.el === el));
    });
    doc.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0) return;
      frame.current?.focus({ preventScroll: true });
      const el = (event.target as Element).closest('[data-design-layer]');
      if (event.pointerType === 'touch' && !el?.hasAttribute('data-design-selected')) return;
      const layer = layerList.current.find(item => item.el === el);
      const extend = event.shiftKey || event.ctrlKey || event.metaKey;
      if (extend || !el?.hasAttribute('data-design-selected') || live.current.tool === 'note') {
        const note = live.current.tool === 'note';
        live.current.pick(layer, extend);
        if (extend || note) return;
      }
      if (layer) live.current.drag(event, layer, layer.el);
    });
  }

  function draw(start: ReactPointer<HTMLDivElement>) {
    if (!start.isPrimary || start.button !== 0 || tool === 'select' || tool === 'note') return;
    const surface = start.currentTarget;
    const box = area.current!;
    const rect = surface.getBoundingClientRect();
    const left = box.scrollLeft;
    const top = box.scrollTop;
    const points = [[start.clientX, start.clientY]];
    let minX = start.clientX, maxX = minX, minY = start.clientY, maxY = minY;
    const shape: Change = { shape: tool === 'hand' ? undefined : tool };
    surface.setPointerCapture(start.pointerId);
    surface.onpointermove = event => {
      if (event.pointerId !== start.pointerId) return;
      if (tool === 'hand') {
        box.scrollTo(left + start.clientX - event.clientX, top + start.clientY - event.clientY);
        return;
      }
      if (tool === 'pen') points.push([event.clientX, event.clientY]);
      minX = Math.min(tool === 'pen' ? minX : start.clientX, event.clientX);
      minY = Math.min(tool === 'pen' ? minY : start.clientY, event.clientY);
      maxX = Math.max(tool === 'pen' ? maxX : start.clientX, event.clientX);
      maxY = Math.max(tool === 'pen' ? maxY : start.clientY, event.clientY);
      shape.width = Math.max(1, Math.round((maxX - minX) / scale));
      shape.height = Math.max(1, Math.round((maxY - minY) / scale));
      if (tool === 'pen') {
        setOutline({ points: points.map(([x, y]) => [x! - rect.left, y! - rect.top]) });
      } else {
        setOutline({ x: minX - rect.left, y: minY - rect.top, width: maxX - minX, height: maxY - minY });
      }
    };
    surface.onpointerup = surface.onlostpointercapture = event => {
      if (event.pointerId !== start.pointerId) return;
      surface.onpointerup = surface.onpointermove = surface.onlostpointercapture = null;
      setOutline(undefined);
      if (event.type !== 'pointerup' || tool === 'hand') return;
      const doc = frame.current!.contentDocument!;
      const bounds = doc.body.getBoundingClientRect();
      const positioned = doc.defaultView!.getComputedStyle(doc.body).position !== 'static';
      shape.x = Math.round((minX - rect.left) / scale + (positioned ? -bounds.left : doc.defaultView!.scrollX));
      shape.y = Math.round((minY - rect.top) / scale + (positioned ? -bounds.top : doc.defaultView!.scrollY));
      if (!shape.width || !shape.height || (shape.width < 4 && shape.height < 4)) {
        shape.width = 140;
        shape.height = tool === 'text' ? 36 : 100;
      }
      if (tool === 'text') {
        shape.text = zh ? '文字' : 'Text';
        shape.size = 18;
        shape.color = '#111827';
      } else if (tool === 'pen') {
        if (points.length < 2) return;
        shape.color = '#2563eb';
        shape.points = points.map(([x, y]) => [100 * (x! - minX) / Math.max(1, maxX - minX), 100 * (y! - minY) / Math.max(1, maxY - minY)]);
      } else if (tool === 'frame') {
        shape.strokeWidth = 2;
        shape.stroke = '#64748b';
      } else {
        shape.background = '#cbd5e1';
        if (tool === 'ellipse') shape.radius = 9999;
      }
      insert([shape]);
    };
  }

  function drag(start: PointerEvent, layer: Layer, target: HTMLElement, resize = false) {
    if (changes[layer.id]?.locked) return;
    start.preventDefault();
    const { el } = layer;
    const group = changes[layer.id]?.group;
    const picked = selection.includes(layer) ? selection : group ? layers.filter(item => changes[item.id]?.group === group) : [layer];
    if (picked.some(item => changes[item.id]?.locked)) return;
    const items = picked.filter(item => !picked.some(other => item !== other && other.el.contains(item.el)));
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    let patches: Record<string, Change> | undefined;
    target.setPointerCapture(start.pointerId);
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', finish);
    target.addEventListener('lostpointercapture', finish);

    function move(event: PointerEvent) {
      if (event.pointerId !== start.pointerId) return;
      const dx = event.clientX - start.clientX;
      const dy = event.clientY - start.clientY;
      if (!patches && Math.hypot(dx, dy) < (event.pointerType === 'touch' ? 4 : 2)) return;
      patches = {};
      for (const item of items) {
        const before = changes[item.id] ?? {};
        const factor = ((item.el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1) * (resize ? scale : 1);
        const x = Math.round(dx / factor), y = Math.round(dy / factor);
        const patch = resize ? { width: Math.max(1, width + x), height: Math.max(1, height + y) }
          : { x: (before.x ?? 0) + x, y: (before.y ?? 0) + y };
        patches[item.id] = patch;
        applyChange(item, { ...before, ...patch });
      }
      placeHandle(el);
    }

    function finish(event: PointerEvent) {
      if (event.pointerId !== start.pointerId) return;
      target.removeEventListener('pointermove', move);
      target.removeEventListener('pointerup', finish);
      target.removeEventListener('lostpointercapture', finish);
      if (!patches) return;
      if (event.type === 'pointerup') commit(patches);
      else for (const item of items) applyChange(item, changes[item.id] ?? {});
      placeHandle(el);
    }
  }

  function placeHandle(el: HTMLElement) {
    const button = handle.current;
    const canvas = frame.current;
    if (!button || !canvas) return;
    const ratio = canvas.getBoundingClientRect().width / canvas.clientWidth;
    const rect = el.getBoundingClientRect();
    button.style.left = rect.right * ratio + 'px';
    button.style.top = rect.bottom * ratio + 'px';
  }

  useLayoutEffect(() => {
    for (const layer of selection) layer.el.setAttribute('data-design-selected', '');
    if (selected) placeHandle(selected.el);
    const observer = new ResizeObserver(() => { if (selected) placeHandle(selected.el); });
    const position = () => { if (selected) placeHandle(selected.el); };
    if (selected) {
      observer.observe(selected.el);
      selected.el.ownerDocument.addEventListener('scroll', position, true);
    }
    return () => {
      observer.disconnect();
      selected?.el.ownerDocument.removeEventListener('scroll', position, true);
      for (const layer of selection) layer.el.removeAttribute('data-design-selected');
    };
  }, [selection, scale, changes]);

  useLayoutEffect(() => {
    const box = area.current!;
    function measure() {
      const rect = frame.current!.getBoundingClientRect();
      const parent = box.getBoundingClientRect();
      setOrigin({ x: rect.left - parent.left, y: rect.top - parent.top });
    }
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    box.addEventListener('scroll', measure);
    measure();
    return () => { observer.disconnect(); box.removeEventListener('scroll', measure); };
  }, [scale]);

  async function download() {
    setMessage('');
    setExporting(true);
    try {
      await exportDesign(frame.current!.contentDocument!, path);
    } catch {
      setMessage(zh ? '导出失败，请重试' : 'Export failed');
    } finally {
      setExporting(false);
    }
  }

  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [selected, tab]);

  const target = selected ?? layers[0];
  const step = Math.max(1, Math.ceil(45 / scale / 50)) * 50;
  const saved = status === 'saved';
  return <div className="op-studio" tabIndex={-1} onKeyDown={e => { if (!readOnly) keydown(e.nativeEvent); }}>
    {!readOnly && <div className="op-toolbar" role="toolbar" aria-label={zh ? '设计工具' : 'Design tools'}>
      <button title={zh ? '图层与资源' : 'Layers and assets'} aria-pressed={tree} onClick={event => {
        const nav = event.currentTarget.closest('.op-studio')!.querySelector('nav')!;
        setTree(!nav.clientWidth);
      }}><Layers /></button>
      <div className="op-toolset">
        {tools.map(([key, Icon, cn, en, hotkey]) => <button key={key} aria-label={zh ? cn : en}
          title={(zh ? cn : en) + ' (' + hotkey.toUpperCase() + ')'} aria-pressed={tool === key}
          onClick={() => { setTool(key); if (key === 'note') { setTab('note'); showProperties(true); } }}><Icon /></button>)}
      </div>
      <button title={zh ? '撤销' : 'Undo'} disabled={!undo.current.length} onClick={() => restore(false)}><Undo2 /></button>
      <button title={zh ? '重做' : 'Redo'} disabled={!redo.current.length} onClick={() => restore(true)}><Redo2 /></button>
      <button title={zh ? '标尺' : 'Rulers'} aria-pressed={rulers} onClick={() => setRulers(!rulers)}><Ruler /></button>
      <div className="op-zoom">
        <button title={zh ? '缩小' : 'Zoom out'} disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom / 1.4))}>−</button>
        <button title={zh ? '适应画布' : 'Fit canvas'} onClick={() => setZoom(1)}>{Math.round(scale * 100)}%</button>
        <button title={zh ? '放大' : 'Zoom in'} disabled={scale >= 3} onClick={() => setZoom(Math.min(3 / fit, zoom * 1.4))}>+</button>
      </div>
      {onPreview && <button title={zh ? '预览原型' : 'Preview'} onClick={preview}><Play /></button>}
      <button title={zh ? '属性' : 'Properties'} aria-pressed={properties} onClick={() => showProperties(!properties)}><PanelRight /></button>
    </div>}
    <div className="op-design-body" data-tree={tree}>
      {!readOnly && <DesignLayers zh={zh} path={path} pages={pages} layers={layers} selection={selection} changes={changes}
        onPage={saved ? onPage : undefined} onSelect={(item, multi) => pick(item, multi, true)} onChange={change}
        onColor={background => update({ background })} />}
      <div className="op-stage" data-rulers={!readOnly && rulers}>
        {!readOnly && rulers && (['x', 'y'] as const).map(axis => <div key={axis} className={'op-ruler op-ruler-' + axis}>
          {Array.from({ length: Math.ceil((axis === 'x' ? design.width : design.height) / step) }, (_, i) =>
            <span key={i} style={{ left: origin[axis] + i * step * scale, width: step * scale }}>{i * step}</span>)}
        </div>)}
        <div ref={area} className="op-design-area">
          <div style={{ width: design.width * scale, height: design.height * scale }}>
            <iframe ref={frame} title={zh ? '设计画布' : 'Design canvas'} sandbox="allow-same-origin"
              style={{ width: design.width, height: design.height, transform: 'scale(' + scale + ')' }}
              srcDoc={design.html} onLoad={load} />
            {tool !== 'select' && tool !== 'note' && !readOnly && <div className="op-draw" data-tool={tool} onPointerDown={draw}>
              {outline?.points ? <svg width="100%" height="100%">
                <polyline points={outline.points.join(' ')} fill="none" stroke="#2563eb" strokeWidth="2" />
              </svg> : outline && <div style={{ left: outline.x, top: outline.y, width: outline.width, height: outline.height }} />}
            </div>}
            {selected && !locked && !multi && tool === 'select' && <button type="button" ref={handle} className="op-design-handle" aria-label={zh ? '拖动调整大小' : 'Drag to resize'}
              onPointerDown={event => {
                if (event.isPrimary && event.button === 0) drag(event.nativeEvent, selected, event.currentTarget, true);
              }} />}
          </div>
        </div>
      </div>
      {!readOnly && properties && <aside ref={panel}>
        <div className="op-tabs">
          {['design', 'prototype', 'inspect', 'note'].map((name, i) => <button key={name} aria-pressed={tab === name} onClick={() => setTab(name)}>
            {(zh ? ['设计', '原型', '检查', '备注'] : ['Design', 'Prototype', 'Inspect', 'Notes'])[i]}</button>)}
        </div>
        {target && <DesignInspector key={target.id} zh={zh} target={target} tab={tab} pages={pages} path={path}
          selection={selection} layers={layers} changes={changes} locked={locked} update={update} commit={commit}
          onPage={() => pick()} onCopy={() => { copy(); paste(); }} onDelete={remove} />}
        {onPrompt && <button className="oneprd-button" disabled={!Object.keys(changes).length} onClick={async () => {
          const ok = await onPrompt(designPrompt(path, layers, changes), true).catch(() => false);
          setMessage(ok ? (zh ? '已放入对话输入框' : 'Added to chat') : (zh ? '同步失败' : 'Sync failed'));
        }}>{zh ? '同步改动到输入框' : 'Add changes to chat'}</button>}
        <button className="oneprd-button oneprd-button--primary" disabled={exporting || !layers.length} onClick={() => void download()}>
          {zh ? '导出当前画面' : 'Export view'} .penpot
        </button>
        {message && <div role="status">{message}</div>}
      </aside>}
    </div>
    {!readOnly && <footer className="op-design-row">
      <span>{multi ? selection.length + (zh ? ' 个图层' : ' layers') : selected ? layerName(selected, changes[selected.id], zh) : path}</span>
      <div role="status">
        {status === 'saved' && onApply && !design.base && Object.keys(changes).length > 0
          ? <button className="oneprd-link" disabled={!layers.length} onClick={() => void save()}>{zh ? '应用到原型' : 'Apply to preview'}</button>
          : status === 'saved' && (design.base && onApply ? (zh ? '已同步原型' : 'Synced') : (zh ? '已保存到本机' : 'Saved locally'))}
        {status === 'stale' && (zh ? '原型已变化，改动已存本机' : 'Source changed. Saved locally.')}
        {status === 'retry' && <button className="oneprd-link" disabled={!layers.length} onClick={() => void save()}>{zh ? '已存本机，重试同步' : 'Saved locally. Retry sync'}</button>}
        {status === 'saving' && (zh ? '正在保存…' : 'Saving…')}
        {status === 'conflict' && (zh ? '其他窗口已修改，请先导出当前画面' : 'Edited in another window. Export this view first.')}
        {status === 'error' && <button className="oneprd-link" onClick={() => void save()}>{path} · {zh ? '保存失败，重试' : 'Save failed, retry'}</button>}
      </div>
    </footer>}
  </div>;
}
