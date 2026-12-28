import { Editor } from '@tiptap/core';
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

export function useDocEditor({ projectId, initial, ariaLabel = '文档正文', editable = true, onChange }: {
  projectId: string;
  initial: string;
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
  change.current = onChange;
  editableRef.current = editable;
  seed.current = initial;

  useEffect(() => {
    if (!paper.current) return undefined;
    const instance = new Editor({
      element: paper.current,
      content: seed.current,
      editable: editableRef.current,
      extensions: docExtensions(name => projectRawUrl(projectId, name, workspaceContext), locale),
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
    setFootnotes(readFootnotes(seed.current));
    setEditor(instance);
    return () => instance.destroy();
  }, [projectId, workspaceContext, ariaLabel, locale]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || initial === applied.current) return;
    // 自动保存会把 cleanDoc 清洗后的 HTML 回写到 state。只要清洗结果与当前正文一致，就仍是本次输入的回显：
    // 不能 setContent 整篇替换，否则光标会被冲到表格外。只有外部真正改写了内容才重灌编辑器。
    if (cleanDoc(initial) === cleanDoc(applied.current)) {
      applied.current = initial;
      return;
    }
    editor.commands.setContent(initial, { emitUpdate: false });
    applied.current = initial;
    setFootnotes(readFootnotes(initial));
  }, [editor, initial]);

  return { editor, footnotes, paper };
}

export function DocFootnotes({ footnotes }: { footnotes: string[] }) {
  if (!footnotes.length) return null;
  return <ol className="doc-footnotes" aria-label="文末脚注">
    {footnotes.map((note, index) => <li key={index + note}>{note}</li>)}
  </ol>;
}
