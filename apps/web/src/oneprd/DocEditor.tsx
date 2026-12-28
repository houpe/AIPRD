import { Editor } from '@tiptap/core';
import { TextSelection } from '@tiptap/pm/state';
import { useEffect, useRef, useState } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { useI18n } from '../i18n';
import { projectRawUrl } from '../providers/registry';
import { cleanDoc, docExtensions } from './docContent';

export function readFootnotes(html: string) {
  const root = document.createElement('div');
  root.innerHTML = cleanDoc(html);
  return [...root.querySelectorAll<HTMLElement>('sup[data-footnote]')].map(item => item.dataset.footnote ?? '');
}

export function articleTitle(html: string, fallback = '未命名文档') {
  const root = new DOMParser().parseFromString(html, 'text/html');
  return (root.querySelector('h1')?.textContent || root.textContent || fallback).trim().slice(0, 60) || fallback;
}

function editorFootnotes(editor: Editor) {
  const notes: string[] = [];
  editor.state.doc.descendants(node => {
    if (node.type.name === 'footnote') notes.push(String(node.attrs['data-footnote'] ?? ''));
  });
  return notes;
}

function isCellName(name: string) {
  return name === 'tableCell' || name === 'tableHeader';
}

type CaretSnapshot = { cellOrdinal: number; relOffset: number; anchorPos: number };

function captureCaret(editor: Editor): CaretSnapshot {
  const { $anchor } = editor.state.selection;
  const anchorPos = $anchor.pos;
  for (let depth = $anchor.depth; depth >= 1; depth -= 1) {
    if (!isCellName($anchor.node(depth).type.name)) continue;
    const cellStart = $anchor.before(depth);
    let ordinal = 0;
    editor.state.doc.nodesBetween(0, cellStart, node => {
      if (isCellName(node.type.name)) ordinal += 1;
      return true;
    });
    return { cellOrdinal: ordinal, relOffset: anchorPos - (cellStart + 1), anchorPos };
  }
  return { cellOrdinal: -1, relOffset: 0, anchorPos };
}

/** Restore caret after setContent so a same-document external update never dumps the cursor below the table. */
function restoreCaret(editor: Editor, snapshot: CaretSnapshot): void {
  if (editor.isDestroyed) return;
  const { doc } = editor.state;
  if (snapshot.cellOrdinal >= 0) {
    const cells: { pos: number; size: number }[] = [];
    doc.descendants((node, pos) => {
      if (isCellName(node.type.name)) cells.push({ pos, size: node.nodeSize });
      return !isCellName(node.type.name);
    });
    const cell = cells[snapshot.cellOrdinal];
    if (cell) {
      const target = Math.min(Math.max(cell.pos + 1, cell.pos + 1 + snapshot.relOffset), cell.pos + cell.size - 1);
      for (const bias of [1, -1] as const) {
        const sel = TextSelection.near(doc.resolve(target), bias);
        if (sel instanceof TextSelection && sel.$from.pos > cell.pos && sel.$from.pos < cell.pos + cell.size) {
          editor.view.dispatch(editor.state.tr.setSelection(sel).setMeta('addToHistory', false));
          return;
        }
      }
    }
  }
  const clamped = Math.max(1, Math.min(snapshot.anchorPos, doc.content.size));
  const sel = TextSelection.near(doc.resolve(clamped), 1);
  if (sel instanceof TextSelection) {
    editor.view.dispatch(editor.state.tr.setSelection(sel).setMeta('addToHistory', false));
  }
}

export function useDocEditor({ projectId, initial, docKey = '', ariaLabel = '文档正文', editable = true, onChange }: {
  projectId: string;
  initial: string;
  /** Identifies which document this editor is bound to (page path / basic). Switching it skips caret restore. */
  docKey?: string;
  ariaLabel?: string;
  editable?: boolean;
  onChange: (html: string) => void;
}) {
  const { workspaceContext } = useProjectCollabContext();
  const { locale } = useI18n();
  const paper = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor>();
  const [footnotes, setFootnotes] = useState(() => readFootnotes(initial));
  const change = useRef(onChange);
  const editableRef = useRef(editable);
  const seed = useRef(initial);
  const applied = useRef(initial);
  const appliedDocKey = useRef(docKey);
  const workspaceContextRef = useRef(workspaceContext);
  workspaceContextRef.current = workspaceContext;
  change.current = onChange;
  editableRef.current = editable;
  seed.current = initial;

  useEffect(() => {
    if (!paper.current) return undefined;
    const instance = new Editor({
      element: paper.current,
      content: seed.current,
      editable: editableRef.current,
      extensions: docExtensions(name => projectRawUrl(projectId, name, workspaceContextRef.current), locale),
      editorProps: {
        attributes: { class: 'linked-editor', role: 'textbox', 'aria-label': ariaLabel, 'aria-multiline': 'true' },
        transformPastedHTML: cleanDoc,
      },
      onUpdate: ({ editor: current }) => {
        const html = current.getHTML();
        applied.current = html;
        const next = editorFootnotes(current);
        setFootnotes(prev => prev.length === next.length && prev.every((note, index) => note === next[index]) ? prev : next);
        change.current(html);
      },
    });
    applied.current = seed.current;
    appliedDocKey.current = docKey;
    setFootnotes(readFootnotes(seed.current));
    setEditor(instance);
    return () => instance.destroy();
    // workspaceContext / docKey 走 ref，避免上下文对象换引用就把编辑器整个销毁重建导致丢光标。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, ariaLabel, locale]);

  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    const keyChanged = appliedDocKey.current !== docKey;
    if (initial === applied.current && !keyChanged) return;
    if (!keyChanged && editor.view.composing) return;
    appliedDocKey.current = docKey;
    // 自动保存会把 cleanDoc 清洗后的 HTML 回写到 state。只要清洗结果与当前正文一致，就仍是本次输入的回显：
    // 不能 setContent 整篇替换，否则光标会被冲到表格外。只有外部真正改写了内容才重灌编辑器。
    if (!keyChanged && cleanDoc(initial) === cleanDoc(applied.current)) {
      applied.current = initial;
      return;
    }
    const caret = captureCaret(editor);
    editor.commands.setContent(initial, { emitUpdate: false });
    applied.current = initial;
    if (!keyChanged) restoreCaret(editor, caret);
    setFootnotes(readFootnotes(initial));
  }, [editor, initial, docKey]);

  return { editor, footnotes, paper };
}

export function DocFootnotes({ footnotes }: { footnotes: string[] }) {
  if (!footnotes.length) return null;
  return <ol className="doc-footnotes" aria-label="文末脚注">
    {footnotes.map((note, index) => <li key={index + note}>{note}</li>)}
  </ol>;
}
