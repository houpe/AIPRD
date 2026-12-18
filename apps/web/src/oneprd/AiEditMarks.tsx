import { useEffect, useState } from 'react';
import { Check, CircleAlert, Clock, MessageSquareText, Trash2, X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { OneprdRect } from './bridge';
import type { EditItem } from './EditQueue';

export type AiEditMark = { item: EditItem; rect: OneprdRect };

export function AiEditMarks({ marks, bounds, onClear }: {
  marks: AiEditMark[];
  bounds?: { width: number; height: number } | null;
  onClear: (id: string) => void;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (open && !marks.some(mark => mark.item.id === open)) setOpen(null);
  }, [marks, open]);
  if (marks.length === 0) return null;
  return <div className="oneprd-ai-marks" aria-label={zh ? 'AI 修改标记' : 'AI edit marks'}>
    {marks.map(({ item, rect }) => {
      const done = item.status === 'done';
      const failed = item.status === 'failed';
      const active = open === item.id;
      const flipX = !!bounds && rect.x + rect.width > bounds.width - 260;
      const flipY = !!bounds && rect.y < 16;
      const status = done
        ? (zh ? '处理完成' : 'Done')
        : item.status === 'sent'
          ? (zh ? '处理中' : 'In progress')
          : failed
            ? (zh ? '失败' : 'Failed')
            : (zh ? '待开始' : 'Not started');
      return <div key={item.id} className="oneprd-ai-mark" data-status={item.status}
        data-testid="ai-edit-mark" data-flip-x={flipX || undefined} data-flip-y={flipY || undefined}
        style={{ left: rect.x, top: rect.y, width: Math.max(rect.width, 8), height: Math.max(rect.height, 8) }}>
        <span className="oneprd-ai-mark__outline" aria-hidden="true" />
        <button type="button" className="oneprd-ai-mark__bubble" aria-expanded={active}
          aria-label={(zh ? '查看修改意见：' : 'View edit: ') + item.note}
          title={item.note} onClick={() => setOpen(active ? null : item.id)}>
          {done ? <Check size={12} strokeWidth={2.4} />
            : item.status === 'sent' ? <Clock size={12} strokeWidth={2.4} />
              : failed ? <CircleAlert size={12} strokeWidth={2.4} />
                : <MessageSquareText size={12} />}
        </button>
        {active && <div className="oneprd-ai-mark__panel" role="dialog" aria-label={zh ? '修改意见' : 'Edit note'}>
          <header>
            <strong>{status}</strong>
            <button type="button" className="oneprd-icon" aria-label={zh ? '关闭修改意见' : 'Close edit note'}
              onClick={() => setOpen(null)}><X size={13} /></button>
          </header>
          <p>{item.note}</p>
          <button type="button" className="oneprd-link" onClick={() => { onClear(item.id); setOpen(null); }}>
            <Trash2 size={12} />{zh ? '清除标记' : 'Clear mark'}
          </button>
        </div>}
      </div>;
    })}
  </div>;
}
