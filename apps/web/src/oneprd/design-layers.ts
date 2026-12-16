import type { Change, Design } from './design-store';

export type Layer = {
  id: string;
  el: HTMLElement;
  text?: ChildNode;
  original: string;
  label: string;
  style: string;
  inline: boolean;
};

export function layerName(layer: Layer, patch: Change | undefined, zh: boolean) {
  if (patch?.text) return patch.text;
  if (patch?.shape && zh) return { rect: '矩形', ellipse: '椭圆', frame: '框架', text: '文字', pen: '自由绘制' }[patch.shape];
  return layer.text ? layer.label : layer.el.id || layer.el.classList[0] || layer.label;
}

export function designLayers(doc: Document, design: Design, readOnly: boolean) {
  const layers: Layer[] = [{ id: 'body', el: doc.body, original: '', label: 'body', style: doc.body.style.cssText, inline: false }];
  const style = doc.createElement('style');
  style.textContent = '*{animation:none!important;transition:none!important;user-select:none!important}';
  if (!readOnly) style.textContent +=
    '[data-design-layer]{cursor:move!important} @media(hover:hover){[data-design-layer]:hover{outline:1px dashed #4285f4}}' +
    '[data-design-selected]{touch-action:none!important;outline:2px solid #4285f4!important;outline-offset:2px}';
  doc.head.append(style);
  const nodes = doc.body.querySelectorAll<HTMLElement>('*');
  nodes.forEach((el, index) => {
    el.removeAttribute('data-design-layer');
    el.removeAttribute('data-design-selected');
    if (!(el instanceof doc.defaultView!.HTMLElement) || !el.offsetWidth || !el.offsetHeight) return;
    const text = Array.from(el.childNodes).find(node => node.nodeType === 3 && node.nodeValue?.trim());
    const css = doc.defaultView!.getComputedStyle(el);
    if (css.visibility === 'hidden' || css.opacity === '0') return;
    if (!text && !el.matches('button,a,input,textarea,select,img,article,section,header,footer,nav,[data-aiprd]')
      && css.backgroundColor === 'rgba(0, 0, 0, 0)' && css.backgroundImage === 'none' && !parseFloat(css.borderWidth)) return;
    const original = text?.nodeValue ?? '';
    const label = original.trim() || el.getAttribute('aria-label') || el.innerText?.trim().slice(0, 36) || el.id || el.classList[0] || el.localName;
    const id = String(index);
    el.dataset.designLayer = id;
    layers.push({ id, el, text, original, label, style: el.style.cssText, inline: css.display === 'inline' });
  });
  syncShapes(doc, layers, design.changes);
  for (const layer of layers) applyChange(layer, design.changes[layer.id] ?? {});
  return layers;
}

// Added shapes live outside the original layer numbering, including after undo and reload.
export function syncShapes(doc: Document, layers: Layer[], changes: Design['changes']) {
  for (let i = layers.length - 1; i >= 0; i--) {
    const layer = layers[i]!;
    if (layer.id.startsWith('new-') && !changes[layer.id]) {
      layer.el.remove();
      layers.splice(i, 1);
    }
  }
  for (const [id, change] of Object.entries(changes)) {
    if (!change.shape || layers.some(layer => layer.id === id)) continue;
    const el = createShape(doc, id, change);
    el.dataset.designLayer = id;
    doc.body.append(el);
    layers.push({ id, el, label: change.shape, style: '', inline: false, original: '',
      text: change.shape === 'text' ? el.firstChild! : undefined });
  }
}

export function createShape(doc: Document, id: string, change: Change) {
  const el = doc.createElement('div');
  el.dataset.oneprdShape = id;
  if (change.shape === 'text') el.append(doc.createTextNode(change.text ?? ''));
  if (change.shape === 'pen') {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 100 100');
    svg.setAttribute('preserveAspectRatio', 'none');
    svg.style.cssText = 'display:block;width:100%;height:100%;overflow:visible';
    const line = doc.createElementNS(svg.namespaceURI, 'polyline');
    line.setAttribute('points', change.points?.map(point => point.join(',')).join(' ') ?? '');
    line.setAttribute('stroke', 'currentColor');
    line.setAttribute('stroke-width', '2');
    line.setAttribute('vector-effect', 'non-scaling-stroke');
    line.setAttribute('fill', 'none');
    svg.append(line);
    el.append(svg);
  }
  return el;
}

export function applyChange(layer: Layer, change: Change) {
  const { el, text, original } = layer;
  el.style.cssText = layer.style;
  if (text) text.nodeValue = change.text ?? original;
  styleLayer(el, change, layer.inline);
}

export function styleLayer(el: HTMLElement, change: Change, inline: boolean) {
  if (inline && (change.x || change.y || change.width || change.height)) {
    el.style.setProperty('display', 'inline-block', 'important');
  }
  if (change.shape) {
    el.style.cssText = 'position:absolute!important;top:0!important;left:0!important;z-index:1000;white-space:pre-wrap;overflow-wrap:anywhere';
    if (change.anchor === 'right') el.style.setProperty('left', '100%', 'important');
    if (change.anchor === 'center') el.style.setProperty('left', '50%', 'important');
  }
  if (change.x || change.y) {
    el.style.setProperty('translate', (change.x || 0) + 'px ' + (change.y || 0) + 'px', 'important');
  }
  for (const axis of ['width', 'height'] as const) {
    const size = change[axis];
    if (!size) continue;
    el.style.setProperty('box-sizing', 'border-box', 'important');
    for (const key of [axis, 'min-' + axis, 'max-' + axis]) el.style.setProperty(key, size + 'px', 'important');
  }
  const set = (key: string, value: string) => el.style.setProperty(key, value, 'important');
  if (change.hidden) set('visibility', 'hidden');
  if (change.rotate != null) set('rotate', change.rotate + 'deg');
  if (change.opacity != null) set('opacity', String(change.opacity / 100));
  if (change.strokeWidth != null) set('border', change.strokeWidth + 'px solid ' + (change.stroke ?? '#64748b'));
  if (change.shadow) set('box-shadow', change.shadow);
  if (change.blur != null) set('filter', change.blur ? 'blur(' + change.blur + 'px)' : 'none');
  if (change.align) set('text-align', change.align);
  if (change.spacing != null) set('letter-spacing', change.spacing + 'px');
  if (change.lineHeight) set('line-height', change.lineHeight + 'px');
  if (change.layout) {
    set('display', 'flex');
    set('flex-direction', change.layout);
  }
  if (change.gap != null) set('gap', change.gap + 'px');
  if (change.padding != null) set('padding', change.padding + 'px');
  if (change.radius != null) el.style.setProperty('border-radius', change.radius + 'px', 'important');
  if (change.weight) el.style.setProperty('font-weight', String(change.weight), 'important');
  if (change.color) el.style.setProperty('color', change.color, 'important');
  if (change.background) {
    const gradient = change.background.startsWith('linear-gradient(');
    el.style.setProperty('background-image', gradient ? change.background : 'none', 'important');
    el.style.setProperty('background-color', gradient ? 'transparent' : change.background, 'important');
  }
  if (change.size) el.style.setProperty('font-size', change.size + 'px', 'important');
}

export function toHex(rgb: string) {
  const channels = rgb.match(/[\d.]+/g);
  if (!rgb.startsWith('rgb') || !channels) return '#000000';
  return '#' + channels.slice(0, 3).map(n => Math.round(Number(n)).toString(16).padStart(2, '0')).join('');
}

export function linearFill(image: string) {
  const match = image.match(/^linear-gradient\((?:(-?[\d.]+)deg, )?(rgba?\([^)]+\)), (rgba?\([^)]+\))\)$/);
  if (!match) return;
  return { angle: Number(match[1] ?? 180), stops: [match[2]!, match[3]!] };
}

export function designPrompt(path: string, layers: Layer[], changes: Design['changes']) {
  const diff = layers.filter(layer => changes[layer.id]).map(({ id, el, label }) => ({
    element: el.localName, sourceAnchor: el.closest('[data-aiprd]')?.getAttribute('data-aiprd'),
    id: el.id || undefined, original: label, ...changes[id],
  }));
  return '请将设计稿改动应用到 ' + path + '，保留交互与响应式布局。x、y 为相对原位置的偏移，width、height 为含边框的宽高，radius 为圆角，size 为字号，单位均为 px。weight 为字重。\n' + JSON.stringify(diff, null, 2);
}
