import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AlignCenter, AlignLeft, AlignRight, ArrowUp, Bold, Ellipsis, GripVertical, Italic, ListCollapse, PaintBucket, Pipette, Sparkles, Star, Underline, X } from 'lucide-react';
import type { ManualEditStyles, ManualEditTarget } from '../edit-mode/types';
import { useI18n } from '../i18n';
import css from './ManualEditTextToolbar.module.css';

interface Props {
  target: ManualEditTarget;
  styles: ManualEditStyles;
  scale: number;
  busy: boolean;
  error: string | null;
  onStyle: (patch: Partial<ManualEditStyles>) => void;
  onFill: (value: string) => void;
  onAI?: (request: string) => Promise<boolean>;
  onMore: () => void;
  onClose: (cancelText?: boolean) => void;
}

const colors = [
  'ffffff e5e7eb cbd5e1 94a3b8 64748b 475569 334155 1e293b 000000',
  'fee2e2 ffedd5 fef3c7 dcfce7 ccfbf1 e0f2fe dbeafe ede9fe fce7f3',
  'fca5a5 fdba74 fde047 86efac 5eead4 7dd3fc 93c5fd c4b5fd f9a8d4',
  'ef4444 f97316 eab308 22c55e 14b8a6 0ea5e9 2563eb 8b5cf6 ec4899',
  '991b1b 9a3412 854d0e 166534 115e59 075985 1e3a8a 5b21b6 9d174d',
].join(' ').split(' ').map(hex => '#' + hex);

export function ManualEditTextToolbar({ target, styles, scale, busy, error, onStyle, onFill, onAI, onMore, onClose }: Props) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const bar = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState('');
  const [position, setPosition] = useState<{ left: number; top: number }>();
  const [prompt, setPrompt] = useState('');
  const [sending, setSending] = useState(false);
  const { rect } = target;
  const text = target.kind === 'text' || target.kind === 'link' || target.kind === 'token';
  const foreground = text || target.tagName === 'svg' || target.id.startsWith('icon:');
  const colorKey = foreground ? 'color' : 'backgroundColor';
  const color = styles[colorKey] || (foreground ? '#000000' : '#ffffff');
  const bold = styles.fontWeight === 'bold' || Number(styles.fontWeight) >= 600;
  const italic = styles.fontStyle === 'italic';
  const underline = styles.textDecorationLine === 'underline';
  const fonts = ['system-ui', 'PingFang SC', 'Microsoft YaHei', 'Arial', 'Georgia', 'monospace'];
  const family = styles.fontFamily.split(',')[0]?.replace(/["']/g, '').trim() || 'system-ui';
  const presets = zh ? ['人名', '内容', '时间', '号码', '邮箱', '数字'] : ['Name', 'Content', 'Time', 'Phone', 'Email', 'Number'];
  const values = [zh ? '林晓' : 'Alex Chen', zh ? '在这里填写内容' : 'Sample text', new Date().toLocaleString(locale), '13800000000', 'alex@example.com', '123456'];

  useLayoutEffect(() => {
    const node = bar.current;
    const canvas = node?.parentElement;
    if (!node || !canvas) return;
    function place() {
      if (!node || !canvas) return;
      const width = canvas.clientWidth;
      const height = canvas.clientHeight;
      const half = node.offsetWidth / 2;
      const above = rect.y * scale - node.offsetHeight - 12;
      const anchor = above >= 8 ? above : (rect.y + rect.height) * scale + 12;
      const left = Math.max(half + 8, Math.min(position?.left ?? (rect.x + rect.width / 2) * scale, width - half - 8));
      const top = Math.max(8, Math.min(position?.top ?? anchor, height - node.offsetHeight - 8));
      node.style.left = left + 'px';
      node.style.top = top + 'px';
      const popup = node.querySelector<HTMLElement>('[data-popup]');
      if (!popup) return;
      popup.style.maxWidth = Math.min(300, width - 18) + 'px';
      const below = height - top - node.offsetHeight;
      const up = below < popup.scrollHeight + 16 && top > below;
      popup.style.maxHeight = Math.max(40, (up ? top : below) - 16) + 'px';
      popup.style.top = up ? 'auto' : 'calc(100% + 6px)';
      popup.style.bottom = up ? 'calc(100% + 6px)' : 'auto';
      const trigger = node.querySelector<HTMLElement>('[aria-expanded="true"]');
      const center = (trigger?.offsetLeft ?? half) + (trigger?.offsetWidth ?? 0) / 2;
      popup.style.left = Math.max(8 + half - left, Math.min(center - popup.offsetWidth / 2, width - left + half - popup.offsetWidth - 8)) + 'px';
    }
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(place);
    observer.observe(canvas);
    observer.observe(node);
    const popup = node.querySelector('[data-popup]');
    if (popup) observer.observe(popup);
    return () => observer.disconnect();
  }, [rect, scale, position, menu]);

  useEffect(() => {
    function escape(event: KeyboardEvent) {
      if (event.key !== 'Escape' || event.isComposing) return;
      if (menu) setMenu('');
      else onClose(true);
    }
    function outside(event: PointerEvent) {
      if (!bar.current?.contains(event.target as Node)) onClose();
    }
    document.addEventListener('keydown', escape);
    document.addEventListener('pointerdown', outside);
    return () => {
      document.removeEventListener('keydown', escape);
      document.removeEventListener('pointerdown', outside);
    };
  }, [menu, onClose]);

  function button(label: string, icon: ReactNode, action: string | (() => void), active?: boolean) {
    const popup = typeof action === 'string';
    const expanded = popup && menu === action;
    return <button key={label} type="button" title={label} aria-label={label} aria-expanded={popup ? expanded : undefined}
      aria-pressed={active} className={[css.button, (active || expanded) && css.buttonActive].filter(Boolean).join(' ')}
      onClick={() => {
        setMenu(popup && !expanded ? action : '');
        if (!popup) action();
      }}>{icon}</button>;
  }

  return <div ref={bar} role="toolbar" data-testid="manual-edit-toolbar" aria-label={zh ? '手动编辑' : 'Manual edit'} className={css.toolbar}>
    <span className={css.grip} title={zh ? '拖动工具栏' : 'Drag toolbar'}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={event => {
        const node = bar.current;
        if (!node || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        setPosition({ left: node.offsetLeft + event.movementX, top: node.offsetTop + event.movementY });
      }}><GripVertical size={16} /></span>
    {text && <>
      <select className={css.sizeButton} aria-label={zh ? '字体' : 'Font'} value={family}
        onChange={event => onStyle({ fontFamily: event.target.value })}>
        {[...new Set([family, ...fonts])].map(font => <option key={font}>{font}</option>)}
      </select>
      <input key={styles.fontSize} className={css.size} type="number" aria-label={zh ? '字号' : 'Font size'} min={1} max={999}
        defaultValue={parseFloat(styles.fontSize) || 16} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={event => {
          const size = event.target.valueAsNumber;
          if (size >= 1 && size <= 999 && size !== parseFloat(styles.fontSize)) onStyle({ fontSize: size + 'px' });
          else event.target.value = String(parseFloat(styles.fontSize) || 16);
        }} />
    </>}
    {button(foreground ? (zh ? '颜色' : 'Color') : (zh ? '背景色' : 'Background'), <>{text ? 'A' : <PaintBucket size={15} />}<span className={css.colorUnderline} style={{ background: color }} /></>, 'color')}
    {text && <>
      {button(zh ? '对齐' : 'Alignment', styles.textAlign === 'center' ? <AlignCenter /> : styles.textAlign === 'right' ? <AlignRight /> : <AlignLeft />, 'align')}
      {button(zh ? '加粗' : 'Bold', <Bold />, () => onStyle({ fontWeight: bold ? '400' : '700' }), bold)}
      {button(zh ? '斜体' : 'Italic', <Italic />, () => onStyle({ fontStyle: italic ? 'normal' : 'italic' }), italic)}
      {button(zh ? '下划线' : 'Underline', <Underline />, () => onStyle({ textDecorationLine: underline ? 'none' : 'underline' }), underline)}
    </>}
    {button(zh ? '间距和透明度' : 'Spacing and opacity', <ListCollapse />, 'spacing')}
    {text && <><span className={css.divider} />{button(zh ? '文本填充' : 'Text fill', <><Sparkles />{zh ? '填充' : 'Fill'}</>, 'fill')}</>}
    {button(zh ? '更多参数' : 'More settings', <Ellipsis />, onMore)}
    {button(zh ? '关闭' : 'Close', <X />, onClose)}
    {error && <span role="alert" className={css.error}>{error}</span>}
    {menu && <div data-popup className={css.popover}>
      {menu === 'color' && <Palette color={color} zh={zh} onChange={value => onStyle({ [colorKey]: value })}
        opacity={Number(styles.opacity || 1)} onOpacity={opacity => onStyle({ opacity: String(opacity) })} />}
      {menu === 'align' && <div className={css.group}>
        {button(zh ? '左对齐' : 'Left', <AlignLeft />, () => onStyle({ textAlign: 'left' }))}
        {button(zh ? '居中' : 'Center', <AlignCenter />, () => onStyle({ textAlign: 'center' }))}
        {button(zh ? '右对齐' : 'Right', <AlignRight />, () => onStyle({ textAlign: 'right' }))}
      </div>}
      {menu === 'spacing' && <div className={css.popoverSpacing}>
        {text && <>
          <Slider label={zh ? '行高' : 'Line height'} value={parseFloat(styles.lineHeight) || 20} min={1} max={160} onChange={value => onStyle({ lineHeight: value + 'px' })} />
          <Slider label={zh ? '字距' : 'Letter spacing'} value={parseFloat(styles.letterSpacing) || 0} min={-5} max={30} onChange={value => onStyle({ letterSpacing: value + 'px' })} />
        </>}
        <Slider label={zh ? '元素不透明度' : 'Element opacity'} value={Math.round(Number(styles.opacity || 1) * 100)} min={0} max={100} onChange={value => onStyle({ opacity: String(value / 100) })} />
      </div>}
      {menu === 'fill' && <div className={css.fill}>
        <strong>{zh ? '文本填充' : 'Text fill'}</strong>
        {onAI && <form onSubmit={async event => {
          event.preventDefault();
          if (!prompt.trim() || sending) return;
          setSending(true);
          try { if (await onAI(prompt.trim())) setMenu(''); } finally { setSending(false); }
        }}>
          <input placeholder={zh ? '描述想填充的内容' : 'Describe the text'} value={prompt} onChange={event => setPrompt(event.target.value)} />
          <button type="submit" className={css.button} disabled={busy || sending || !prompt.trim()} aria-label={zh ? '发送给 AI' : 'Send to AI'} title={zh ? '发送给 AI' : 'Send to AI'}><ArrowUp /></button>
        </form>}
        <div className={css.presets}>{presets.map((label, index) => <button type="button" className={css.button} disabled={busy} key={label} title={values[index]}
          onClick={() => { onFill(values[index]!); setMenu(''); }}>{label}</button>)}</div>
      </div>}
    </div>}
  </div>;
}

function Slider({ label, value, min, max, onChange }: { label: string; value: number; min: number; max: number; onChange: (value: number) => void }) {
  return <label className={css.sliderRow}><span>{label}</span><output>{value}</output>
    <input type="range" min={min} max={max} value={value} onChange={event => onChange(event.target.valueAsNumber)} />
  </label>;
}

function Palette({ color, zh, onChange, opacity, onOpacity }: {
  color: string; zh: boolean; onChange: (color: string) => void;
  opacity: number; onOpacity: (opacity: number) => void;
}) {
  const { EyeDropper } = window as Window & { EyeDropper?: new () => { open(): Promise<{ sRGBHex: string }> } };
  const hex = /^#[\da-f]{6}/i.test(color) ? color.slice(0, 7) : '#000000';
  const [recent, setRecent] = useState(() => (localStorage.getItem('manual-recent') || '').split(',').filter(Boolean));
  const [stars, setStars] = useState(() => (localStorage.getItem('manual-stars') || '').split(',').filter(Boolean));
  const starred = stars.includes(hex);
  function pick(value: string) {
    const next = [value, ...recent.filter(item => item !== value)].slice(0, 9);
    setRecent(next);
    localStorage.setItem('manual-recent', next.join(','));
    onChange(value);
  }
  function swatches(list: string[]) {
    return <div className={css.colors}>{list.map(value => <button type="button" key={value} title={value} aria-label={value} aria-pressed={value === hex}
      style={{ background: value }} onClick={() => pick(value)} />)}</div>;
  }
  return <div className={css.palette}>
    {swatches(colors)}
    <div className={css.group}>
      <input type="color" value={hex} aria-label={zh ? '自定义颜色' : 'Custom color'} onChange={event => pick(event.target.value)} />
      {EyeDropper && <button type="button" className={css.button} aria-label={zh ? '吸取颜色' : 'Pick color'} title={zh ? '吸取颜色' : 'Pick color'}
        onClick={async () => {
          const sample = await new EyeDropper().open().catch(() => null);
          if (sample) pick(sample.sRGBHex);
        }}><Pipette /></button>}
      <input key={hex} aria-label="HEX" defaultValue={hex} maxLength={7} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
        onBlur={event => {
          const value = event.target.value.replace(/^#/, '');
          if (/^[\da-f]{6}$/i.test(value)) pick('#' + value.toLowerCase());
          else event.target.value = hex;
        }} />
      <button type="button" className={css.button} aria-label={zh ? '收藏颜色' : 'Favorite'} aria-pressed={starred} onClick={() => {
        const next = starred ? stars.filter(item => item !== hex) : [hex, ...stars].slice(0, 9);
        setStars(next);
        localStorage.setItem('manual-stars', next.join(','));
      }}><Star fill={starred ? 'currentColor' : 'none'} /></button>
    </div>
    <Slider label={zh ? '元素不透明度' : 'Element opacity'} value={Math.round(opacity * 100)} min={0} max={100} onChange={value => onOpacity(value / 100)} />
    {recent.length > 0 && <>{zh ? '最近使用' : 'Recent'}{swatches(recent)}</>}
    {stars.length > 0 && <>{zh ? '收藏' : 'Favorites'}{swatches(stars)}</>}
  </div>;
}
