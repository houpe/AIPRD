import { useEffect, useRef, useState } from 'react';
import type { PrdChapter } from '@open-design/contracts/studio';
import { useProjectCollabContext } from '../collab/collab-context';
import { useI18n } from '../i18n';
import { projectRawUrl, writeProjectTextFile } from '../providers/registry';
import { oneprdEditorText } from './editor-i18n';
import { useAutosave } from './useAutosave';

export const projectFile = 'oneprd-project.json';
const changed = 'oneprd:project-saved';
const basics = ['goals', 'scope', 'flow', 'rules', 'tests', 'risks'] as const;
const optional = ['fields', 'roles', 'states', 'interfaces', 'metrics', 'release'] as const;
type Extra = typeof optional[number];
export type Chapter = typeof basics[number] | Extra;
export const labels = {
  goals: ['背景与目标', 'Background and goals'], scope: ['本期范围', 'Scope'], flow: ['角色与流程', 'Roles and flows'],
  rules: ['功能与规则', 'Features and rules'], tests: ['验收与测试', 'Acceptance and tests'], risks: ['风险与待确认', 'Risks and open questions'],
  fields: ['字段与校验', 'Fields and validation'], roles: ['角色与权限', 'Roles and permissions'], states: ['状态流转', 'State transitions'],
  interfaces: ['接口依赖', 'API dependencies'], metrics: ['埋点与指标', 'Analytics'], release: ['上线与回退', 'Release and rollback'],
};
export const presets: Record<string, { names: string[]; extras: Extra[] }> = {
  general: { names: ['通用产品', 'General'], extras: [] },
  admin: { names: ['企业后台', 'Enterprise'], extras: ['fields', 'roles', 'states', 'interfaces'] },
  mobile: { names: ['移动产品', 'Mobile'], extras: ['metrics'] },
  iteration: { names: ['已有系统迭代', 'Iteration'], extras: ['states', 'interfaces', 'release'] },
};
export type ProjectDraft = { template: string; extras: Extra[]; sections: Partial<Record<Chapter, string>> };
export const blankDraft: ProjectDraft = { template: 'general', extras: [], sections: {} };

export function chapters(draft: ProjectDraft): Chapter[] {
  return [...basics.slice(0, 4), ...optional.filter(key => draft.extras.includes(key)), ...basics.slice(4)];
}

export function pageChapters(key: Chapter, draft: ProjectDraft): PrdChapter[] {
  switch (key) {
    case 'goals': return ['background', 'goal', 'ideal'];
    case 'scope': return ['plan'];
    case 'tests': return ['testCases', 'experiment'];
    case 'risks': return ['risks', 'review'];
    case 'rules': return draft.extras.includes('metrics') ? ['activation'] : ['activation', 'events'];
    case 'metrics': return ['events'];
    default: return [];
  }
}

export async function readProject(url: string, signal?: AbortSignal): Promise<ProjectDraft> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (response.status === 404) return blankDraft;
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (typeof data?.template !== 'string' || !Object.hasOwn(presets, data.template) || !Array.isArray(data.extras)
    || !data.extras.every((key: Extra) => optional.includes(key)) || !data.sections || typeof data.sections !== 'object'
    || Array.isArray(data.sections) || !Object.values(data.sections).every(value => typeof value === 'string')) throw new Error();
  return data;
}

export function useProjectDraft(projectId: string, enabled: boolean, viewerOnly = false, revision = 0) {
  const { workspaceContext } = useProjectCollabContext();
  const { locale } = useI18n();
  const text = oneprdEditorText(locale);
  const url = projectRawUrl(projectId, projectFile, workspaceContext);
  const [draft, setDraft] = useState<ProjectDraft>();
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const baseline = useRef<ProjectDraft>();
  const dirty = !!draft && draft !== baseline.current;
  const { flush, saving } = useAutosave(projectFile, draft, dirty, save);
  useEffect(() => {
    if (!enabled || dirty || saving) return;
    const controller = new AbortController();
    void readProject(url, controller.signal).then(value => {
      if (controller.signal.aborted) return;
      baseline.current = value;
      setDraft(value);
      setError('');
    }).catch(() => { if (!controller.signal.aborted) setError(text.loadFailed); });
    const refresh = (event: Event) => {
      if ((event as CustomEvent).detail === url) setReload(count => count + 1);
    };
    window.addEventListener(changed, refresh);
    return () => {
      controller.abort();
      window.removeEventListener(changed, refresh);
    };
  }, [url, enabled, dirty, saving, revision, reload, text.loadFailed]);

  async function save(value?: ProjectDraft) {
    if (viewerOnly || !value || !baseline.current) return false;
    try {
      const latest = await readProject(url);
      if (JSON.stringify(latest) !== JSON.stringify(baseline.current)) {
        setError(text.conflict);
        return false;
      }
      const result = await writeProjectTextFile(projectId, projectFile, JSON.stringify(value, null, 2), undefined, workspaceContext);
      if (!result) throw new Error();
      baseline.current = value;
      setError('');
      window.dispatchEvent(new CustomEvent(changed, { detail: url }));
      return true;
    } catch {
      setError(text.saveFailed);
      return false;
    }
  }
  return { draft, setDraft, error, flush, dirty, saving, discard: () => setDraft(baseline.current) };
}

export function TemplateFields({ draft, onChange }: { draft: ProjectDraft; onChange: (draft: ProjectDraft) => void }) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const lang = zh ? 0 : 1;
  return <fieldset className="oneprd-template">
    <label>{zh ? 'PRD 模板' : 'PRD template'}
      <select className="oneprd-button" value={draft.template} onChange={event => {
        const template = event.target.value;
        onChange({ ...draft, template, extras: presets[template]!.extras });
      }}>{Object.entries(presets).map(([key, preset]) => <option key={key} value={key}>{preset.names[lang]}</option>)}</select>
    </label>
    <small>{zh ? '切换模板只调整本项目的显示章节，隐藏的正文仍会保留。' : 'Hidden chapters keep their content.'}</small>
    <strong>{zh ? '基础章节 · 6' : 'Core chapters · 6'}</strong>
    <small>{basics.map(key => labels[key][lang]).join(zh ? '、' : ', ')}</small>
    <strong>{zh ? '选用章节' : 'Optional chapters'}</strong>
    <div>{optional.map(key => <label key={key}>
      <input type="checkbox" checked={draft.extras.includes(key)} onChange={event => onChange({ ...draft,
        extras: event.target.checked ? [...draft.extras, key] : draft.extras.filter(item => item !== key),
      })} />{labels[key][lang]}
    </label>)}</div>
  </fieldset>;
}

export function TemplateButton({ state }: { state: ReturnType<typeof useProjectDraft> }) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const dialog = useRef<HTMLDialogElement>(null);
  const [selection, setSelection] = useState<ProjectDraft>();
  const title = zh ? '本项目的 PRD 章节' : 'Project chapters';
  if (!state.draft) return null;
  return <>
    <button type="button" className="oneprd-button od-tooltip" data-tooltip={title} title={title} onClick={() => {
      setSelection(state.draft);
      dialog.current?.showModal();
    }}>{presets[state.draft.template]!.names[zh ? 0 : 1]} ▾</button>
    <dialog ref={dialog} className="oneprd-options" aria-label={title}>
      <strong>{title}</strong>
      {selection && <TemplateFields draft={selection} onChange={setSelection} />}
      <button type="button" className="oneprd-toggle__btn is-active" onClick={() => {
        if (selection && state.draft) state.setDraft({ ...state.draft, template: selection.template, extras: selection.extras });
        dialog.current?.close();
      }}>{zh ? '应用到当前项目' : 'Apply to project'}</button>
      <button type="button" className="oneprd-toggle__btn" onClick={() => dialog.current?.close()}>{zh ? '取消' : 'Cancel'}</button>
    </dialog>
  </>;
}
