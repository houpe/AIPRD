import { useEffect, useState, type CSSProperties } from 'react';
import { DocFootnotes, useDocEditor } from './DocEditor';
import { DocToolbar } from './DocToolbar';
import type { ProjectDraft } from './ProjectDraft';
import './LinkedDoc.css';

export function BasicDoc({ projectId, draft, editable, preview = false, status, onSend, onChange }: {
  projectId: string;
  draft: ProjectDraft;
  editable: boolean;
  preview?: boolean;
  status?: string;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
  onChange?: (draft: ProjectDraft) => void;
}) {
  const [reading, setReading] = useState(!editable);
  const [zoom, setZoom] = useState(100);
  const [wide, setWide] = useState(false);
  const writing = editable && !preview && !reading;
  const { editor, footnotes, paper } = useDocEditor({
    projectId,
    initial: draft.html,
    ariaLabel: '文档正文',
    onChange: html => onChange?.({ html }),
  });
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(writing, false);
  }, [editor, writing]);
  const label = preview || !editable ? '只读' : reading ? '阅读' : status || '已自动保存';
  return <section className={preview ? 'linked-doc basic-doc basic-doc--preview' : 'linked-doc basic-doc'} aria-label="基础信息">
    {!preview && <header>
      <strong className="linked-title">基础信息</strong>
      {editable && <select className="oneprd-button" aria-label="文档模式" value={reading ? 'read' : 'edit'}
        onChange={event => setReading(event.target.value === 'read')}>
        <option value="edit">编辑</option><option value="read">阅读</option>
      </select>}
      <select className="oneprd-button" aria-label="文档缩放" value={zoom} onChange={event => setZoom(Number(event.target.value))}>
        {[75, 90, 100, 110, 125, 150, 200].map(value => <option key={value} value={value}>{value}%</option>)}
      </select>
      <small role="status">{label}</small>
    </header>}
    {editor && !editor.isDestroyed && <DocToolbar editor={editor} projectId={projectId} editing={writing}
      title="基础信息" wide={wide} onWide={() => setWide(!wide)} onSend={onSend} />}
    <div className="linked-body">
      <div className={wide ? 'linked-paper is-wide' : 'linked-paper'} style={{ '--doc-zoom': zoom / 100 } as CSSProperties}>
        <div ref={paper} />
        <DocFootnotes footnotes={footnotes} />
      </div>
    </div>
  </section>;
}
