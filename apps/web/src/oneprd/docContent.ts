import { Mark, Node } from '@tiptap/core';
import { Highlight } from '@tiptap/extension-highlight';
import { Image } from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { TextAlign } from '@tiptap/extension-text-align';
import { StarterKit } from '@tiptap/starter-kit';
import DOMPurify from 'dompurify';

export function cleanDoc(html: string) {
  const body = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'div', 'br', 'h1', 'h2', 'h3', 'strong', 'b', 'i', 'em', 'u', 's', 'del', 'ul', 'ol', 'li', 'button', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'colgroup', 'col', 'a', 'img', 'video', 'blockquote', 'pre', 'code', 'hr', 'mark', 'span', 'label', 'input'],
    ALLOWED_ATTR: ['data-page', 'data-anchor', 'type', 'contenteditable', 'title', 'href', 'src', 'alt', 'colspan', 'rowspan', 'colwidth', 'start', 'style', 'data-type', 'data-checked', 'checked', 'controls', 'data-note', 'data-file'],
    ALLOW_DATA_ATTR: false, RETURN_DOM: true,
  }) as HTMLElement;
  for (const node of body.querySelectorAll<HTMLElement>('[style]')) {
    const align = node.style.textAlign;
    node.removeAttribute('style');
    if (['left', 'center', 'right', 'justify'].includes(align)) node.style.textAlign = align;
  }
  for (const input of body.querySelectorAll('input:not([type=checkbox])')) input.remove();
  return body.innerHTML;
}

const control = Node.create({
  name: 'control', group: 'inline', inline: true, atom: true,
  addAttributes: () => ({
    'data-page': { default: '' }, 'data-anchor': { default: '' },
    label: { default: '', parseHTML: element => element.textContent, rendered: false },
  }),
  parseHTML: () => [{ tag: 'button[data-page][data-anchor]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['button', { ...HTMLAttributes, type: 'button', contenteditable: 'false' }, node.attrs.label],
  renderText: ({ node }) => node.attrs.label,
});

const note = Mark.create({
  name: 'note', inclusive: false,
  addAttributes: () => ({ 'data-note': { default: '' } }),
  parseHTML: () => [{ tag: 'span[data-note]' }],
  renderHTML: ({ HTMLAttributes }) => ['span', { ...HTMLAttributes, title: HTMLAttributes['data-note'] }, 0],
});

export function docExtensions(fileUrl: (name: string) => string) {
  const file = { default: null };
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, defaultProtocol: 'https' } }),
    TableKit.configure({ table: { resizable: true, cellMinWidth: 50 } }),
    TextAlign.configure({ types: ['paragraph', 'heading'] }),
    Highlight, TaskList, TaskItem.configure({ nested: true }), control, note,
    Image.extend({
      addAttributes: () => ({ src: { default: null }, alt: { default: '' }, 'data-file': file }),
      parseHTML: () => [{ tag: 'img[src]' }, { tag: 'img[data-file]' }],
      renderHTML: ({ HTMLAttributes }) => ['img', HTMLAttributes],
      addNodeView: () => ({ node }) => {
        const dom = document.createElement('img');
        dom.src = node.attrs['data-file'] ? fileUrl(node.attrs['data-file']) : node.attrs.src;
        dom.alt = node.attrs.alt;
        return { dom };
      },
    }),
    Node.create({
      name: 'video', group: 'block', atom: true, draggable: true,
      addAttributes: () => ({ 'data-file': file }),
      parseHTML: () => [{ tag: 'video[data-file]' }],
      renderHTML: ({ HTMLAttributes }) => ['video', { ...HTMLAttributes, controls: true }],
      addNodeView: () => ({ node }) => {
        const dom = document.createElement('video');
        dom.src = fileUrl(node.attrs['data-file']);
        dom.controls = true;
        return { dom };
      },
    }),
  ];
}
