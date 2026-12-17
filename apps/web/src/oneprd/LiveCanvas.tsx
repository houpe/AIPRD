import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowUpRight, Maximize, Minus, Play, Plus, RotateCcw, Sparkles, Spline, Square, X } from 'lucide-react';
import type { ProjectPrd } from '@open-design/contracts/studio';
import { AiEditMarks } from './AiEditMarks';
import { Button } from '@open-design/components';
import { MessageSquarePlus } from 'lucide-react';
import { AiEdit2Panel } from './AiEdit2Panel';
import { useCanvasReviews, type ReviewSend } from './useCanvasReviews';
import { buildElementEditPrompt } from './flow-model';
import { useI18n } from '../i18n';
import { CanvasLinks, useCanvasLinks } from './CanvasLinks';
import { PrototypePane } from './PrototypePane';
import { AiNote, type EditTarget } from './QuickNote';
import { EditQueue, createEditItem, useEditQueue, useEditRun } from './EditQueue';
import { isSharePreview } from './share-mode';
import './PreviewCanvas.css';
import './LiveCanvas.css';

type Point = { left: number; top: number };
type Camera = Point & { zoom: number };
type Positions = Record<string, Point>;

function zoomAt(camera: Camera, factor: number, left: number, top: number) {
  const zoom = Math.min(2, Math.max(0.08, camera.zoom * factor));
  const ratio = zoom / camera.zoom;
  return { left: left - (left - camera.left) * ratio, top: top - (top - camera.top) * ratio, zoom };
}

export function LiveCanvas({ projectId, conversationId, pages, query, onOpen, onSend, onClose, runInFlight = false }: {
  projectId: string;
  conversationId?: string | null;
  pages: { path: string; title: string; version?: number; prd?: ProjectPrd | null }[];
  onSend?: ReviewSend;
  onClose?: () => void;
  query: string;
  onOpen: (path: string) => void;
  runInFlight?: boolean;
}) {
  // 分享出去的页面只读：不出现 AI 编辑 / 问 Agent。
  const shareOnly = isSharePreview();
  const { locale } = useI18n();
  const review = useCanvasReviews(projectId, shareOnly ? null : conversationId, onSend);
  const reviewing = !shareOnly && !!conversationId && review.enabled;
  const active = reviewing ? review.active : null;
  const [reviewPick, setReviewPick] = useState(false);
  function closeReview() { setReviewPick(false); review.select(null); }
  function exitReview() { closeReview(); review.enable(false); }
  const viewport = useRef<HTMLDivElement>(null);
  const drag = useRef<(left: number, top: number) => void>();
  const queue = useEditQueue();
  useEditRun(queue, runInFlight);
  const graph = useCanvasLinks(projectId, query);
  const [link, setLink] = useState<{ source: string; anchor: string } | null>(null);
  const [linking, setLinking] = useState(false);
  function stopLink() {
    setLinking(false);
    setLink(null);
  }
  function connect(destination: string) {
    if (!link || destination === link.source) return;
    const rest = graph.links.filter(item => item.source !== link.source || item.anchor !== link.anchor);
    void graph.save([...rest, { ...link, destination }]);
    stopLink();
  }
  const [picking, setPicking] = useState(false);
  const [note, setNote] = useState<{ path: string; target: EditTarget | null } | null>(null);
  const selecting = (picking || linking || (reviewing && reviewPick)) && !note && !link;
  const [reload, setReload] = useState<Record<string, number>>({});
  const [running, setRunning] = useState('');
  const [front, setFront] = useState('');
  const current = pages.find(page => page.path === front) ?? pages[0];
  const [desktop, setDesktop] = useState(false);
  const [manualPath, setManualPath] = useState<string | null>(null);
  const [devices, setDevices] = useState<Record<string, 'mobile' | 'desktop'>>({});
  const [offsets, setOffsets] = useState<Positions>({});
  const [size, setSize] = useState({ width: 1100, height: 720 });
  const [camera, setCamera] = useState<Camera | null>(null);
  const width = desktop ? 1280 : 390;
  const height = desktop ? 800 : 844;
  const detectedDevice = current ? devices[current.path] : undefined;
  useEffect(() => {
    if (current && manualPath === current.path) return;
    if (detectedDevice) setDesktop(detectedDevice === 'desktop');
  }, [detectedDevice, manualPath, current?.path]);
  const columns = Math.max(1, Math.ceil(Math.sqrt(pages.length * height / width * size.width / size.height)));
  const boards = pages.map((page, index) => ({ page, ...(offsets[page.path] ?? {
    left: (index % columns) * (width + 60), top: Math.floor(index / columns) * (height + 156),
  }) }));
  function fit(initial = false) {
    if (boards.length === 0) return { left: 0, top: 0, zoom: 1 };
    const left = Math.min(...boards.map(board => board.left));
    const top = Math.min(...boards.map(board => board.top));
    const span = Math.max(...boards.map(board => board.left)) + width - left;
    const depth = Math.max(...boards.map(board => board.top)) + height - top;
    const zoom = Math.max(0.08, Math.min(1, (size.width - 56) / span, (size.height - 100) / depth));
    const start = Math.min(desktop ? 0.35 : 0.55, (size.width - 56) / width, (size.height - 100) / height);
    if (initial && boards.length > 6 && zoom < start) return { left: 28, top: 58, zoom: start };
    return { left: (size.width - span * zoom) / 2 - left * zoom, top: (size.height - depth * zoom) / 2 - top * zoom + 8, zoom };
  }
  const view = camera ?? fit(true);
  const { left, top, zoom: scale } = view;
  const pageKey = pages.map(page => page.path).join('|');
  const editAnchors = useMemo(() => queue.items.flatMap(item => item.anchor ? [{ path: item.path, anchor: item.anchor }] : []), [queue.items]);
  const pinsByPage = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const path of pageKey ? pageKey.split('|') : []) {
      const anchors = new Set(graph.pins.get(path) ?? []);
      for (const item of editAnchors) if (item.path === path) anchors.add(item.anchor);
      if (reviewing) for (const t of review.threads) if (t.path === path && t.anchor && !t.resolved) anchors.add(t.anchor);
      map.set(path, [...anchors]);
    }
    return map;
  }, [editAnchors, graph.pins, pageKey, reviewing, review.threads]);
  function reviewRect(path: string, anchor: string) {
    return graph.points[path]?.find(item => item.anchor === anchor && item.visible && item.count === 1);
  }
  const board = active && boards.find(item => item.page.path === active.path);
  const spot = active && (reviewRect(active.path, active.anchor) ?? active.element?.rect);
  const point = board && spot ? { left: left + (board.left + spot.x + spot.width) * scale + 12,
    top: top + (board.top + spot.y) * scale } : undefined;
  const selected = note && boards.find(board => board.page.path === note.path);
  const rect = note?.target?.rect;
  const position = selected && rect ? {
    ...rect, x: left + (selected.left + rect.x) * scale, y: top + (selected.top + rect.y) * scale,
    width: rect.width * scale, height: rect.height * scale,
  } : undefined;
  const zoom = (factor: number) => setCamera(zoomAt(view, factor, size.width / 2, size.height / 2));
  const clearEdit = (id: string) => queue.update(current => {
    const items = current.items.filter(item => item.id !== id);
    return items.length === current.items.length ? current : { ...current, items };
  });
  async function submitEdit(prompt: string, draft: boolean, text?: string) {
    if (!onSend) {
      await navigator.clipboard.writeText(prompt);
      return true;
    }
    const target = note?.target;
    const path = note?.path;
    const accepted = await onSend(prompt, draft);
    if (!accepted || !target?.anchor || !path) return accepted;
    const live = graph.points[path]?.find(rect => rect.anchor === target.anchor && rect.visible && rect.count === 1);
    const rect = live ?? target.rect;
    queue.update(current => ({
      ...current,
      items: [...current.items, createEditItem({
        path, note: text ?? prompt, prompt, anchor: target.anchor, rect, status: 'sent',
      })],
    }));
    return true;
  }
  const center = (path: string) => {
    const board = boards.find(item => item.page.path === path);
    if (!board) return;
    const zoom = Math.max(0.08, Math.min(1, (size.width - 48) / width, (size.height - 100) / height));
    setFront(path);
    setCamera({ left: size.width / 2 - (board.left + width / 2) * zoom,
      top: size.height / 2 - (board.top + height / 2) * zoom + 8, zoom });
  };
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (note || !(event.target instanceof Element) || event.target.closest('textarea,input,select,[contenteditable=true]')) return;
      if (event.key === 'Escape') { setPicking(false); setRunning(''); stopLink(); closeReview(); }
      if (!(event.metaKey || event.ctrlKey) || !['0', '=', '+', '-'].includes(event.key)) return;
      event.preventDefault();
      zoom(event.key === '0' ? 1 / view.zoom : event.key === '-' ? 0.8 : 1.25);
    }
    const root = viewport.current?.closest('section');
    root?.addEventListener('keydown', key);
    return () => root?.removeEventListener('keydown', key);
  });
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    node.focus({ preventScroll: true });
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width && entry.contentRect.height) setSize(entry.contentRect);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  useEffect(() => {
    const node = viewport.current;
    if (!node) return;
    function wheel(event: WheelEvent) {
      if (event.target instanceof Element && event.target.closest('.oneprd-note,.oneprd-ai-mark')) return;
      event.preventDefault();
      const rect = node!.getBoundingClientRect();
      setCamera(current => zoomAt(current ?? { left, top, zoom: scale }, Math.exp(-event.deltaY * 0.002), event.clientX - rect.left, event.clientY - rect.top));
    }
    node.addEventListener('wheel', wheel, { passive: false });
    return () => node.removeEventListener('wheel', wheel);
  }, [left, top, scale]);

  return <section className="pvc-shell live-canvas" aria-label="画布">
    <div className="pvc-toolbar">
      {onClose && <button className="pvc-tool-btn pvc-icon-btn" type="button" aria-label="关闭画布" title="关闭画布" onClick={onClose}><X size={15} /></button>}
      {current && <select className="pvc-tool-btn live-pages" aria-label="定位画板" title="定位画板" value={current.path} onChange={event => center(event.target.value)}>
        {pages.map(page => <option key={page.path} value={page.path}>{page.title}</option>)}
      </select>}
      <div className="pvc-segment">
        {['手机', '桌面'].map((label, index) => <button type="button" key={label} aria-pressed={desktop === !!index}
          className={desktop === !!index ? 'is-active' : ''} onClick={() => {
            if (desktop === !!index) return;
            setManualPath(current?.path ?? null);
            setDesktop(!!index); setOffsets({}); setCamera(null);
          }}>{label}</button>)}
      </div>
      <span className="pvc-toolbar__spacer" />
      {onSend && <button type="button" className="pvc-tool-btn" aria-pressed={linking} disabled={pages.length < 2 || !!note || graph.busy || reviewing}
        title="选中一个控件，再点目标画板建立连线" onClick={() => {
          if (linking) return stopLink();
          setRunning(''); setPicking(false); setLinking(true);
        }}><Spline size={14} />{linking ? '取消连线' : '连线'}</button>}
      {!shareOnly && <button className="pvc-tool-btn" type="button" disabled={!current || !!note} aria-pressed={picking} title="点击画板内的元素，提出修改意见"
        onClick={() => { exitReview(); stopLink(); setRunning(''); setPicking(!picking); }}><Sparkles size={14} />{picking ? '取消点选' : 'AI 编辑'}</button>}
      {!shareOnly && conversationId && <Button className="pvc-tool-btn" size="sm" disabled={!current || !!note} aria-pressed={reviewing}
        onClick={() => {
          if (reviewing) return exitReview();
          stopLink(); setRunning(''); setPicking(false); review.enable(true);
        }}><MessageSquarePlus size={14} />{review.copy.title}</Button>}
      {!shareOnly && <button className="pvc-tool-btn" type="button" disabled={!current || !!note} title="就选中的页面提问"
        onClick={() => { exitReview(); stopLink(); setPicking(false); if (current) setNote({ path: current.path, target: null }); }}>问 Agent</button>}
      <button className="pvc-tool-btn" type="button" title="重新排列所有页面" onClick={() => { setOffsets({}); setCamera(null); }}>排齐</button>
      <button className="pvc-tool-btn pvc-icon-btn" type="button" title="缩小" aria-label="缩小" onClick={() => zoom(0.8)}><Minus size={14} /></button>
      <select className="pvc-zoom-value" title="缩放比例" aria-label="缩放比例" value={Math.round(view.zoom * 100)}
        onChange={event => zoom(Number(event.target.value) / 100 / view.zoom)}>
        {Array.from(new Set([25, 50, 75, 100, 150, 200, Math.round(view.zoom * 100)])).sort((first, second) => first - second)
          .map(amount => <option value={amount} key={amount}>{amount}%</option>)}
      </select>
      <button className="pvc-tool-btn pvc-icon-btn" type="button" title="放大" aria-label="放大" onClick={() => zoom(1.25)}><Plus size={14} /></button>
      <button className="pvc-tool-btn" type="button" title="适应画布" aria-label="适应画布" onClick={() => setCamera(fit())}><Maximize size={14} /><span>适应画布</span></button>
    </div>
    <div className="live-stage" tabIndex={0} ref={viewport} onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || (event.target as Element).closest('button,.oneprd-note,.oneprd-ai-mark')) return;
      const path = (event.target as Element).closest<HTMLElement>('[data-board]')?.dataset.board;
      const board = boards.find(item => item.page.path === path);
      const { clientX, clientY } = event;
      event.currentTarget.setPointerCapture(event.pointerId);
      if (path) setFront(path);
      setCamera(view);
      drag.current = (left, top) => {
        const deltaX = left - clientX;
        const deltaY = top - clientY;
        if (!board) return setCamera({ ...view, left: view.left + deltaX, top: view.top + deltaY });
        setOffsets(current => ({ ...current, [board.page.path]: {
          left: board.left + deltaX / view.zoom, top: board.top + deltaY / view.zoom,
        } }));
      };
    }} onPointerMove={event => {
      if (event.isPrimary) drag.current?.(event.clientX, event.clientY);
    }} onLostPointerCapture={() => { drag.current = undefined; }}>
      {boards.map(({ page, left, top }) => {
        const playing = page.path === running;
        const screenX = view.left + left * view.zoom;
        const screenY = view.top + top * view.zoom;
        const pins = pinsByPage.get(page.path) ?? [];
        const marks = queue.items.flatMap(item => {
          if (item.path !== page.path) return [];
          const live = item.anchor
            ? graph.points[page.path]?.find(rect => rect.anchor === item.anchor && rect.visible && rect.count === 1)
            : undefined;
          const rect = live ?? item.rect;
          if (!rect || rect.visible === false || rect.width <= 0 || rect.height <= 0) return [];
          return [{ item, rect: {
            ...rect,
            x: rect.x * view.zoom,
            y: rect.y * view.zoom,
            width: rect.width * view.zoom,
            height: rect.height * view.zoom,
          } }];
        });
        if (!playing && (screenX > size.width || screenY > size.height + 34 ||
          screenX + width * view.zoom < 0 || screenY + height * view.zoom < 0)) return null;
        const label = playing ? '停止' : '运行';
        const toggle = () => { exitReview(); stopLink(); setPicking(false); setRunning(playing ? '' : page.path); setFront(page.path); };
        return <article className="live-board" key={page.path} data-board={page.path} style={{
          left: screenX, top: screenY,
          width: width * view.zoom, height: height * view.zoom, zIndex: front === page.path ? 1 : 0,
        }}>
          <header>
            <strong title={page.path}>{page.title}</strong>
            <button type="button" aria-label={'重置' + page.title} title="重置原型" onClick={() => setReload(items => ({ ...items, [page.path]: (items[page.path] ?? 0) + 1 }))}><RotateCcw size={14} /></button>
            <button type="button" aria-label={label + page.title} title={label} onClick={toggle} aria-pressed={playing}>
              {playing ? <Square size={14} /> : <Play size={14} />}<span>{label}</span>
            </button>
            <button type="button" aria-label={'打开' + page.title} title="打开页面" onClick={() => onOpen(page.path)}><ArrowUpRight size={16} /></button>
          </header>
          {link && page.path !== link.source && <button type="button" className="live-destination" onClick={() => connect(page.path)}>
            <span>连接到 {page.title}</span></button>}
          <div className="live-frame" ref={node => { if (node) node.inert = !playing && !selecting; }} style={{ width, height, transform: 'scale(' + view.zoom + ')' }}>
            <PrototypePane key={[page.version, reload[page.path]].join(':')} projectId={projectId} query={query}
              target={{ path: page.path, anchor: '', label: page.title }} picking={selecting}
              pins={pins} onRects={rects => graph.measure(page.path, rects)}
              highlight={active?.path === page.path ? active.anchor : link?.source === page.path ? link.anchor : note?.path === page.path ? note.target?.anchor : undefined}
              onDeviceDetect={next => setDevices(current => current[page.path] === next ? current : { ...current, [page.path]: next })}
              onEdit={target => {
                if (!target) { closeReview(); stopLink(); setPicking(false); return; }
                setFront(page.path);
                if (reviewing) {
                  setReviewPick(false);
                  review.select({ path: page.path, label: page.title, anchor: target.anchor, element: target });
                  return;
                }
                if (linking) {
                  viewport.current?.focus();
                  setLink({ source: page.path, anchor: target.anchor });
                  return;
                }
                setNote({ path: page.path, target });
              }} />
          </div>
          {reviewing && review.threads.filter(t => !t.resolved && t.path === page.path).map((t, index) => {
            const hit = reviewRect(t.path, t.anchor);
            const x = hit ? (hit.x + hit.width) * scale : 20 + index * 30;
            const y = hit ? hit.y * scale : 18;
            return <Button key={t.id} className="live-review-pin" aria-label={`${review.copy.pin} ${t.number}`}
              title={t.messages[0]?.text} style={{ left: Math.min(width * scale - 12, Math.max(12, x)), top: Math.max(12, y) }}
              onClick={() => { setFront(t.path); setReviewPick(false); review.select(t); }}>{t.number}</Button>;
          })}
          {marks.length > 0 && <AiEditMarks marks={marks} bounds={{ width: width * view.zoom, height: height * view.zoom }} onClear={clearEdit} />}
        </article>;
      })}
      <CanvasLinks state={graph} boards={boards} view={view} width={width} height={height} editable={!!onSend && !selecting} />
      {reviewing && <AiEdit2Panel threads={review.threads} active={active} point={point} picking={reviewPick}
        busy={review.busy} error={review.error} canSend={review.canSend}
        onPick={() => { review.select(null); setRunning(''); setReviewPick(!reviewPick); }}
        onPage={() => { setReviewPick(false); if (current) review.select({ path: current.path, label: current.title, anchor: '' }); }}
        onOpen={thread => { setReviewPick(false); center(thread.path); review.select(thread); }}
        onClose={closeReview} onExit={exitReview} onResolve={t => void review.change(t)} onDelete={t => void review.change(t, true)}
        onSubmit={(text, ask) => review.submit(text, ask && active ? buildElementEditPrompt({
          note: text, path: active.path, zh: locale.startsWith('zh'), prd: board?.page.prd,
          target: active.element ?? (active.anchor ? { anchor: active.anchor, html: '' } : undefined),
        }) : undefined)} />}
      {reviewing && reviewPick && <div className="live-hint">{review.copy.pickHint}</div>}
      {note && <AiNote path={note.path} target={note.target} prd={pages.find(page => page.path === note.path)?.prd}
        stage={size} rect={position} copyOnly={!onSend}
        onSubmit={submitEdit}
        onStage={item => {
          queue.update(state => ({ ...state, items: [...state.items, createEditItem({ ...item, status: 'draft' })] }));
          setNote(null);
        }} onClose={() => { setNote(null); setPicking(false); }} />}
      {!reviewing && !note && onSend && queue.items.length > 0 && <EditQueue queue={queue} send={onSend} />}
      {!reviewing && !note && !queue.items.length && <div className="live-hint">{link ? '点击目标画板完成连线' : linking ? '点击要连线的按钮或元素' : picking ? '点击画板内的元素，输入修改意见' : graph.error || (pages.length ? '拖动画板调整位置 · 拖动空白处平移 · 滚轮缩放 · 点击运行体验原型' : '暂无可预览的 HTML 页面')}</div>}
    </div>
  </section>;
}
