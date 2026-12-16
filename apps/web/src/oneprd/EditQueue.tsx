import { createContext, useContext, useState, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';

type Edit = { path: string; note: string; prompt: string };
type Queue = { items: Edit[]; busy: boolean; failed: boolean };
const empty: Queue = { items: [], busy: false, failed: false };
const Context = createContext<ReturnType<typeof useQueueState> | null>(null);

function useQueueState(scope: string) {
  const [queues, setQueues] = useState<Record<string, Queue>>({});
  const update = (change: (current: Queue) => Queue) => setQueues(all => ({
    ...all, [scope]: change(all[scope] ?? empty),
  }));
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

export function EditQueue({ queue, send }: {
  queue: ReturnType<typeof useEditQueue>;
  send: (prompt: string, draft: boolean) => Promise<boolean>;
}) {
  const { locale, t } = useI18n();
  const zh = locale.startsWith('zh');
  const [expanded, setExpanded] = useState(false);
  const { items, busy, failed, update } = queue;
  async function submit() {
    if (busy) return;
    update(current => ({ ...current, busy: true, failed: false }));
    const prompt = items.map((item, index) => (index + 1) + '. ' + item.prompt).join('\n\n');
    const accepted = await send(prompt, false).catch(() => false);
    update(current => ({ busy: false, failed: !accepted,
      items: accepted ? current.items.filter(item => !items.includes(item)) : current.items }));
  }
  return <aside className="oneprd-note oneprd-queue">
    {expanded && <ol>{items.map((item, index) => <li key={index}>
      <span><small>{item.path}</small>{item.note}</span>
      <button type="button" className="oneprd-icon" disabled={busy} aria-label={zh ? '移除第 ' + (index + 1) + ' 条' : 'Remove edit ' + (index + 1)}
        onClick={() => update(current => ({ ...current, items: current.items.filter(entry => entry !== item) }))}><X size={14} /></button>
    </li>)}</ol>}
    {failed && <span role="alert">{t('chat.annotationFailed')}</span>}
    <footer>
      <button type="button" className="oneprd-link" aria-expanded={expanded} aria-label={zh ? '查看修改' : 'Review edits'}
        onClick={() => setExpanded(!expanded)}>{items.length}{zh ? ' 条待发送 · ' : ' edits · '}{expanded ? (zh ? '收起' : 'Hide') : (zh ? '查看' : 'View')}</button>
      <button type="button" className="oneprd-button oneprd-button--primary" disabled={busy} onClick={() => void submit()}>{zh ? '全部发送' : 'Send all'}</button>
    </footer>
  </aside>;
}
