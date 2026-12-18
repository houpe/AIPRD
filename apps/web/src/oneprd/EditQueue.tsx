import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { OneprdRect } from './bridge';

export type EditStatus = 'draft' | 'sent' | 'done' | 'failed';
export type EditItem = {
  id: string;
  path: string;
  note: string;
  prompt: string;
  anchor?: string;
  rect?: OneprdRect;
  status: EditStatus;
  seenRun?: boolean;
};
type Queue = { items: EditItem[]; busy: boolean; failed: boolean };
const empty: Queue = { items: [], busy: false, failed: false };
const Context = createContext<ReturnType<typeof useQueueState> | null>(null);
let editSequence = 0;

export function createEditItem(item: Omit<EditItem, 'id'>): EditItem {
  editSequence += 1;
  return { ...item, id: 'edit-' + editSequence };
}

function useQueueState(scope: string) {
  const [queues, setQueues] = useState<Record<string, Queue>>({});
  const update = useCallback((change: (current: Queue) => Queue) => setQueues(all => {
    const current = all[scope] ?? empty;
    const next = change(current);
    return next === current ? all : { ...all, [scope]: next };
  }), [scope]);
  return { scope, ...(queues[scope] ?? empty), update };
}

export function EditProvider({ scope, children }: { scope: string; children: ReactNode }) {
  const value = useQueueState(scope);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export function useEditQueue() {
  const shared = useContext(Context);
  const local = useQueueState('local');
  return shared ?? local;
}

export function useEditRun(queue: ReturnType<typeof useEditQueue>, running: boolean) {
  const previous = useRef(running);
  const { update } = queue;
  useEffect(() => {
    const ended = !running && previous.current;
    previous.current = running;
    update(current => {
      let changed = false;
      const items = current.items.map(item => {
        if (item.status !== 'sent') return item;
        if (running && !item.seenRun) {
          changed = true;
          return { ...item, seenRun: true };
        }
        if (ended && item.seenRun) {
          changed = true;
          return { ...item, status: 'done' as const, seenRun: false };
        }
        return item;
      });
      return changed ? { ...current, items } : current;
    });
  }, [queue.items, running, update]);
}

export function EditQueue({ queue, send }: {
  queue: ReturnType<typeof useEditQueue>;
  send: (prompt: string, draft: boolean) => Promise<boolean>;
}) {
  const { locale, t } = useI18n();
  const zh = locale.startsWith('zh');
  const [expanded, setExpanded] = useState(false);
  const { items, busy, failed, update } = queue;
  const pending = items.filter(item => item.status === 'draft' || item.status === 'failed');
  async function submit() {
    if (busy || pending.length === 0) return;
    update(current => ({ ...current, busy: true, failed: false }));
    const prompt = pending.map((item, index) => (index + 1) + '. ' + item.prompt).join('\n\n');
    const sentIds = new Set(pending.map(item => item.id));
    const accepted = await send(prompt, false).catch(() => false);
    update(current => ({ busy: false, failed: !accepted,
      items: accepted
        ? current.items.map(item => sentIds.has(item.id)
          ? { ...item, status: 'sent', seenRun: false }
          : item)
        : current.items.map(item => sentIds.has(item.id)
          ? { ...item, status: 'failed', seenRun: false }
          : item) }));
  }
  if (pending.length === 0 && !failed) return null;
  return <aside className="oneprd-note oneprd-queue">
    {expanded && <ol>{pending.map((item, index) => <li key={item.id}>
      <span><small>{item.path}</small>{item.note}</span>
      <button type="button" className="oneprd-icon" disabled={busy} aria-label={zh ? '移除第 ' + (index + 1) + ' 条' : 'Remove edit ' + (index + 1)}
        onClick={() => update(current => ({ ...current, items: current.items.filter(entry => entry.id !== item.id) }))}><X size={14} /></button>
    </li>)}</ol>}
    {failed && <span role="alert">{t('chat.annotationFailed')}</span>}
    <footer>
      <button type="button" className="oneprd-link" aria-expanded={expanded} aria-label={zh ? '查看修改' : 'Review edits'}
        onClick={() => setExpanded(!expanded)}>{pending.length}{zh ? ' 条待发送 · ' : ' edits · '}{expanded ? (zh ? '收起' : 'Hide') : (zh ? '查看' : 'View')}</button>
      <button type="button" className="oneprd-button oneprd-button--primary" disabled={busy} onClick={() => void submit()}>{zh ? '全部发送' : 'Send all'}</button>
    </footer>
  </aside>;
}
