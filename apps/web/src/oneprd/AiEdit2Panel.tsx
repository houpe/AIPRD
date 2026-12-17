import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import { FileText, MessageSquare, MessageSquarePlus, Send, Trash2, X } from 'lucide-react';
import type { ReviewThread } from '@open-design/contracts';
import { Button } from '@open-design/components';
import { isRtlLocale, useI18n } from '../i18n';
import { reviewCopy, type ReviewCopy } from './review-copy';
import styles from './AiEdit2Panel.module.css';

type ReviewTarget = { path: string; anchor: string; label: string; id?: string };
type Stage = { width: number; height: number };

export type AiEdit2PanelProps = {
  threads: ReviewThread[];
  active: ReviewTarget | null;
  point?: { left: number; top: number };
  picking: boolean;
  busy: boolean;
  error: string;
  canSend: boolean;
  onPick: () => void;
  onPage: () => void;
  onOpen: (thread: ReviewThread) => void;
  onClose: () => void;
  onSubmit: (text: string, ask: boolean) => Promise<boolean>;
  onResolve: (thread: ReviewThread) => void;
  onDelete: (thread: ReviewThread) => void;
  onExit: () => void;
};

// 画布自己监听 pointerdown / wheel，评论层里的点击和滚动不能被它当成拖拽和缩放。
function stopPointer(event: ReactPointerEvent<HTMLElement>) {
  event.stopPropagation();
}

// 后端只给状态，提示文案在本地按界面语言出。
function messageState(message: ReviewThread['messages'][number], copy: ReviewCopy) {
  if (message.state === 'waiting') return copy.waiting;
  if (message.state === 'failed') return copy.failed;
  return '';
}

function threadState(thread: ReviewThread, copy: ReviewCopy) {
  if (thread.messages.some(message => message.state === 'waiting')) return copy.waiting;
  if (thread.messages.some(message => message.state === 'failed')) return copy.failed;
  return '';
}

// 弹窗贴着点选位置，但不许出容器：量得到容器就按像素夹，量不到交给 CSS clamp 兜底。
function clampPoint(point: { left: number; top: number } | undefined, stage: Stage) {
  if (!point || !stage.width || !stage.height) return point;
  return {
    left: Math.min(Math.max(12, point.left), Math.max(12, stage.width - 344)),
    top: Math.min(Math.max(12, point.top), Math.max(12, stage.height - 220)),
  };
}

function ThreadHistory({ thread, copy }: { thread: ReviewThread; copy: ReviewCopy }) {
  const list = useRef<HTMLDivElement>(null);
  const count = thread.messages.length;
  useEffect(() => {
    const node = list.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [count]);
  return <div className={styles.history} ref={list}>
    {thread.messages.map((message, index) => <div key={index}
      className={message.role === 'user' ? styles.msgUser : styles.msgAi}>
      <span className={styles.who}>{message.role === 'user' ? copy.me : copy.ai}</span>
      <p>{message.text || copy.emptyMessage}</p>
      {messageState(message, copy) && <small className={styles.state}>{messageState(message, copy)}</small>}
    </div>)}
  </div>;
}

function ThreadCard({ thread, copy, onOpen, onResolve, onDelete }: {
  thread: ReviewThread;
  copy: ReviewCopy;
  onOpen: (thread: ReviewThread) => void;
  onResolve: (thread: ReviewThread) => void;
  onDelete: (thread: ReviewThread) => void;
}) {
  // 删除要点两次：第一次只是上膛，避免误触把整条评论丢掉。
  const [armed, setArmed] = useState(false);
  const last = thread.messages[thread.messages.length - 1];
  const state = threadState(thread, copy);
  return <article className={styles.card} onClick={() => onOpen(thread)}>
    <header>
      <span className={styles.num}>{thread.number}</span>
      <strong>{thread.label || copy.pageComment}</strong>
    </header>
    {thread.anchor && <code className={styles.anchor}>{thread.anchor}</code>}
    <p className={styles.preview}>{last?.text || copy.emptyPreview}</p>
    {state && <p className={styles.state}>{state}</p>}
    <footer>
      <Button variant="ghost" size="sm" onClick={event => { event.stopPropagation(); onOpen(thread); }}>{copy.open}</Button>
      <Button variant="ghost" size="sm" onClick={event => { event.stopPropagation(); onResolve(thread); }}>
        {thread.resolved ? copy.reopen : copy.resolve}
      </Button>
      <Button variant="ghost" size="sm" className={styles.danger} aria-pressed={armed}
        onBlur={() => setArmed(false)}
        onClick={event => {
          event.stopPropagation();
          if (!armed) return setArmed(true);
          setArmed(false);
          onDelete(thread);
        }}><Trash2 size={11} />{armed ? copy.confirmRemove : copy.remove}</Button>
    </footer>
  </article>;
}

export function AiEdit2Panel({
  threads, active, point, picking, busy, error, canSend,
  onPick, onPage, onOpen, onClose, onSubmit, onResolve, onDelete, onExit,
}: AiEdit2PanelProps) {
  const { locale } = useI18n();
  const copy = reviewCopy(locale);
  const root = useRef<HTMLDivElement>(null);
  const pending = useRef(false);
  const [stage, setStage] = useState<Stage>({ width: 0, height: 0 });
  const [drawer, setDrawer] = useState(false);
  const [tab, setTab] = useState<'open' | 'done'>('open');
  const [text, setText] = useState('');
  const [ask, setAsk] = useState(false);
  const open = threads.filter(thread => !thread.resolved);
  const done = threads.filter(thread => thread.resolved);
  const shown = tab === 'open' ? open : done;
  const thread = active?.id ? threads.find(item => item.id === active.id) : undefined;
  const target = active ? [active.path, active.anchor, active.id ?? ''].join('|') : '';
  const spot = clampPoint(point ? { left: point.left + 16, top: point.top } : undefined, stage);

  useEffect(() => {
    const node = root.current;
    if (!node) return;
    const stop = (event: WheelEvent) => event.stopPropagation();
    node.addEventListener('wheel', stop);
    if (typeof ResizeObserver === 'undefined') return () => node.removeEventListener('wheel', stop);
    const observer = new ResizeObserver(([entry]) => {
      const rect = entry?.contentRect;
      if (rect) setStage({ width: rect.width, height: rect.height });
    });
    observer.observe(node);
    return () => { node.removeEventListener('wheel', stop); observer.disconnect(); };
  }, []);

  // 换了评论对象就不带上一条草稿，免得把意见发到别的元素上。
  useEffect(() => setText(''), [target]);

  // 回看已有评论时收起列表，免得两处同时出现同一条内容。
  useEffect(() => { if (active?.id) setDrawer(false); }, [active?.id]);

  function openThread(item: ReviewThread) {
    setDrawer(false);
    onOpen(item);
  }

  async function submit() {
    const value = text.trim();
    if (!value || busy || pending.current) return;
    pending.current = true;
    try {
      const sent = await onSubmit(value, ask && canSend);
      if (!sent) return;
      setText('');
      // 新评论发完就收起；接着回复的评论留着，方便看 AI 处理中或失败。
      if (!active?.id) onClose();
    } finally {
      pending.current = false;
    }
  }

  return <div className={styles.root} data-review="" ref={root} dir={isRtlLocale(locale) ? 'rtl' : 'ltr'}>
    {active && <div className={point ? styles.popover : styles.popoverPage} role="dialog"
      aria-label={thread ? copy.dialogThread : copy.dialogNew} onPointerDown={stopPointer}
      style={{ '--x': `${spot?.left ?? 0}px`, '--y': `${spot?.top ?? 0}px` } as CSSProperties}>
      <header className={styles.head}>
        <div className={styles.title}>
          <strong>{active.label || thread?.label || copy.pageComment}</strong>
          {active.anchor && <code className={styles.anchor}>{active.anchor}</code>}
          {thread?.resolved && <span className={styles.pill}>{copy.resolved}</span>}
        </div>
        <Button variant="ghost" size="sm" aria-label={copy.close} title={copy.close} onClick={onClose}><X size={13} /></Button>
      </header>
      {thread && <ThreadHistory thread={thread} copy={copy} />}
      <textarea className={styles.input} value={text} autoFocus rows={thread ? 3 : 4}
        placeholder={thread ? copy.placeholderReply : copy.placeholderNew}
        onChange={event => setText(event.target.value)}
        onKeyDown={event => {
          if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void submit();
        }} />
      <footer className={styles.foot}>
        <label className={styles.ask}>
          <input type="checkbox" checked={ask && canSend} disabled={!canSend}
            onChange={event => setAsk(event.target.checked)} />
          <span>{canSend ? copy.ask : copy.askOff}</span>
        </label>
        <Button variant="primary" size="sm" disabled={!text.trim() || busy} onClick={() => void submit()}>
          <Send size={11} />{busy ? copy.sending : copy.send}
        </Button>
      </footer>
    </div>}

    {drawer && <aside className={styles.drawer} aria-label={copy.listLabel} onPointerDown={stopPointer}>
      <header className={styles.head}>
        <strong>{copy.listHead} · {threads.length}</strong>
        <Button variant="ghost" size="sm" aria-label={copy.closeList} title={copy.closeList}
          onClick={() => setDrawer(false)}><X size={13} /></Button>
      </header>
      <div className={styles.tabs} role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'open'} className={tab === 'open' ? styles.tabOn : styles.tab}
          onClick={() => setTab('open')}>{copy.openTab} {open.length}</button>
        <button type="button" role="tab" aria-selected={tab === 'done'} className={tab === 'done' ? styles.tabOn : styles.tab}
          onClick={() => setTab('done')}>{copy.doneTab} {done.length}</button>
      </div>
      <div className={styles.list}>
        {shown.length === 0
          ? <p className={styles.empty}>{tab === 'open' ? copy.emptyOpen : copy.emptyDone}</p>
          : shown.map(item => <ThreadCard key={item.id} thread={item} copy={copy}
            onOpen={openThread} onResolve={onResolve} onDelete={onDelete} />)}
      </div>
    </aside>}

    <div className={styles.tools} onPointerDown={stopPointer}>
      {error && <p className={styles.error} role="status">{error}</p>}
      <div className={styles.bar} role="toolbar" aria-label={copy.toolbar}>
        <Button variant={picking ? 'primary' : 'secondary'} size="sm" aria-pressed={picking}
          title={copy.pickHint} onClick={onPick}>
          <MessageSquarePlus size={12} />{picking ? copy.cancelPick : copy.addComment}
        </Button>
        <Button variant="secondary" size="sm" title={copy.pageCommentTitle} onClick={onPage}>
          <FileText size={12} />{copy.pageComment}
        </Button>
        <Button variant={drawer ? 'primary' : 'secondary'} size="sm" aria-expanded={drawer}
          title={copy.listTitle} onClick={() => setDrawer(!drawer)}>
          <MessageSquare size={12} /><span>{copy.openTab} {open.length}</span>
          <span className={styles.done}>· {copy.doneTab} {done.length}</span>
        </Button>
        <Button variant="ghost" size="sm" aria-label={copy.exit} title={copy.exit} onClick={onExit}><X size={12} /></Button>
      </div>
    </div>
  </div>;
}
