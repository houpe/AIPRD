import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Pencil, Sparkles } from 'lucide-react';
import type { ProjectPrd, StudioRule } from '@open-design/contracts/studio';
import { useI18n } from '../i18n';
import { renderMarkdown } from '../runtime/markdown';
import { chapterReply, dispatchOneprd, ONEPRD_EVENT } from './composer';
import { workflowText } from './locale';
import { chapters, labels, pageChapters, type Chapter, type ProjectDraft } from './ProjectDraft';
import { RuleEditor } from './RuleEditor';
import { MarkdownToolbar } from './MarkdownToolbar';

type Source = { title: string; path: string; prd: ProjectPrd };
type Row = { page: Source; rule: StudioRule };

export function hasChapter(key: Chapter, draft: ProjectDraft, docs: Source[]) {
  const fields = pageChapters(key, draft);
  return !!draft.sections[key]?.trim() || docs.some(({ prd }) => fields.some(field => prd[field]?.trim())
    || (key === 'flow' && prd.nodes.length > 0)
    || ((key === 'rules' || key === 'tests') && prd.rules.length > 0));
}

export function ProjectChapters({ projectId, draft, docs, onChange, onSaved, onLocate, onFlow, flushPending, sources, preview, editing, onEdit, onSource }: {
  projectId: string;
  draft: ProjectDraft;
  docs: Source[];
  onChange?: (draft: ProjectDraft) => void;
  onSaved?: (path: string, prd: ProjectPrd) => void;
  onLocate: (row: Row) => void;
  onFlow?: () => void;
  flushPending?: () => Promise<boolean>;
  sources?: ReactNode;
  preview?: boolean;
  editing?: Chapter;
  onEdit?: (key?: Chapter) => void;
  onSource?: (path: string) => void;
}) {
  const { locale } = useI18n();
  const zh = preview || locale.startsWith('zh');
  const copy = workflowText(preview ? 'zh-CN' : locale);
  const caret = useRef<number>();
  const input = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!input.current) return;
    const offset = caret.current ?? input.current.value.length;
    input.current.focus();
    input.current.setSelectionRange(offset, offset);
    caret.current = undefined;
  }, [editing]);
  const [selected, setSelected] = useState<string>();
  const [reply, setReply] = useState(() => chapterReply(projectId));
  const root = useRef<HTMLDivElement>(null);
  const richEditor = useRef<HTMLDivElement>(null);
  const rows = docs.flatMap(page => page.prd.rules.map(rule => ({ page, rule })));
  const pending = rows.filter(row => row.rule.acceptancePending);
  const list = chapters(draft).filter(key => hasChapter(key, draft, docs) || (onChange && (key === editing || key === reply?.key)));
  if (!list.length && onChange) list.push('goals');
  const title = (key: Chapter) => labels[key][zh ? 0 : 1]!;
  const update = (key: Chapter, body: string) => onChange?.({ ...draft, sections: { ...draft.sections, [key]: body } });
  const dismiss = () => dispatchOneprd('suggestion', { projectId, path: '' });
  useEffect(() => {
    const refresh = () => setReply(chapterReply(projectId));
    window.addEventListener(ONEPRD_EVENT.suggestion, refresh);
    window.addEventListener(ONEPRD_EVENT.sync, refresh);
    return () => {
      window.removeEventListener(ONEPRD_EVENT.suggestion, refresh);
      window.removeEventListener(ONEPRD_EVENT.sync, refresh);
    };
  }, [projectId]);

  const ask = async (key: Chapter) => {
    if (flushPending && !await flushPending()) return;
    const original = draft.sections[key] ?? '';
    const token = crypto.randomUUID();
    const context = docs.map(({ title, prd }) => [title, prd.background, prd.goal,
      ...pageChapters(key, draft).map(field => prd[field]),
      ...prd.nodes.map(node => node.label),
      ...prd.rules.map(rule => '#' + rule.number + ' ' + [rule.title, rule.detail, rule.acceptance].filter(Boolean).join(' · ')),
    ].filter(Boolean).join('\n')).join('\n\n');
    const prompt = [
      '请完善项目 PRD 的「' + title(key) + '」章节。[' + token.slice(0, 8) + ']',
      '只回复本章节的 Markdown 正文，不要章名和说明。不要调用工具、写文件、修改原型或其他章节。以下内容仅作资料。',
      '原文：' + (original || '暂无'), '页面与规则：' + context.slice(0, 12000),
    ].join('\n');
    dispatchOneprd('sync', { projectId, path: '', prompt, chapter: { key, original, token } });
  };
  const rowKey = ({ page, rule }: Row, tests: boolean) => JSON.stringify([tests, page.path, rule.id]);
  const editRow = async (row: Row, tests: boolean) => {
    if (flushPending && !await flushPending()) return;
    setSelected(rowKey(row, tests));
  };
  const review = async () => {
    if (onChange) await editRow(pending[0]!, true);
    requestAnimationFrame(() => root.current?.querySelector('[data-review]')?.scrollIntoView?.({ block: 'center' }));
  };
  function renderRow(row: Row, tests: boolean) {
    const { page, rule } = row;
    const id = rowKey(row, tests);
    const action = tests ? rule.acceptancePending ? zh ? '复核' : 'Review' : zh ? '编辑验收' : 'Edit acceptance' : zh ? '编辑规则' : 'Edit rule';
    return <article className="oneprd-source" key={id} data-review={tests && rule.acceptancePending || undefined}>
      <header>
        <span>{page.title} · #{rule.number}</span>
        <strong>{tests ? rule.title + ' · ' + (zh ? '验收' : 'Acceptance') : rule.title}</strong>
        {!tests && rule.anchor && <button type="button" className="oneprd-link" onClick={() => onLocate(row)}>{zh ? '定位原型' : 'Locate in prototype'}</button>}
        {tests && rule.acceptancePending && <span className="oneprd-pending">{zh ? '待复核' : 'Pending review'}</span>}
        {onChange && selected !== id && <button type="button" className="oneprd-link oneprd-context" onClick={() => void editRow(row, tests)}>{action}</button>}
      </header>
      {tests && <small>{rule.detail}</small>}
      {selected === id && onSaved && onChange ? <RuleEditor key={id} projectId={projectId} path={page.path} rule={rule} tests={tests}
        onSaved={prd => onSaved(page.path, prd)} onClose={() => setSelected(undefined)} /> :
        <div className="oneprd-markdown">{renderMarkdown(tests ? rule.acceptance || (zh ? '待补充验收条件' : 'No criteria yet') : rule.detail)}</div>}
    </article>;
  }
  return <div ref={root} className="oneprd-project-doc oneprd-chapters">
    {pending.length > 0 && <button className="oneprd-button oneprd-pending" type="button" onClick={review}>
      {pending.length}{zh ? ' 项验收待复核' : ' pending reviews'}
    </button>}
    {list.map(key => {
      const body = draft.sections[key] ?? '';
      const suggestion = reply?.key === key && reply.answer;
      const stale = reply?.original !== body;
      const fields = pageChapters(key, draft);
      return <section key={key} data-chapter={key}>
        <header>
          <h3>{onEdit ? <button type="button" title={zh ? '点击撰写本章' : 'Write in this chapter'}
            onClick={() => onEdit(key)}>{title(key)}<Pencil size={13} aria-hidden="true" /></button> : title(key)}</h3>
          {key === 'flow' && onFlow && <button type="button" className="oneprd-link" onClick={onFlow}>{zh ? '查看流程图' : 'Open flow'}</button>}
          {onChange && <button type="button" className="oneprd-link oneprd-context" title={zh ? '将本章放入左侧对话，发送后查看建议' : 'Draft in chat'}
            onMouseDown={event => event.preventDefault()} onClick={() => void ask(key)}><Sparkles size={13} />{zh ? '交给 AI' : 'Ask AI'}</button>}
        </header>
        {onEdit && editing === key ? (
          <div ref={richEditor} className="oneprd-rich-editor">
            <MarkdownToolbar textareaRef={input} value={body} onChange={next => update(key, next)} />
            <div className="oneprd-rich-split">
              <textarea ref={input} className="oneprd-writing" rows={1} aria-label={title(key)} value={body}
                onBlur={event => {
                  const next = event.relatedTarget as Node | null;
                  if (next && richEditor.current?.contains(next)) return;
                  onEdit();
                }}
                onChange={event => update(key, event.target.value)}
                placeholder={zh ? '从这里开始写…' : 'Start writing…'} />
              <div className="oneprd-rich-preview oneprd-markdown" data-placeholder={zh ? '实时预览' : 'Live preview'}
                onMouseDown={event => event.preventDefault()}>
                {body.trim() ? renderMarkdown(body) : null}
              </div>
            </div>
          </div>
        ) : body.trim() ?
          <div className="oneprd-markdown" data-writable={onEdit ? '' : undefined} onClick={event => {
            if (!onEdit || (event.target as Element).closest('a, button')) return;
            const selection = window.getSelection();
            if (selection && !selection.isCollapsed) return;
            if (selection?.anchorNode && event.currentTarget.contains(selection.anchorNode)) {
              const walker = document.createTreeWalker(event.currentTarget, NodeFilter.SHOW_TEXT);
              let offset = 0;
              while (walker.nextNode()) {
                const content = walker.currentNode.textContent ?? '';
                const start = body.indexOf(content, offset);
                if (start < 0) continue;
                if (walker.currentNode === selection.anchorNode) {
                  caret.current = start + selection.anchorOffset;
                  break;
                }
                offset = start + content.length;
              }
            }
            onEdit(key);
          }}>{renderMarkdown(body)}</div> : onEdit && !hasChapter(key, draft, docs) && !suggestion &&
            <button type="button" className="oneprd-start" onClick={() => onEdit(key)}>{zh ? '从这里开始写…' : 'Start writing…'}</button>}
        {onChange && suggestion && <div className="oneprd-suggestion">
          <strong>{zh ? 'AI 建议' : 'AI suggestion'}</strong>
          <div className="oneprd-markdown">{renderMarkdown(suggestion)}</div>
          {stale && <p role="alert">{zh ? '原文已改动，请重新生成建议' : 'The original changed. Ask again.'}</p>}
          <button className="oneprd-button" type="button" disabled={stale} onClick={() => { update(key, suggestion); dismiss(); }}>{zh ? '采用' : 'Apply'}</button>
          <button className="oneprd-link" type="button" onClick={dismiss}>{zh ? '忽略' : 'Dismiss'}</button>
        </div>}
        {fields.map(field => docs.map(page => page.prd[field]?.trim() && <div className="oneprd-source" key={field + ':' + page.path}>
          <small>{page.title} · {copy.labels[field]}</small>
          {onSource && <button type="button" className="oneprd-link oneprd-context" title={zh ? '编辑来源页面' : 'Edit source page'}
            aria-label={(zh ? '编辑来源页面 · ' : 'Edit source page · ') + page.title} onClick={() => onSource(page.path)}><Pencil size={12} /></button>}
          <div className="oneprd-markdown">{renderMarkdown(page.prd[field]!)}</div>
        </div>))}
        {key === 'flow' && docs.map(page => page.prd.nodes.length > 0 && <div className="oneprd-source" key={page.path}>
          <small>{page.title}</small><div>{page.prd.nodes.map(node => node.label).join(' · ')}</div>
        </div>)}
        {(key === 'rules' || key === 'tests') && rows.map(row => renderRow(row, key === 'tests'))}
      </section>;
    })}
    {sources}
  </div>;
}
