import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Circle, Eye, EyeOff, File, Frame, Group, Image, Lock, LockOpen, MessageSquare, PenTool, Square, Type } from 'lucide-react';
import { layerName, type Layer } from './design-layers';
import type { Change, Design } from './design-store';

export function DesignLayers({ zh, path, pages, layers, selection, changes, onPage, onSelect, onChange, onColor }: {
  zh: boolean; path: string; pages: string[]; layers: Layer[]; selection: Layer[]; changes: Design['changes'];
  onPage?: (name: string) => void;
  onSelect: (layer?: Layer, multi?: boolean) => void;
  onChange: (layer: Layer, patch: Change) => void;
  onColor: (color: string) => void;
}) {
  const [assets, setAssets] = useState(false);
  const [query, setQuery] = useState('');
  const [collapsed, fold] = useState<string[]>([]);
  const [multi, setMulti] = useState(false);
  const tree = useRef<HTMLDivElement>(null);
  const active = selection[0];
  const nodes = useMemo(() => layers.slice(1).map(layer => {
    const parents: string[] = [];
    for (let el = layer.el.parentElement; el; el = el.parentElement) {
      if (el.dataset.designLayer) parents.push(el.dataset.designLayer);
    }
    return { layer, parents, branch: !!layer.el.querySelector('[data-design-layer]') };
  }), [layers]);
  const colors = useMemo(() => {
    if (!assets) return [];
    const set = new Set<string>();
    for (const { el } of layers) {
      const css = el.ownerDocument.defaultView!.getComputedStyle(el);
      for (const color of [css.color, css.backgroundColor]) if (color !== 'rgba(0, 0, 0, 0)') set.add(color);
    }
    return [...set];
  }, [assets, layers, changes]);
  useLayoutEffect(() => {
    const node = nodes.find(item => item.layer === active);
    if (node) fold(ids => ids.filter(id => !node.parents.includes(id)));
  }, [active, nodes]);
  useLayoutEffect(() => {
    const row = tree.current?.querySelector<HTMLElement>('[aria-current=true]');
    if (row && tree.current) tree.current.scrollTop = row.offsetTop - tree.current.clientHeight / 2;
  }, [active, collapsed, assets]);

  return <nav className="op-tree" aria-label={zh ? '图层与资源' : 'Layers and assets'}>
    <div className="op-tabs">
      <button aria-pressed={!assets} onClick={() => setAssets(false)}>{zh ? '图层' : 'Layers'}</button>
      <button aria-pressed={assets} onClick={() => setAssets(true)}>{zh ? '资源' : 'Assets'}</button>
    </div>
    {assets ? <div className="op-assets">
      <strong>{zh ? '页面用色' : 'Page colors'}</strong>
      <div className="op-swatches">{colors.map(color => <button key={color} title={color} aria-label={color}
        style={{ background: color }} onClick={() => onColor(color)} />)}</div>
      <strong>{zh ? '图片与图标' : 'Images and icons'}</strong>
      {layers.filter(({ el }) => el.matches('img') || el.querySelector(':scope > svg')).map(layer =>
        <button className="op-layer-name" key={layer.id} onClick={() => onSelect(layer)}><Image size={14} />{layer.label}</button>)}
    </div> : <>
      <details open className="op-pages"><summary>{zh ? '页面' : 'Pages'}</summary>
        {pages.map(name => <button key={name} className="op-layer-name" aria-current={path === name}
          disabled={name !== path && !onPage} onClick={() => name === path ? onSelect() : onPage?.(name)}>
          <File size={14} /><span>{name}</span></button>)}
      </details>
      <div className="op-design-row op-search">
        <input type="search" className="oneprd-input" aria-label={zh ? '搜索图层' : 'Search layers'}
          placeholder={(zh ? '搜索图层' : 'Search layers') + ' · ' + nodes.length} value={query} onChange={e => setQuery(e.target.value)} />
        <button className="oneprd-link" aria-pressed={multi} onClick={() => setMulti(!multi)}>{zh ? '多选' : 'Multi'}</button>
      </div>
      <div className="op-tree-list" ref={tree}>
        {nodes.map(({ layer, parents, branch }) => {
          const { id, el } = layer;
          const patch = changes[id];
          const name = layerName(layer, patch, zh);
          if (query ? !(name + ' ' + layer.label).toLowerCase().includes(query.toLowerCase()) : parents.some(p => collapsed.includes(p))) return null;
          const Icon = patch?.group ? Group : patch?.note ? MessageSquare : patch?.shape === 'pen' ? PenTool : patch?.shape === 'ellipse' ? Circle
            : layer.text ? Type : el.matches('img') ? Image : branch || patch?.shape === 'frame' ? Frame : Square;
          const locked = patch?.locked;
          const hidden = patch?.hidden;
          return <div key={id} className="op-layer" data-active={selection.includes(layer)} aria-current={active === layer}
            style={{ paddingInlineStart: query ? 4 : 4 + Math.min(parents.length, 5) * 9 }}>
            {branch && !query ? <button aria-label={zh ? '展开或折叠' : 'Toggle children'} aria-expanded={!collapsed.includes(id)}
              onClick={() => fold(collapsed.includes(id) ? collapsed.filter(key => key !== id) : [...collapsed, id])}>
              {collapsed.includes(id) ? <ChevronRight /> : <ChevronDown />}</button> : <i />}
            <button className="op-layer-name" title={name} onClick={e => onSelect(layer, multi || e.shiftKey || e.metaKey || e.ctrlKey)}>
              <Icon /><span>{name}</span></button>
            <button aria-label={zh ? '锁定' : 'Lock'} aria-pressed={!!locked} onClick={() => onChange(layer, { locked: !locked || undefined })}>
              {locked ? <Lock /> : <LockOpen />}</button>
            <button aria-label={zh ? '隐藏' : 'Hide'} aria-pressed={!!hidden} onClick={() => onChange(layer, { hidden: !hidden || undefined })}>
              {hidden ? <EyeOff /> : <Eye />}</button>
          </div>;
        })}
      </div>
    </>}
  </nav>;
}
