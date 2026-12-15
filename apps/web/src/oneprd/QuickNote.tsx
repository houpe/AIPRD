import { useState, type ReactNode } from 'react';
import { ChevronDown, ChevronUp, X } from 'lucide-react';
import type { StudioRule } from '@open-design/contracts/studio';
import { useI18n } from '../i18n';
import { renderMarkdown } from '../runtime/markdown';
import type { OneprdBridgeMessage, OneprdRect } from './bridge';
import { oneprdEditorText } from './editor-i18n';

export const categories = ['interaction', 'business', 'exception', 'question'] as const;
export function categoryNames(zh: boolean) {
  return zh ? ['交互说明', '业务规则', '异常处理', '待确认'] : ['Interaction', 'Business', 'Exception', 'Question'];
}

type NotePosition = {
  rect: OneprdRect | undefined;
  stage: { width: number; height: number } | null;
};

function notePosition({ rect, stage }: NotePosition) {
  const width = Math.min(328, (stage?.width ?? 344) - 16);
  const right = rect ? rect.x + rect.width + 42 : 8;
  const fitsRight = right + width <= (stage?.width ?? 344) - 8;
  const fitsLeft = rect && rect.x >= width + 50;
  const left = fitsRight ? right : fitsLeft ? rect.x - width - 42 : 8;
  const bottom = (stage?.height ?? 320) - 300;
  let top = rect?.y ?? 8;
  if (rect && !fitsRight && !fitsLeft) {
    top = rect.y + rect.height + 16;
    if (top > bottom && rect.y > 300) top = rect.y - 300;
  }
  return { left: Math.max(8, Math.min(left, (stage?.width ?? 344) - width - 8)), top: Math.max(8, Math.min(top, bottom)), width };
}

export type EditTarget = Extract<OneprdBridgeMessage, { type: 'edit' }>;

export function AiNote({ target, path, rect, stage, onSubmit, onClose }: NotePosition & {
  target: EditTarget;
  path: string;
  onSubmit: (prompt: string, draft: boolean) => Promise<boolean>;
  onClose: () => void;
}) {
  const { locale, t } = useI18n();
  const zh = locale.startsWith('zh');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = zh ? 'AI 编辑' : 'AI edit';
  const valid = !busy && !!note.trim();
  async function submit(draft: boolean) {
    if (!valid) return;
    setBusy(true);
    setFailed(false);
    const prompt = [
      note.trim(), '',
      (zh ? '文件' : 'File') + ': ' + path,
      'CSS: ' + target.anchor.slice(1),
      target.truncated ? (zh ? '元素 HTML（已截断）' : 'Element HTML (truncated)') : 'HTML',
      '```html', target.html, '```',
    ].join('\n');
    const accepted = await onSubmit(prompt, draft).catch(() => false);
    setBusy(false);
    if (accepted) onClose();
    else setFailed(true);
  }
  return <aside role="dialog" aria-label={label} className="oneprd-note" style={notePosition({ rect, stage })}
    onKeyDown={event => {
      if (event.key === 'Escape' && !busy) onClose();
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') void submit(false);
    }}>
    <header>
      <strong>{label} · {target.html.match(/^<[^\s>]+/)?.[0]}&gt;{target.truncated && (zh ? '（HTML 已截断）' : ' (HTML truncated)')}</strong>
      <button type="button" className="oneprd-icon" disabled={busy} aria-label={oneprdEditorText(locale).close} onClick={onClose}><X size={14} /></button>
    </header>
    <textarea autoFocus className="oneprd-input" aria-label={zh ? '修改意见' : 'Edit instructions'} rows={4}
      placeholder={zh ? '希望怎么改？例如，把这个按钮改成红色' : 'Describe your edit…'}
      value={note} disabled={busy} onChange={event => setNote(event.target.value)} />
    {failed && <span role="alert">{t('chat.annotationFailed')}</span>}
    <footer>
      <button type="button" className="oneprd-link" disabled={!valid} onClick={() => void submit(true)}>{t('chat.annotationAddToInput')}</button>
      <button type="button" className="oneprd-button oneprd-button--primary" disabled={!valid} onClick={() => void submit(false)}>{zh ? '发送给 AI' : 'Send to AI'}</button>
    </footer>
  </aside>;
}

export function QuickNote({ rule, rect, stage, busy, onClose, onChange, onSync, error }: NotePosition & {
  rule: StudioRule;
  busy: boolean;
  onClose: () => void;
  onChange: (rule: StudioRule) => void;
  onSync: () => void;
  error: ReactNode;
}) {
  const { locale } = useI18n();
  const text = oneprdEditorText(locale);
  const zh = locale.startsWith('zh');
  const [preview, setPreview] = useState(false);
  const [more, setMore] = useState(false);
  const valid = !busy && !!rule.detail.trim();
  return <aside role="dialog" aria-label={text.barRules} className="oneprd-note" style={notePosition({ rect, stage })}
    onKeyDown={(event) => {
      if (event.key === 'Escape' && !busy) onClose();
      if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && valid) onClose();
    }}>
    <header>
      <strong>{zh ? '需求标注' : 'Note'} #{rule.number}</strong>
      {rule.detail.trim() && <button type="button" className="oneprd-link" onClick={() => setPreview(!preview)}>{preview ? (zh ? '编辑' : 'Edit') : text.barPreview}</button>}
      <button type="button" className="oneprd-icon" disabled={busy} aria-label={text.close} onClick={onClose}><X size={14} /></button>
    </header>
    {preview ? <div className="oneprd-markdown">{renderMarkdown(rule.detail)}</div> :
      <textarea autoFocus className="oneprd-input" aria-label={zh ? '标注内容' : 'Note'} placeholder={zh ? '写下这里的需求，例如：点击后弹出确认框' : 'Describe what should happen here…'}
        rows={5} maxLength={20000} value={rule.detail} onChange={(event) => onChange({ ...rule, detail: event.target.value })} />}
    {error && <span role="alert">{error}</span>}
    <footer>
      <button type="button" className="oneprd-link" aria-expanded={more} onClick={() => setMore(!more)}>
        {zh ? '更多选项' : 'More options'}{more ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>
    </footer>
    {more && <div className="oneprd-note-options">
      <label>{zh ? '标注分类' : 'Category'}
        <select className="oneprd-input" value={rule.category ?? 'business'} disabled={busy}
          onChange={event => onChange({ ...rule, category: categories[event.target.selectedIndex]! })}>
          {categories.map((category, index) => <option key={category} value={category}>{categoryNames(zh)[index]}</option>)}
        </select>
      </label>
      <button type="button" className="oneprd-link" disabled={!valid} onClick={onSync}>{zh ? '交给 AI 完善' : 'Refine with AI'}</button>
    </div>}
  </aside>;
}
