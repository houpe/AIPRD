import { useState } from 'react';
import { AlignCenterHorizontal, AlignCenterVertical, AlignEndHorizontal, AlignEndVertical, AlignStartHorizontal, AlignStartVertical, Columns3, Rows3 } from 'lucide-react';
import { DesignPalette } from './DesignPalette';
import { toHex, type Layer } from './design-layers';
import type { Change, Design } from './design-store';

const alignments = [
  [AlignStartVertical, '左对齐', 'Left'], [AlignCenterVertical, '水平居中', 'Center horizontally'], [AlignEndVertical, '右对齐', 'Right'],
  [AlignStartHorizontal, '顶对齐', 'Top'], [AlignCenterHorizontal, '垂直居中', 'Center vertically'], [AlignEndHorizontal, '底对齐', 'Bottom'],
  [Columns3, '水平分布', 'Distribute horizontally'], [Rows3, '垂直分布', 'Distribute vertically'],
] as const;

export function DesignInspector({ zh, target, layers, selection, changes, tab, pages, path, locked, update, commit, onPage, onCopy, onDelete }: {
  zh: boolean; target: Layer; layers: Layer[]; selection: Layer[]; changes: Design['changes']; tab: string;
  pages: string[]; path: string; locked: boolean; update: (patch: Change, merge?: boolean) => void;
  commit: (patches: Record<string, Change | null>) => void; onPage: () => void; onCopy: () => void; onDelete: () => void;
}) {
  const { el, id } = target;
  const patch = changes[id];
  const css = el.ownerDocument.defaultView!.getComputedStyle(el);
  const multi = selection.length > 1;
  const rect = el.getBoundingClientRect();
  const page = id === 'body';
  const grouped = patch?.group && selection.every(layer => changes[layer.id]?.group === patch.group);
  const text = (cn: string, en: string) => zh ? cn : en;

  function align(index: number) {
    const horizontal = index < 3 || index === 6;
    const axis = horizontal ? 'x' : 'y';
    const size = horizontal ? 'width' : 'height';
    const items = selection.map(layer => ({ layer, box: layer.el.getBoundingClientRect() }));
    items.sort((a, b) => a.box[axis] - b.box[axis]);
    const start = multi ? items[0]!.box[axis] : (el.parentElement ?? el).getBoundingClientRect()[axis];
    const end = multi ? Math.max(...items.map(({ box }) => box[axis] + box[size])) : start + (el.parentElement ?? el).getBoundingClientRect()[size];
    const gap = (end - start - items.reduce((sum, item) => sum + item.box[size], 0)) / Math.max(1, items.length - 1);
    let cursor = start;
    const patches: Record<string, Change> = {};
    for (const { layer, box } of items) {
      const desired = index >= 6 ? cursor : start + (end - start - box[size]) * (index % 3) / 2;
      const zoom = (layer.el as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom || 1;
      patches[layer.id] = { [axis]: Math.round((changes[layer.id]?.[axis] ?? 0) + (desired - box[axis]) / zoom) };
      cursor += box[size] + gap;
    }
    commit(patches);
  }

  if (tab === 'inspect') {
    const props = ['display', 'width', 'height', 'padding', 'gap', 'color', 'background-color', 'background-image', 'font-size', 'font-weight', 'border', 'border-radius', 'box-shadow', 'opacity', 'rotate', 'filter'];
    return <><strong>{el.localName} · {Math.round(rect.width)} × {Math.round(rect.height)}</strong>
      <span>X {Math.round(rect.left)}　Y {Math.round(rect.top)}</span>
      <pre className="op-css">{props.map(key => key + ': ' + css.getPropertyValue(key) + ';').join('\n')}</pre></>;
  }
  if (locked) return <button className="oneprd-button" onClick={() => commit(Object.fromEntries(selection.map(layer => [layer.id, { locked: undefined }])))}>
    {text('解锁图层', 'Unlock layers')}</button>;
  if (tab === 'note') return <label className="op-note">{text('本机设计备注', 'Local design note')}
    <textarea className="oneprd-input" rows={5} value={patch?.note ?? ''} onChange={event => update({ note: event.target.value || undefined })} /></label>;
  if (tab === 'prototype') {
    if (page) return <span>{text('选择一个图层设置点击跳转', 'Select a layer to link')}</span>;
    const prefix = './' + '../'.repeat(path.split('/').length - 1);
    return <label>{text('点击时跳转到', 'On click, navigate to')}
      <select className="oneprd-input" value={patch?.link ?? ''} onChange={event => update({ link: event.target.value || undefined })}>
        <option value="">{text('原有交互', 'Original behavior')}</option>
        {pages.map(name => <option key={name} value={prefix + name.split('/').map(encodeURIComponent).join('/')}>{name}</option>)}
      </select></label>;
  }
  function number(label: string, key: keyof Change, fallback: number, min?: number, max?: number) {
    const value = Number(patch?.[key] ?? fallback);
    return <NumberField label={label} value={Number.isFinite(value) ? Math.round(value * 100) / 100 : 0} min={min} max={max}
      onChange={next => update({ [key]: next })} />;
  }
  return <>
    {!page && <>
      <div className="op-align">
        {alignments.map(([Icon, cn, en], i) => <button key={cn} title={text(cn, en)} disabled={i >= 6 && selection.length < 3}
          onClick={() => align(i)}><Icon /></button>)}
      </div>
      <details className="op-section op-dimensions">
        <summary>{text('位置与尺寸', 'Position and size')} · {el.offsetWidth} × {el.offsetHeight}</summary>
        <div className="op-design-grid">
          {number(text('宽度', 'Width'), 'width', el.offsetWidth, 1)}
          {number(text('高度', 'Height'), 'height', el.offsetHeight, 1)}
          {number(text('X 偏移', 'X offset'), 'x', 0)}
          {number(text('Y 偏移', 'Y offset'), 'y', 0)}
          {number(text('旋转 °', 'Rotation °'), 'rotate', parseFloat(css.rotate))}
          {number(text('圆角', 'Radius'), 'radius', parseFloat(css.borderTopLeftRadius), 0)}
        </div>
      </details>
      {target.text && !multi && <label>{text('文字', 'Text')}<textarea rows={1} className="oneprd-input" value={patch?.text ?? target.original}
        onChange={event => update({ text: event.target.value })} /></label>}
    </>}
    <DesignPalette zh={zh} layers={layers} css={css} patch={patch} onPage={page ? undefined : onPage} onChange={update} />
    {!page && <>
      <details className="op-section" open><summary>{text('描边与效果', 'Stroke and effects')}</summary>
        <div className="op-design-grid">
          <label>{text('描边色', 'Stroke')}<input type="color" value={patch?.stroke ?? toHex(css.borderTopColor)}
            onChange={e => update({ stroke: e.target.value, strokeWidth: parseFloat(css.borderTopWidth) || 1 })} /></label>
          <NumberField label={text('描边宽度', 'Stroke width')} min={0} value={parseFloat(css.borderTopWidth)}
            onChange={strokeWidth => update({ strokeWidth, stroke: toHex(css.borderTopColor) })} />
          {number(text('图层不透明度 %', 'Opacity %'), 'opacity', Number(css.opacity) * 100, 0, 100)}
          {number(text('模糊', 'Blur'), 'blur', parseFloat(css.filter.replace('blur(', '')), 0)}
        </div>
        <label>{text('阴影', 'Shadow')}<select className="oneprd-input" value={patch?.shadow ?? ''} onChange={e => update({ shadow: e.target.value || undefined })}>
          <option value="">{text('原始', 'Original')}</option><option value="none">{text('无', 'None')}</option>
          <option value="0 2px 6px #0002">{text('轻微', 'Small')}</option><option value="0 8px 20px #0003">{text('悬浮', 'Medium')}</option>
          <option value="0 16px 40px #0004">{text('深阴影', 'Large')}</option>
        </select></label>
      </details>
      <details className="op-section"><summary>{text('排版', 'Typography')}</summary>
        <div className="op-design-grid">
          {number(text('字号', 'Size'), 'size', parseFloat(css.fontSize), 1, 512)}
          <label>{text('字重', 'Weight')}<select className="oneprd-input" value={css.fontWeight} onChange={e => update({ weight: Number(e.target.value) })}>
            {[...new Set([100,200,300,400,500,600,700,800,900,Number(css.fontWeight)])].sort((a,b) => a-b).map(weight => <option key={weight}>{weight}</option>)}
          </select></label>
          {number(text('行高', 'Line height'), 'lineHeight', parseFloat(css.lineHeight) || parseFloat(css.fontSize) * 1.2, 1)}
          {number(text('字距', 'Tracking'), 'spacing', parseFloat(css.letterSpacing))}
        </div>
        <div className="op-fill-modes">{['left','center','right'].map((align, i) => <button key={align} aria-pressed={css.textAlign === align}
          onClick={() => update({ align })}>{zh ? ['左对齐','居中','右对齐'][i] : align}</button>)}</div>
      </details>
      <details className="op-section"><summary>{text('布局与约束', 'Layout and constraints')}</summary>
        {patch?.shape && <label>{text('水平锚点', 'Horizontal anchor')}<select className="oneprd-input" value={patch.anchor ?? 'left'} onChange={event => {
          const anchor = event.target.value as Change['anchor'];
          const ratio = { left: 0, center: 0.5, right: 1 };
          const width = el.offsetParent?.clientWidth ?? el.ownerDocument.documentElement.clientWidth;
          update({ anchor, x: (patch.x ?? 0) + width * (ratio[patch.anchor ?? 'left'] - ratio[anchor!]) });
        }}><option value="left">{text('左', 'Left')}</option><option value="center">{text('居中', 'Center')}</option><option value="right">{text('右', 'Right')}</option></select></label>}
        <div className="op-fill-modes">{['','row','column'].map((layout, i) => <button key={layout} aria-pressed={(patch?.layout ?? '') === layout}
          onClick={() => update({ layout: layout || undefined })}>{(zh ? ['原始','横向','纵向'] : ['Original','Row','Column'])[i]}</button>)}</div>
        <div className="op-design-grid">{number(text('间距', 'Gap'), 'gap', parseFloat(css.gap), 0)}{number(text('内边距', 'Padding'), 'padding', parseFloat(css.paddingTop), 0)}</div>
      </details>
      <div className="op-design-row">
        {multi && <button className="oneprd-button" onClick={() => update({ group: grouped ? undefined : crypto.randomUUID() })}>{grouped ? text('取消组合', 'Ungroup') : text('组合', 'Group')}</button>}
        <button className="oneprd-button" onClick={onCopy}>{text('复制', 'Duplicate')}</button>
        <button className="oneprd-button" onClick={onDelete}>{patch?.shape ? text('删除', 'Delete') : text('隐藏', 'Hide')}</button>
      </div>
      {!patch?.shape && !multi && <button className="oneprd-button" disabled={!patch} onClick={() => commit({ [id]: null })}>{text('还原此图层', 'Reset layer')}</button>}
    </>}
  </>;
}

function NumberField({ label, value, min, max, onChange }: {
  label: string; value: number; min?: number; max?: number; onChange: (next: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return <label>{label}<input type="number" className="oneprd-input" min={min} max={max} step="any"
    value={draft ?? value} onBlur={() => setDraft(undefined)} onChange={event => {
      const input = event.currentTarget;
      setDraft(input.value);
      if (input.value && input.validity.valid) onChange(input.valueAsNumber);
    }} /></label>;
}
