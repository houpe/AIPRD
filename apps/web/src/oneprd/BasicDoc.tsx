import { useEffect, useState, type CSSProperties } from 'react';
import { Icon } from '../components/Icon';
import { DocFootnotes, useDocEditor } from './DocEditor';
import { DocToolbar } from './DocToolbar';
import type { ProjectDraft } from './ProjectDraft';
import { SaveToast } from './SaveToast';
import type { AutosaveNotice } from './useAutosave';
import './LinkedDoc.css';

export function BasicDoc({ projectId, draft, editable, preview = false, status, notice, onNoticeDismiss,
  projectName, onBack, onReload, onSend, onChange, loadStatus }: {
  projectId: string;
  draft?: ProjectDraft;
  editable: boolean;
  preview?: boolean;
  status?: string;
  notice?: AutosaveNotice;
  onNoticeDismiss?: () => void;
  projectName?: string;
  onBack?: () => void;
  onReload?: () => void;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
  onChange?: (draft: ProjectDraft) => void;
  loadStatus?: string;
}) {
  const [zoom, setZoom] = useState(100);
  const [wide, setWide] = useState(false);
  const writing = editable && !preview && !!draft;
  const { editor, footnotes, paper } = useDocEditor({
    projectId,
    initial: draft?.html ?? '',
    ariaLabel: '文档正文',
    editable: writing,
    onChange: html => onChange?.({ html }),
  });
  useEffect(() => {
    if (editor && !editor.isDestroyed) editor.setEditable(writing, false);
  }, [editor, writing]);
  const label = preview ? '' : !draft ? loadStatus || '读取中…' : !editable ? '只读' : status || '';
  const toolbar = draft && editor && !editor.isDestroyed && <DocToolbar inline={!preview} editor={editor}
    projectId={projectId} editing={writing} title="基础信息" wide={wide} onWide={() => setWide(!wide)}
    zoom={zoom} onZoom={setZoom} onSend={onSend} />;
  return <section className={preview ? 'linked-doc basic-doc basic-doc--preview' : 'linked-doc basic-doc'} aria-label="基础信息">
    {!preview && <SaveToast notice={notice} onDismiss={() => onNoticeDismiss?.()} />}
    {!preview && <header className="doc-head">
      <div className="doc-head__lead">
        {onBack && <button type="button" className="oneprd-icon od-tooltip" aria-label="返回" title="返回"
          data-tooltip="返回" data-tooltip-placement="bottom" onClick={onBack}><Icon name="arrow-left" size={15} /></button>}
        {projectName && <span className="doc-head__crumb" title={projectName + ' · PRD 文档'}>{projectName} · PRD 文档</span>}
        <strong className="linked-title">基础信息</strong>
        {label && <small role="status">{label}</small>}
      </div>
      <div className="doc-head__tools">{toolbar}</div>
      {onReload && <button type="button" className="oneprd-icon od-tooltip" aria-label="重新加载" title="重新加载"
        data-tooltip="重新加载" data-tooltip-placement="bottom" onClick={onReload}><Icon name="reload" size={14} /></button>}
    </header>}
    {preview && toolbar}
    <div className="linked-body">
      <div className={wide ? 'linked-paper is-wide' : 'linked-paper'} style={{ '--doc-zoom': zoom / 100 } as CSSProperties}>
        {!draft && <p className="doc-loading" role="status">{loadStatus || '读取中…'}</p>}
        <div ref={paper} hidden={!draft} />
        {draft && <DocFootnotes footnotes={footnotes} />}
      </div>
    </div>
  </section>;
}
