import { useEffect, useRef, useState } from 'react';
import type { ReviewThread, ReviewThreadCreateRequest, ReviewThreadAppendRequest, ReviewThreadStatusRequest } from '@open-design/contracts';
import { useProjectCollabContext } from '../collab/collab-context';
import { workspaceProjectHeaders } from '../collab/workspace-identity';
import { randomUUID } from '../utils/uuid';
import { useI18n } from '../i18n';
import { reviewCopy } from './review-copy';
import type { EditTarget } from './QuickNote';

type Target = Pick<ReviewThread, 'path' | 'anchor' | 'label'> & { id?: string; element?: EditTarget };
type Change = ReviewThreadCreateRequest | ReviewThreadAppendRequest | ReviewThreadStatusRequest;
export type ReviewSend = (prompt: string, draft: boolean, assistantMessageId?: string) => Promise<boolean>;

export function useCanvasReviews(projectId: string, conversationId: string | null | undefined, send?: ReviewSend) {
  const { locale } = useI18n();
  const copy = reviewCopy(locale);
  const { workspaceContext } = useProjectCollabContext();
  const [enabled, enable] = useState(false);
  const [active, select] = useState<Target | null>(null);
  const [threads, setThreads] = useState<ReviewThread[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const revision = useRef(0);
  const url = `/api/projects/${encodeURIComponent(projectId)}/review-threads`;
  const waiting = threads.some(t => t.messages.some(m => m.state === 'waiting'));
  const current = threads.find(t => t.id === active?.id);
  const foreign = current && current.conversationId !== conversationId;

  useEffect(() => {
    if (!enabled || !conversationId) return;
    const controller = new AbortController();
    let timer: number | undefined;
    async function load() {
      const version = revision.current;
      try {
        const response = await fetch(url, { signal: controller.signal,
          headers: workspaceContext ? workspaceProjectHeaders(workspaceContext) : undefined, cache: 'no-store' });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted && version === revision.current) {
          setThreads(data.threads);
          setError(old => old === copy.loadError ? '' : old);
        }
      } catch {
        if (!controller.signal.aborted && version === revision.current) setError(copy.loadError);
      }
      if (waiting && !controller.signal.aborted) timer = window.setTimeout(load, 2500);
    }
    void load();
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [enabled, url, conversationId, workspaceContext, waiting, copy.loadError]);

  async function write(id?: string, body?: Change): Promise<ReviewThread | undefined> {
    const response = await fetch(id ? `${url}/${encodeURIComponent(id)}` : url, {
      method: !body ? 'DELETE' : id ? 'PATCH' : 'POST',
      headers: { ...(workspaceContext ? workspaceProjectHeaders(workspaceContext) : {}), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!response.ok) throw new Error();
    const { thread } = await response.json();
    revision.current++;
    setThreads(old => !id ? [thread, ...old] : !body ? old.filter(t => t.id !== id)
      : old.map(t => t.id === id ? thread : t));
    return thread;
  }

  async function submit(text: string, prompt?: string) {
    if (!active || !conversationId || busy) return false;
    const { id, path, anchor, label } = active;
    setBusy(true);
    setError('');
    let saved = false;
    let sent = false;
    try {
      const thread = await write(id, id ? { text } : { conversationId, path, anchor, label, text });
      if (!thread) return false;
      saved = true;
      if (prompt && send && !foreign) {
        const assistantMessageId = randomUUID();
        sent = await send(prompt, false, assistantMessageId);
        if (sent) await write(thread.id, { conversationId, assistantMessageId });
        else setError(copy.sendError);
      }
      return true;
    } catch {
      setError(sent ? copy.linkError : saved ? copy.sendError : copy.saveError);
      return saved;
    } finally { setBusy(false); }
  }

  async function change(thread: ReviewThread, remove = false) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await write(thread.id, remove ? undefined : { resolved: !thread.resolved });
      if (active?.id === thread.id) select(null);
    } catch { setError(copy.saveError); }
    finally { setBusy(false); }
  }

  return { enabled, enable, active, select, threads, busy, error: error || (foreign ? copy.anotherChat : ''),
    canSend: !!send && !foreign, copy, submit, change };
}
