export function inlineLabel(element: Element, value?: string): string | null {
  const parts = Array.from(element.childNodes);
  const labels = parts.filter(node => node.nodeType === 3 && node.textContent?.trim());
  const icons = Array.from(element.children).filter(child => child.localName !== 'br');
  if (icons.length) {
    if (labels.length !== 1 || icons.length !== element.children.length || !icons.every(icon => icon.matches('svg, img, [role="img"], [data-icon], .icon, .iconfont'))) return null;
    const label = labels[0]!;
    if (value !== undefined) label.textContent = label.textContent!.replace(/\S[\s\S]*\S|\S/, () => value);
    return label.textContent!.trim();
  }
  if (value !== undefined) {
    const lines = value.split('\n');
    element.replaceChildren(lines[0]!);
    for (const line of lines.slice(1)) element.append(element.ownerDocument.createElement('br'), line);
    return value;
  }
  return parts.map(node => node.nodeName === 'BR' ? '\n' : node.nodeType === 3 ? node.textContent : '').join('').trim();
}
