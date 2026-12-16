import { useEffect, useRef, useState } from 'react';
import { useProjectCollabContext } from '../collab/collab-context';
import { useI18n } from '../i18n';
import { projectRawUrl, writeProjectTextFile } from '../providers/registry';
import { cleanDoc } from './docContent';
import { oneprdEditorText } from './editor-i18n';
import { useAutosave } from './useAutosave';

export const projectFile = 'oneprd-project.json';
const changed = 'oneprd:project-saved';
export const basicSections = ['背景与目标', '本期范围', '角色与流程', '功能与规则', '验收与测试', '风险与待确认'];
const basicGuides = [
  '填写业务背景、当前痛点与本期目标。例如：门店补货依赖人工统计，缺货与积压并存；本期目标是通过补货建议降低缺货率。',
  '写清本期包含与不包含的内容，避免范围蔓延。例如：包含补货建议与审批，不包含自动下单和供应商结算。',
  '列出涉及的角色、职责和核心操作流程。例如：店长发起补货 → 区域经理审批 → 仓配履约。',
  '说明核心功能、业务规则与异常处理。例如：低于安全库存时生成建议；单次补货不超过上限。',
  '写清可验证的验收标准和关键测试场景。例如：库存不足时生成建议；重复提交不重复建单。',
  '记录已知风险、外部依赖和待确认问题。例如：历史销量数据缺失，补货准确率待确认。',
];
export type ProjectDraft = { html: string };
export const blankDraft: ProjectDraft = {
  html: '<h1>基础信息</h1>' + basicSections.map((section, index) =>
    '<h2>' + section + '</h2><blockquote><p><strong>填写提示：</strong>' + basicGuides[index] + '</p></blockquote><p><br></p>',
  ).join(''),
};

function isBlankBasicDoc(html: string) {
  const root = document.createElement('div');
  root.innerHTML = cleanDoc(html);
  const blocks = [...root.children];
  if (blocks[0]?.tagName !== 'H1' || blocks[0].textContent?.trim() !== '基础信息') return false;
  let section = 0;
  for (const block of blocks.slice(1)) {
    if (block.tagName === 'H2') {
      if (basicSections[section] !== block.textContent?.trim()) return false;
      section += 1;
      continue;
    }
    if (block.tagName !== 'P' || block.textContent?.trim() || block.querySelector('img,video,button')) return false;
  }
  return section === basicSections.length;
}

export async function readProject(url: string, signal?: AbortSignal): Promise<ProjectDraft> {
  const response = await fetch(url, { cache: 'no-store', signal });
  if (response.status === 404) return blankDraft;
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (typeof data?.html !== 'string') throw new Error();
  const html = cleanDoc(data.html);
  return isBlankBasicDoc(html) ? blankDraft : { html };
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
  const { flush, saving, notice, clearNotice } = useAutosave(projectFile, draft, dirty, save);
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
      const content = JSON.stringify({ html: cleanDoc(value.html) }, null, 2);
      const result = await writeProjectTextFile(projectId, projectFile, content, undefined, workspaceContext);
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
  return { draft, setDraft, error, flush, dirty, saving, notice, clearNotice, discard: () => setDraft(baseline.current) };
}
