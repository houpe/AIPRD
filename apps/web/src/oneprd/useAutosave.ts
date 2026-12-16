import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { registerNavigationGuard } from '../router';

type Flush = () => Promise<boolean>;
export type AutosaveNotice = { id: number; ok: boolean };
export const PendingSaves = createContext<Map<string, Flush> | null>(null);

// 手动保存、切页和定时保存共用同一个请求。请求期间又编辑时，只追加最新的一稿。
export function useAutosave<T>(path: string, draft: T, dirty: boolean, write: (value: T) => Promise<boolean>) {
  const pending = useContext(PendingSaves);
  const [saving, setSaving] = useState(false);
  const latest = useRef({ draft, dirty, write });
  const request = useRef<Promise<boolean> | null>(null);
  const timer = useRef<number>();
  const noticeId = useRef(0);
  const lastSuccess = useRef(0);
  const [notice, setNotice] = useState<AutosaveNotice>();
  useLayoutEffect(() => { latest.current = { draft, dirty, write }; });
  const clearNotice = useCallback(() => setNotice(undefined), []);

  const flush = useCallback(() => {
    window.clearTimeout(timer.current);
    if (request.current) return request.current;
    if (!latest.current.dirty) return Promise.resolve(true);
    setSaving(true);
    function report(ok: boolean) {
      if (ok) {
        const now = Date.now();
        if (now - lastSuccess.current < 6000) return;
        lastSuccess.current = now;
      }
      noticeId.current += 1;
      const next = { id: noticeId.current, ok };
      setNotice(next);
    }
    async function drain() {
      try {
        let job = latest.current;
        while (await job.write(job.draft)) {
          if (job.draft === latest.current.draft) {
            latest.current.dirty = false;
            report(true);
            return true;
          }
          job = latest.current;
          if (!job.dirty) {
            report(true);
            return true;
          }
        }
      } catch {
        report(false);
        return false;
      }
      report(false);
      return false;
    }
    request.current = drain().finally(() => {
      request.current = null;
      setSaving(false);
    });
    return request.current;
  }, []);

  useEffect(() => {
    if (!dirty) return;
    timer.current = window.setTimeout(flush, 750);
    return () => window.clearTimeout(timer.current);
  }, [dirty, draft, flush]);

  const unsaved = dirty || saving;
  useLayoutEffect(() => {
    if (!unsaved) return;
    pending?.set(path, flush);
    const unregister = registerNavigationGuard(flush);
    const warn = (event: BeforeUnloadEvent) => {
      if (!request.current && !latest.current.dirty) return;
      void flush();
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      pending?.delete(path);
      unregister();
      window.removeEventListener('beforeunload', warn);
    };
  }, [pending, path, unsaved, flush]);
  return { flush, saving, notice, clearNotice };
}
