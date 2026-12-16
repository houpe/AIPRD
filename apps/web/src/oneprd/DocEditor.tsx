import { Editor } from '@tiptap/core';
import { useEffect, useRef, useState } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { projectRawUrl } from '../providers/registry';
import { cleanDoc, docExtensions } from './docContent';

export function readFootnotes(html: string) {
  const root = document.createElement('div');
  root.innerHTML = cleanDoc(html);
  return [...root.querySelectorAll<HTMLElement>('sup[data-footnote]')].map(item => item.dataset.footnote ?? '');
}

export function articleTitle(html: string, fallback = '未命名文档') {
  const root = document.createElement('div');
  root.innerHTML = cleanDoc(html);
  return (root.querySelector('h1')?.textContent || root.textContent || fallback).trim().slice(0, 60) || fallback;
}

export function useDocEditor({ projectId, initial, ariaLabel = '文档正文', onChange }: {
  projectId: string;
  initial: string;
  ariaLabel?: string;
  onChange: (html: string) => void;
}) {
  const { workspaceContext } = useProjectCollabContext();
  const paper = useRef<HTMLDivElement>(null);
  const [editor, setEditor] = useState<Editor>();
  const [footnotes, setFootnotes] = useState(() => readFootnotes(initial));
  const change = useRef(onChange);
  const seed = useRef(initial);
  const applied = useRef(initial);
  change.current = onChange;
  seed.current = initial;

  useEffect(() => {
    if (!paper.current) return undefined;
    const instance = new Editor({
      element: paper.current,
      content: seed.current,
      extensions: docExtensions(name => projectRawUrl(projectId, name, workspaceContext)),
      editorProps: {
        attributes: { class: 'linked-editor', role: 'textbox', 'aria-label': ariaLabel, 'aria-multiline': 'true' },
        transformPastedHTML: cleanDoc,
      },
      onUpdate: ({ editor: current }) => {
        const html = current.getHTML();
        applied.current = html;
        setFootnotes(readFootnotes(html));
        change.current(html);
      },
    });
    applied.current = seed.current;
    setFootnotes(readFootnotes(seed.current));
    setEditor(instance);
    return () => instance.destroy();
  }, [projectId, workspaceContext, ariaLabel]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || initial === applied.current) return;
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
