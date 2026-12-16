import { useRef, useState } from 'react';
import { reviseRule, type PrdBase, type ProjectPrd, type StudioRule } from '@open-design/contracts/studio';
import { useProjectCollabContext } from '../collab/collab-context';
import { workspaceProjectHeaders } from '../collab/workspace-identity';
import { useI18n } from '../i18n';
import { dispatchOneprd } from './composer';
import { oneprdEditorText } from './editor-i18n';
import { useAutosave } from './useAutosave';

export function RuleEditor({ projectId, path, rule, tests, onSaved, onClose }: {
  projectId: string;
  path: string;
  rule: StudioRule;
  tests: boolean;
  onSaved: (prd: ProjectPrd) => void;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const text = oneprdEditorText(locale);
  const { workspaceContext } = useProjectCollabContext();
  const [draft, setDraft] = useState(rule);
  const baseline = useRef(rule);
  const [error, setError] = useState('');
  const dirty = draft !== baseline.current;
  const { flush, saving } = useAutosave(path, draft, dirty, save);

  async function save(value: StudioRule) {
    const url = '/api/projects/' + encodeURIComponent(projectId) + '/files/' + path.split('/').map(encodeURIComponent).join('/') + '/versions';
    const headers = workspaceContext ? workspaceProjectHeaders(workspaceContext) : {};
    try {
      const list = await fetch(url, { headers, cache: 'no-store' });
      if (!list.ok) throw new Error();
      const { prdBase }: { prdBase: PrdBase } = await list.json();
      if (!prdBase?.versionId) throw new Error();
      const detail = await fetch(url + '/' + encodeURIComponent(prdBase.versionId), { headers, cache: 'no-store' });
      if (!detail.ok) throw new Error();
      const { oneprd }: { oneprd?: ProjectPrd } = await detail.json();
      const current = oneprd?.rules.find(item => item.id === value.id);
      const old = baseline.current;
      if (!oneprd || !current || current.detail !== old.detail || current.acceptance !== old.acceptance
        || !!current.acceptancePending !== !!old.acceptancePending || current.anchor !== old.anchor) {
        setError(text.conflict);
        return false;
      }
      const next = { ...current, detail: value.detail, acceptance: value.acceptance, acceptancePending: value.acceptancePending };
      const updated = { ...oneprd, rules: oneprd.rules.map(item => item.id === value.id ? next : item) };
      const response = await fetch(url, {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ oneprd: updated, prdBase, source: 'manual' }),
      });
      if (response.status === 409) {
        setError(text.conflict);
        return false;
      }
      if (!response.ok) throw new Error();
      const result = await response.json();
      baseline.current = value;
      setError('');
      onSaved(result.oneprd ?? updated);
      dispatchOneprd('refresh', { projectId, path });
      return true;
    } catch {
      setError(text.saveFailed);
      return false;
    }
  }

  return <div className="oneprd-rule-edit">
    <textarea className="oneprd-input" autoFocus aria-label={tests ? text.acceptance : zh ? '标注内容' : 'Rule details'}
      value={tests ? draft.acceptance : draft.detail} onChange={event => {
        const value = event.target.value;
        setDraft(tests ? { ...draft, acceptance: value } : reviseRule(draft, { ...draft, detail: value }));
      }} />
    <header>
      {error ? <span role="alert">{error}</span> : <small role="status">{saving ? text.saving : dirty ? text.dirty : text.saved}</small>}
      {error && <button className="oneprd-link" type="button" onClick={onClose}>{text.discard}</button>}
      <button className="oneprd-button" type="button" onClick={async () => { if (await flush()) onClose(); }}>{zh ? '完成' : 'Done'}</button>
      {tests && draft.acceptancePending && <button type="button" className="oneprd-button oneprd-button--primary"
        disabled={!draft.acceptance.trim()} onClick={() => setDraft({ ...draft, acceptancePending: undefined })}>
        {zh ? '确认验收' : 'Confirm acceptance'}
      </button>}
    </header>
  </div>;
}
