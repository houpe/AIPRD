import { useState, type ReactNode } from 'react';
import { ArrowUp, ChevronDown, ChevronUp, MessageSquarePlus, X } from 'lucide-react';
import type { ProjectPrd, StudioRule } from '@open-design/contracts/studio';
import { useI18n } from '../i18n';
import { renderMarkdown } from '../runtime/markdown';
import type { OneprdBridgeMessage, OneprdRect } from './bridge';
import { oneprdEditorText } from './editor-i18n';
import { buildElementEditPrompt } from './flow-model';

export const categories = ['interaction', 'business', 'exception', 'question'] as const;
export function categoryNames(zh: boolean) {
  return zh ? ['交互说明', '业务规则', '异常处理', '待确认'] : ['Interaction', 'Business', 'Exception', 'Question'];
}

type NotePosition = {
  rect: OneprdRect | undefined;
  stage: { width: number; height: number } | null;
};

function notePosition({ rect, stage }: NotePosition, height = 300) {
  const width = Math.min(328, (stage?.width ?? 344) - 16);
  const right = rect ? rect.x + rect.width + 42 : 8;
  const fitsRight = right + width <= (stage?.width ?? 344) - 8;
  const fitsLeft = rect && rect.x >= width + 50;
  const left = fitsRight ? right : fitsLeft ? rect.x - width - 42 : 8;
  const bottom = (stage?.height ?? 320) - height;
  let top = rect?.y ?? 8;
  if (rect && !fitsRight && !fitsLeft) {
    top = rect.y + rect.height + 16;
    if (top > bottom && rect.y > height) top = rect.y - height;
  }
  return { left: Math.max(8, Math.min(left, (stage?.width ?? 344) - width - 8)), top: Math.max(8, Math.min(top, bottom)), width };
}

export type EditTarget = Extract<OneprdBridgeMessage, { type: 'edit' }>;

export function AiNote({ target, path, prd, rect, stage, onSubmit, onStage, onClose, onDismiss, copyOnly }: NotePosition & {
  target: EditTarget | null;
  prd?: ProjectPrd | null;
  copyOnly?: boolean;
  path: string;
  onStage: (item: { note: string; prompt: string; path: string; anchor?: string; rect?: OneprdRect }) => void;
  onSubmit: (prompt: string, draft: boolean, note?: string) => Promise<boolean>;
  onClose: () => void;
  onDismiss?: () => void;
}) {
  const { locale, t } = useI18n();
  const zh = locale.startsWith('zh');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const label = zh ? 'AI 编辑' : 'AI edit';
  const valid = !busy && !!note.trim();
  async function submit(draft: boolean, stageOnly = false) {
    if (!valid) return;
    const prompt = buildElementEditPrompt({
      note: note.trim(), path, target: target ?? undefined, prd, zh,
    });
    if (stageOnly) return onStage({
      path, note: note.trim(), prompt, anchor: target?.anchor, rect: target?.rect,
    });
    setBusy(true);
    setFailed(false);
    const accepted = await onSubmit(prompt, draft, note.trim()).catch(() => false);
    setBusy(false);
    if (accepted) onClose();
    else setFailed(true);
  }
  const sendLabel = copyOnly ? (zh ? '复制修改意见' : 'Copy instructions') : zh ? '发送给 AI' : 'Send to AI';
  const closeLabel = oneprdEditorText(locale).close;
  const height = 114 + (failed ? 34 : 0) + (copyOnly ? 50 : 0) + (target ? 0 : 28);
  return <aside role="dialog" aria-label={label} className="oneprd-note oneprd-ai" style={notePosition({ rect, stage }, height)}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
      if (event.key === 'Escape' && !busy) {
        event.stopPropagation();
        (onDismiss ?? onClose)();
      }
    }}>
    {!target && <strong>{zh ? '问 Agent' : 'Ask Agent'} · {path}</strong>}
    {copyOnly && <small>{zh ? '独立预览可复制意见，在工作台画布中可直接发送。' : 'Copy instructions or open Canvas in the workspace to send.'}</small>}
    <textarea autoFocus className="oneprd-input" aria-label={zh ? '修改意见' : 'Edit instructions'} rows={2}
      placeholder={zh ? '希望怎么改？' : 'Describe your edit…'}
      onKeyDown={event => {
        if (event.key !== 'Enter' || (copyOnly && event.shiftKey) || event.nativeEvent.isComposing || event.keyCode === 229) return;
        event.preventDefault();
        event.stopPropagation();
        void submit(false, event.shiftKey);
      }}
      value={note} disabled={busy} onChange={event => setNote(event.target.value)} />
    {failed && <span role="alert">{t('chat.annotationFailed')}</span>}
    <footer>
      <button type="button" className="oneprd-icon" disabled={busy} aria-label={closeLabel} title={closeLabel + ' (Esc)'} onClick={onDismiss ?? onClose}><X size={15} /></button>
      {!copyOnly && <button type="button" className="oneprd-link" disabled={!valid} onClick={() => void submit(false, true)}>{zh ? '暂存' : 'Queue'} ⇧↵</button>}
      {!copyOnly && <button type="button" className="oneprd-icon" disabled={!valid} title={t('chat.annotationAddToInput')} aria-label={t('chat.annotationAddToInput')} onClick={() => void submit(true)}><MessageSquarePlus size={15} /></button>}
      <button type="button" className="oneprd-button oneprd-button--primary" aria-label={sendLabel} title={sendLabel + ' (Enter)'} disabled={!valid} onClick={() => void submit(false)}>{copyOnly ? sendLabel : <ArrowUp size={15} />}</button>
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
