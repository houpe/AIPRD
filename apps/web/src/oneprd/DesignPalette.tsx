import { useMemo, useRef, useState } from 'react';
import { linearFill, toHex, type Layer } from './design-layers';
import type { Change } from './design-store';

const presets = [
  '#ffffff', '#f1f5f9', '#cbd5e1', '#94a3b8', '#64748b', '#334155', '#0f172a', '#000000',
  '#fee2e2', '#ffedd5', '#fef3c7', '#dcfce7', '#ccfbf1', '#dbeafe', '#ede9fe', '#fce7f3',
  '#ef4444', '#f97316', '#facc15', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899',
  '#b91c1c', '#c2410c', '#b45309', '#15803d', '#0f766e', '#1d4ed8', '#6d28d9', '#be185d',
];
const gradients = [
  ['#2563eb', '#22d3ee'], ['#4f46e5', '#c084fc'], ['#db2777', '#fb923c'],
  ['#f97316', '#fde047'], ['#059669', '#5eead4'], ['#0f172a', '#64748b'],
];

function pageColors(layers: Layer[]) {
  const colors = new Set<string>();
  for (const { el } of layers) {
    const css = el.ownerDocument.defaultView!.getComputedStyle(el);
    for (const value of [css.backgroundColor, css.color]) {
      if (value.startsWith('rgb(')) colors.add(toHex(value));
      if (colors.size === 8) return [...colors];
    }
  }
  return [...colors];
}

function gradient(stops: string[], angle = 135) {
  return 'linear-gradient(' + angle + 'deg, ' + stops.join(', ') + ')';
}

type Props = {
  zh: boolean;
  layers: Layer[];
  css: CSSStyleDeclaration;
  patch?: Change;
  onPage?: () => void;
  onChange: (patch: Change, merge?: boolean) => void;
};

export function DesignPalette({ zh, layers, css, patch, onPage, onChange }: Props) {
  const [field, setField] = useState<'background' | 'color' | 'stroke'>('background');
  const [stop, setStop] = useState(0);
  const colors = useMemo(() => pageColors(layers), [layers]);
  const background = field === 'background';
  const fill = background ? linearFill(css.backgroundImage) : undefined;
  const rgb = fill?.stops[stop] ?? (background ? css.backgroundColor : field === 'stroke' ? css.borderTopColor : css.color);
  const hex = toHex(rgb);
  const opacity = Math.round(Number(rgb.match(/[0-9.]+/g)?.[3] ?? 1) * 100);
  const image = background && css.backgroundImage !== 'none';
  const empty = !image && !opacity;
  const title = onPage ? (zh ? '背景' : 'Fill') : (zh ? '页面背景' : 'Page fill');

  function paint(color: string, alpha = opacity || 100, merge = false) {
    const value = color + Math.round(alpha * 255 / 100).toString(16).padStart(2, '0');
    if (field === 'stroke') return onChange({ stroke: value, strokeWidth: parseFloat(css.borderTopWidth) || 1 }, merge);
    if (!fill) return onChange({ [field]: value }, merge);
    const stops = [...fill.stops];
    stops[stop] = value;
    onChange({ background: gradient(stops, fill.angle) }, merge);
  }

  function swatches(label: string, values: string[]) {
    return <div className="op-swatches" role="group" aria-label={label}>
      {values.map(value => <button type="button" key={value} title={value.toUpperCase()} aria-label={value.toUpperCase()}
        aria-pressed={!!opacity && value === hex} style={{ backgroundColor: value }} onClick={() => paint(value)} />)}
    </div>;
  }

  return <section className="op-palette" aria-label={zh ? '调色板' : 'Color palette'}>
    <div className="op-design-row">
      <div className="op-palette-tabs">
        <button type="button" aria-pressed={background} onClick={() => setField('background')}>{title}</button>
        {onPage && <>
          <button type="button" aria-pressed={field === 'color'} onClick={() => setField('color')}>{zh ? '字色' : 'Text color'}</button>
          <button type="button" aria-pressed={field === 'stroke'} onClick={() => setField('stroke')}>{zh ? '描边' : 'Stroke'}</button>
        </>}
      </div>
      {onPage && <button className="oneprd-link" type="button" onClick={onPage}>{zh ? '页面背景' : 'Page fill'}</button>}
      <button type="button" className="oneprd-link" disabled={!patch?.[field]} onClick={() =>
        onChange(field === 'stroke' ? { stroke: undefined, strokeWidth: undefined } : { [field]: undefined })}>
        {zh ? '还原' : 'Reset'}
      </button>
    </div>
    {background && <div className="op-fill-modes">
      <button type="button" aria-pressed={!image && !empty} onClick={() => {
        if (image || empty) onChange({ background: opacity ? rgb : '#ffffff' });
      }}>{zh ? '纯色' : 'Solid'}</button>
      <button type="button" aria-pressed={!!fill} onClick={() => {
        if (fill) return;
        setStop(0);
        onChange({ background: gradient([opacity ? hex : '#2563eb', hex === '#22d3ee' ? '#2563eb' : '#22d3ee']) });
      }}>{zh ? '渐变' : 'Gradient'}</button>
      <button type="button" aria-pressed={empty} onClick={() => onChange({ background: 'transparent' })}>{zh ? '无填充' : 'None'}</button>
    </div>}
    {fill && <>
      <div className="op-swatches op-gradients">
        {gradients.map(pair => <button key={pair[0]} type="button" style={{ background: gradient(pair) }}
          aria-label={pair.join(' → ')} title={pair.join(' → ')} onClick={() => onChange({ background: gradient(pair, fill.angle) })} />)}
      </div>
      <div className="op-design-row">
        {fill.stops.map((value, i) => <button type="button" key={i} className="oneprd-button" aria-pressed={i === stop} onClick={() => setStop(i)}>
          <i style={{ background: value }} />{i ? (zh ? '终点' : 'End') : (zh ? '起点' : 'Start')}
        </button>)}
      </div>
      <Slider label={zh ? '角度' : 'Angle'} value={fill.angle} max={360}
        onChange={(angle, merge) => onChange({ background: gradient(fill.stops, angle) }, merge)} />
    </>}
    <div className="op-design-row op-color-value">
      <span className="op-color-preview"><span style={{ background: rgb }} />
        <input type="color" aria-label={zh ? '自定义颜色' : 'Custom color'} value={hex} onChange={e => paint(e.target.value)} />
      </span>
      <HexField key={field + stop} hex={hex} onChange={paint} />
    </div>
    {swatches(zh ? '预设色' : 'Presets', presets)}
    {colors.length > 0 && <>
      <span>{zh ? '页面用色' : 'Page colors'}</span>
      {swatches(zh ? '页面用色' : 'Page colors', colors)}
    </>}
    <Slider label={zh ? '不透明度' : 'Opacity'} value={opacity} max={100} onChange={(alpha, merge) => paint(hex, alpha, merge)} />
  </section>;
}

function HexField({ hex, onChange }: { hex: string; onChange: (value: string) => void }) {
  const [draft, setDraft] = useState<string>();
  return <input className="oneprd-input" aria-label="HEX" value={draft ?? hex.toUpperCase()} spellCheck={false}
    onChange={event => setDraft(event.target.value)} onKeyDown={event => {
      if (event.key === 'Enter') event.currentTarget.blur();
      if (event.key === 'Escape') setDraft(undefined);
    }} onBlur={() => {
      const digits = draft?.trim().replace(/^#/, '');
      if (digits && /^(?:[a-f\d]{3}|[a-f\d]{6})$/i.test(digits)) {
        onChange('#' + (digits.length === 3 ? digits.replace(/./g, '$&$&') : digits));
      }
      setDraft(undefined);
    }} />;
}

function Slider({ label, value, max, onChange }: {
  label: string; value: number; max: number; onChange: (value: number, merge: boolean) => void;
}) {
  const dragging = useRef(false);
  return <label className="op-design-row op-color-slider">{label}
    <input type="range" min={0} max={max} value={value} onPointerDown={() => { dragging.current = false; }}
      onChange={event => {
        onChange(event.currentTarget.valueAsNumber, dragging.current);
        dragging.current = true;
      }} onLostPointerCapture={() => { dragging.current = false; }} onKeyDown={() => { dragging.current = false; }} />
    <output>{value}{max === 360 ? '°' : '%'}</output>
  </label>;
}
