import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { Extension, Mark, Node } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { Highlight } from '@tiptap/extension-highlight';
import { Image } from '@tiptap/extension-image';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { TableKit } from '@tiptap/extension-table';
import { TextAlign } from '@tiptap/extension-text-align';
import { StarterKit } from '@tiptap/starter-kit';
import DOMPurify from 'dompurify';
import type { Locale } from '../i18n/types';
import { DocFlowchart, parseFlow } from './DocFlowchart';

export function cleanDoc(html: string) {
  const body = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: ['p', 'div', 'br', 'h1', 'h2', 'h3', 'strong', 'b', 'i', 'em', 'u', 's', 'del', 'ul', 'ol', 'li', 'button', 'table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'colgroup', 'col', 'a', 'img', 'video', 'blockquote', 'pre', 'code', 'hr', 'mark', 'span', 'label', 'input'],
    ALLOWED_ATTR: ['data-page', 'data-anchor', 'data-number', 'type', 'contenteditable', 'title', 'href', 'src', 'alt', 'colspan', 'rowspan', 'colwidth', 'start', 'style', 'data-type', 'data-checked', 'checked', 'controls', 'data-note', 'data-file', 'data-choices', 'data-suggestion', 'data-flow'],
    ADD_TAGS: ['sup'], ADD_ATTR: ['data-footnote'], ALLOW_DATA_ATTR: false, RETURN_DOM: true,
  }) as HTMLElement;
  const sizeTags = new Set(['TABLE', 'COL', 'TD', 'TH']);
  const safeLength = (value: string) => (/^\d+(\.\d+)?(px|%)$/i.test(value) ? value : '');
  for (const node of body.querySelectorAll<HTMLElement>('[style]')) {
    const align = node.style.textAlign;
    const width = sizeTags.has(node.tagName) ? safeLength(node.style.width) : '';
    const minWidth = sizeTags.has(node.tagName) ? safeLength(node.style.minWidth) : '';
    node.removeAttribute('style');
    if (['left', 'center', 'right', 'justify'].includes(align)) node.style.textAlign = align;
    if (width) node.style.width = width;
    if (minWidth) node.style.minWidth = minWidth;
  }
  for (const input of body.querySelectorAll('input:not([type=checkbox])')) input.remove();
  return body.innerHTML;
}

const foldKey = new PluginKey<Set<number>>('docFold');
const folding = Extension.create({
  name: 'folding',
  addProseMirrorPlugins: () => [new Plugin({
    key: foldKey,
    state: {
      init: () => new Set<number>(),
      apply(transaction, previous) {
        const toggle = transaction.getMeta(foldKey);
        if (!transaction.docChanged && !transaction.selectionSet && toggle === undefined) return previous;
        const folded = new Set<number>();
        for (const pos of previous) {
          const mapped = transaction.mapping.mapResult(pos);
          if (!mapped.deleted && transaction.doc.nodeAt(mapped.pos)?.type.name === 'heading') folded.add(mapped.pos);
        }
        if (toggle !== undefined) {
          if (folded.has(toggle)) folded.delete(toggle);
          else folded.add(toggle);
        }
        if (folded.size && transaction.selectionSet) {
          const parents: number[] = [];
          transaction.doc.forEach((node, pos) => {
            if (pos >= transaction.selection.from || node.type.name !== 'heading') return;
            parents.length = node.attrs.level;
            parents[node.attrs.level] = pos;
          });
          parents.forEach(pos => { if (pos + transaction.doc.nodeAt(pos)!.nodeSize <= transaction.selection.from) folded.delete(pos); });
        }
        return folded;
      },
    },
    props: {
      decorations(state) {
        const folded = foldKey.getState(state)!;
        const decorations: Decoration[] = [];
        let hidden = 0;
        state.doc.forEach((node, pos) => {
          const level = node.type.name === 'heading' ? node.attrs.level : 0;
          if (hidden && (!level || level > hidden)) {
            decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: 'doc-folded' }));
            return;
          }
          if (!level) return;
          hidden = folded.has(pos) ? level : 0;
          const collapsed = !!hidden;
          decorations.push(Decoration.widget(pos + 1, view => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = 'doc-fold';
            button.title = collapsed ? '展开章节' : '折叠章节';
            button.setAttribute('aria-label', button.title);
            button.setAttribute('aria-expanded', String(!collapsed));
            button.onmousedown = event => event.preventDefault();
            button.onclick = () => {
              const change = view.state.tr.setMeta(foldKey, pos);
              view.dispatch(change.setSelection(TextSelection.create(change.doc, pos + 1)));
            };
            return button;
          }, { key: pos + '-' + collapsed, side: -1, stopEvent: () => true }));
        });
        return DecorationSet.create(state.doc, decorations);
      },
    },
  })],
});

const controlKinds: Record<string, string> = {
  select: '下拉框', input: '输入框', textarea: '多行输入框', button: '按钮', a: '链接',
  svg: '图标', img: '图片', div: '容器', span: '文本',
};

function controlLabel(label: string) {
  const match = label.match(/^([a-z][a-z0-9]*)\s*·\s*(.+)$/i);
  if (!match) return label;
  const kind = controlKinds[(match[1] ?? '').toLowerCase()];
  if (!kind) return label;
  const name = (match[2] ?? '').trim();
  return !name || name.startsWith('#') ? kind : kind + ' · ' + name;
}

const control = Node.create({
  name: 'control', group: 'inline', inline: true, atom: true,
  addAttributes: () => ({
    'data-page': { default: '' }, 'data-anchor': { default: '' }, 'data-number': { default: '' },
    label: { default: '', parseHTML: element => controlLabel(element.textContent || ''), rendered: false },
  }),
  parseHTML: () => [{ tag: 'button[data-page][data-anchor]' }],
  renderHTML: ({ node, HTMLAttributes }) => ['button', { ...HTMLAttributes, type: 'button', contenteditable: 'false' }, controlLabel(node.attrs.label)],
  renderText: ({ node }) => controlLabel(node.attrs.label),
});

function reviewMark(name: 'note' | 'suggestion') {
  const attr = 'data-' + name;
  return Mark.create({
    name, inclusive: false,
    addAttributes: () => ({ [attr]: { default: '' } }),
    parseHTML: () => [{ tag: 'span[' + attr + ']' }],
    renderHTML: ({ HTMLAttributes }) => ['span', { ...HTMLAttributes, title: HTMLAttributes[attr] }, 0],
  });
}

const choice = Node.create({
  name: 'choice', group: 'inline', inline: true, atom: true,
  addAttributes: () => ({
    'data-choices': { default: '' },
    value: { default: '', parseHTML: element => element.textContent, rendered: false },
  }),
  parseHTML: () => [{ tag: 'span[data-choices]' }],
  renderHTML: ({ HTMLAttributes, node }) => ['span', HTMLAttributes, node.attrs.value],
  renderText: ({ node }) => node.attrs.value,
  addNodeView: () => ({ editor, node, getPos }) => {
    const dom = document.createElement('select');
    dom.setAttribute('aria-label', '文档下拉选项');
    for (const text of node.attrs['data-choices'].split('|')) dom.add(new Option(text, text));
    dom.value = node.attrs.value;
    dom.onchange = () => {
      const pos = getPos();
      if (editor.isEditable && pos !== undefined) editor.view.dispatch(editor.state.tr.setNodeAttribute(pos, 'value', dom.value));
      else dom.value = node.attrs.value;
    };
    return { dom, stopEvent: () => true };
  },
});

export function docExtensions(fileUrl: (name: string) => string, locale: Locale = 'zh-CN') {
  const file = { default: null };
  const flowchart = Node.create({
    name: 'flowchart', group: 'block', atom: true, draggable: true,
    addAttributes: () => ({
      'data-flow': { default: '', parseHTML: element => element.getAttribute('data-flow') ?? '' },
    }),
    parseHTML: () => [{ tag: 'div[data-flow]' }],
    renderHTML: ({ HTMLAttributes }) => ['div', HTMLAttributes],
    addNodeView: () => ({ editor, node, getPos }) => {
      const dom = document.createElement('div');
      dom.className = 'doc-flowchart';
      dom.contentEditable = 'false';
      const root = createRoot(dom);
      let current = node;
      let observer: MutationObserver | undefined;
      const render = () => root.render(createElement(DocFlowchart, {
        flow: parseFlow(String(current.attrs['data-flow'] ?? '')),
        editable: editor.isEditable,
        locale,
        onChange: next => {
          const pos = getPos();
          if (!editor.isEditable || pos === undefined) return;
          editor.view.dispatch(editor.state.tr.setNodeMarkup(pos, undefined, { 'data-flow': JSON.stringify(next) }));
        },
        onRemove: () => {
          const pos = getPos();
          if (!editor.isEditable || pos === undefined) return;
          editor.view.dispatch(editor.state.tr.delete(pos, pos + current.nodeSize));
        },
      }));
      // 节点视图创建时 editor.view 尚未挂好；setEditable 也不重建节点视图，Observe contenteditable 同步编辑态。
      const sync = () => {
        render();
        if (!observer && editor.view?.dom) {
          observer = new MutationObserver(render);
          observer.observe(editor.view.dom, { attributes: true, attributeFilter: ['contenteditable'] });
        }
      };
      queueMicrotask(sync);
      return {
        dom,
        update: next => {
          current = next;
          sync();
          return true;
        },
        stopEvent: () => true,
        ignoreMutation: () => true,
        destroy: () => {
          observer?.disconnect();
          root.unmount();
        },
      };
    },
  });
  return [
    StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: { openOnClick: false, defaultProtocol: 'https' } }),
    TableKit.configure({ table: { resizable: true, cellMinWidth: 50 } }),
    TextAlign.configure({ types: ['paragraph', 'heading'] }),
    Highlight, TaskList, TaskItem.configure({ nested: true }), folding, control, reviewMark('note'), reviewMark('suggestion'), choice, flowchart,
    Node.create({
      name: 'footnote', group: 'inline', inline: true, atom: true,
      addAttributes: () => ({ 'data-footnote': { default: '' } }),
      parseHTML: () => [{ tag: 'sup[data-footnote]' }],
      renderHTML: ({ HTMLAttributes }) => ['sup', { ...HTMLAttributes, title: HTMLAttributes['data-footnote'] }],
      renderText: ({ node }) => '[' + node.attrs['data-footnote'] + ']',
    }),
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
