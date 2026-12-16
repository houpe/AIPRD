import { useEffect, useMemo, useState } from 'react';
import { PRD_CHAPTERS, type ProjectPrd } from '@open-design/contracts/studio';
import { useProjectCollabContext } from '../collab/collab-context';
import { workspaceResourceUrl } from '../collab/workspace-identity';
import type { PreviewPayload } from './ProjectPreviewPage';
import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';
import { workflowText } from './locale';
import { OneprdEditor } from './OneprdEditor';
import { FlowGraph } from './FlowGraph';
import { Icon } from '../components/Icon';
import { htmlPageDocs, readPageMeta, sortPages, type PageDoc, type PageFile } from './page-library';
import { DocumentBook } from './DocumentBook';
import { blankDraft, chapters, labels, TemplateButton, useProjectDraft, type Chapter } from './ProjectDraft';
import { hasChapter, ProjectChapters } from './ProjectChapters';
import type { ProjectTreeFile } from './ProjectFileTree';
import { renderMarkdown } from '../runtime/markdown';
import './editor.css';

type Entry = PageDoc & { prd?: ProjectPrd | null };
type Source = PageDoc & { prd: ProjectPrd };
type View = 'doc' | 'flow';

interface Props {
  initialPage?: string;
  onFlow?: () => void;
  flushPending?: () => Promise<boolean>;
  refreshKey?: number;
  projectId: string;
  projectName?: string;
  view: View;
  files: PageFile[];
  dirty: Set<string>;
  viewerOnly?: boolean;
  onOpen: (path: string, view?: View, nodeId?: string) => void;
}

export function ProjectRequirements({ projectId, projectName, view, files, dirty, viewerOnly, onOpen, onFlow, initialPage, refreshKey, flushPending }: Props) {
  const { locale, t } = useI18n();
  const text = oneprdEditorText(locale);
  const copy = workflowText(locale);
  const { workspaceContext } = useProjectCollabContext();
  const [payload, setPayload] = useState<PreviewPayload | null>();
  const [selected, setSelected] = useState<string | null>(null);
  const [flowPath, setFlowPath] = useState<string>();
  const [flowTools, setFlowTools] = useState<HTMLDivElement | null>(null);
  const [flowActions, setFlowActions] = useState<HTMLDivElement | null>(null);
  const [revision, setRevision] = useState(0);
  const [writing, setWriting] = useState<Chapter>();
  const project = useProjectDraft(projectId, view === 'doc', viewerOnly, revision + (refreshKey ?? 0));
  const draft = project.draft ?? blankDraft;
  const editable = !viewerOnly && !!project.draft;
  const url = workspaceResourceUrl('/api/projects/' + encodeURIComponent(projectId) + '/oneprd/pages', workspaceContext);
  useEffect(() => {
    const controller = new AbortController();
    void fetch(url, { signal: controller.signal }).then(async (response) => {
      if (!response.ok) throw new Error(String(response.status));
      const result: PreviewPayload = await response.json();
      if (!controller.signal.aborted) setPayload(result);
    }).catch(() => {
      if (!controller.signal.aborted) setPayload(null);
    });
    return () => controller.abort();
  }, [url, revision, refreshKey]);

  const entries = useMemo(() => {
    const records = new Map(payload?.pages.map((item) => [item.path, item.prd]));
    return sortPages(htmlPageDocs(files), readPageMeta(projectId)).map((page): Entry => ({
      ...page, prd: records.get(page.path),
    }));
  }, [projectId, files, payload]);

  const docs = useMemo(() => entries.filter((entry): entry is Source => !!entry.prd), [entries]);
  const graph = useMemo(() => projectGraph(docs), [docs]);
  const node = graph.nodes.find((item) => item.id === selected) ?? graph.nodes[0];
  const overview = viewerOnly || flowPath === '';
  const current = entries.find(item => item.path === (flowPath ?? initialPage)) ?? node?.entry ?? entries[0];
  useEffect(() => {
    if (view === 'flow' && payload && current && flowPath === undefined) setFlowPath(current.path);
  }, [view, payload, current, flowPath]);
  const page = overview ? node?.entry : current;
  const missing = payload ? entries.filter((entry) => !entry.prd) : [];
  const title = view === 'doc' ? text.barDoc : text.barFlow;
  const editingFlow = view === 'flow' && !overview && !!current && !!payload;
  const treeFiles: ProjectTreeFile[] = (payload?.pages ?? []).map((page) => ({
    path: page.path,
    title: page.title,
    kind: page.kind === 'sketch' || /\.sketch\.json$/iu.test(page.path) ? 'board' : 'page',
    ...(page.prd?.rules.length ? { badge: page.prd.rules.length } : {}),
  }));
  const pageLink = (entry: Entry) => (
    <button type="button" className="oneprd-link" title={entry.path} onClick={() => onOpen(entry.path)}>
      {entry.title}{dirty.has(entry.path) ? ' · ' + text.dirty : ''}
    </button>
  );
  const editNode = (id: string) => {
    const target = graph.nodes.find(item => item.id === id);
    if (target) onOpen(target.entry.path, 'flow', target.sourceId);
  };
  const editLink = (entry: Entry) => !viewerOnly && (
    <button type="button" className="oneprd-button" onClick={() => view === 'flow' && node?.entry === entry ? editNode(node.id) : onOpen(entry.path, view)}>
      {view === 'doc' ? copy.editDoc : copy.editFlow}
    </button>
  );
  return (
    <section className={editingFlow ? 'oneprd-project oneprd-project--flow' : 'oneprd-project'} aria-label={title}>
      <header>
        <h2 title={projectName}>{!editingFlow && projectName && projectName + ' · '}{title}</h2>
        {view === 'flow' && !viewerOnly && current && (
          <select className="oneprd-button" aria-label={locale.startsWith('zh') ? '流程页面' : 'Flow page'}
            value={overview ? '' : current.path} onChange={async event => {
              const path = event.target.value;
              if (flushPending && !await flushPending()) return;
              setFlowPath(path);
              if (!path) setRevision(value => value + 1);
            }}>
            <option value="">{locale.startsWith('zh') ? '全部页面概览' : 'All pages'}</option>
            {entries.map(item => <option value={item.path} key={item.path}>{item.title}</option>)}
          </select>
        )}
        {editingFlow && <div className="oneprd-flow-tools" ref={setFlowTools} />}
        {payload === null && <span className="oneprd-coverage">{text.loadFailed}</span>}
        {dirty.size > 0 && <span className="oneprd-chip oneprd-chip--dirty" title={[copy.savedOnly, ...dirty].join('\n')}>
          {text.dirty} · {[...dirty][0]}{dirty.size > 1 && ' +' + (dirty.size - 1)}
        </span>}
        {view === 'doc' && editable && <>
          {(project.dirty || project.saving) && <small role="status">{project.saving ? text.saving : text.dirty}</small>}
          <TemplateButton state={project} />
        </>}
        <button type="button" className="oneprd-icon od-tooltip" aria-label={t('fileViewer.reload')} title={t('fileViewer.reload')}
          data-tooltip={t('fileViewer.reload')}
          data-tooltip-placement="bottom" onClick={async () => {
            if (flushPending && !await flushPending()) return;
            setRevision(revision + 1);
          }}><Icon name="reload" size={14} /></button>
        {editingFlow && <div className="oneprd-actions" ref={setFlowActions} data-testid="oneprd-actions" />}
      </header>
      {view === 'doc' && project.error && <p role="alert">{project.error}
        {project.dirty && <button type="button" className="oneprd-link" onClick={project.discard}>{text.discard}</button>}
      </p>}
      {editingFlow && flowTools && flowActions && <div className="oneprd-project-flow oneprd-project-flow--edit">
        <OneprdEditor key={current.path + ':' + revision} projectId={projectId} projectName={projectName} path={current.path}
          flowTools={flowTools} actionsHost={flowActions} flowHeaderMode
          host={null} view="flow" reloadKey={revision} workspaceContext={workspaceContext}
          onClose={() => { setFlowPath(''); setRevision(value => value + 1); }} />
      </div>}
      {(view === 'doc' || overview) && missing.length > 0 && <details>
        <summary>{copy.uncovered} · {missing.length}</summary>
        <div>{missing.map((entry) => <div key={entry.path}>{pageLink(entry)}</div>)}</div>
      </details>}
      {payload && !docs.length && (overview || !current) && view === 'flow' && <div className="oneprd-empty"><p>{copy.projectEmpty}</p><p>{text.emptyHint}</p></div>}
      {view === 'doc' && <DocumentBook projectId={projectId} pages={entries} treeFiles={treeFiles}
        flushPending={flushPending}
        outline={<div className="oneprd-outline">{chapters(draft).map(key => {
          const empty = !hasChapter(key, draft, docs);
          if (empty && !editable) return null;
          const zh = locale.startsWith('zh');
          const label = labels[key][zh ? 0 : 1];
          return <button type="button" key={key} aria-label={label} aria-current={writing === key || undefined}
            title={empty ? (zh ? '添加章节 · ' : 'Add chapter · ') + label : label}
            onClick={event => {
              if (empty) return setWriting(key);
              event.currentTarget.closest('.oneprd-book')?.querySelector('[data-chapter="' + key + '"]')?.scrollIntoView?.({ block: 'start' });
            }}>
            {label}{empty && <span aria-hidden="true">＋</span>}
          </button>;
        })}</div>}
        viewerOnly={viewerOnly} revision={revision + (refreshKey ?? 0)}>
        {(path, locate) => {
          if (!path) return <ProjectChapters projectId={projectId} draft={draft} docs={docs} flushPending={flushPending}
            editing={writing} onEdit={editable ? setWriting : undefined}
            onSource={editable ? file => onOpen(file, 'doc') : undefined}
            onChange={editable ? project.setDraft : undefined} onFlow={onFlow}
            onSaved={(file, prd) => setPayload(current => current && ({ ...current,
              pages: current.pages.map(page => page.path === file ? { ...page, prd } : page),
            }))}
            onLocate={({ page, rule }) => locate({ path: page.path, label: page.title + ' · ' + rule.title, anchor: rule.anchor })}
            sources={docs.length > 0 && <details className="oneprd-pages">
              <summary>{locale.startsWith('zh') ? '关联页面' : 'Linked pages'} · {docs.length}</summary>
              {docs.map(entry => <header key={entry.path}>{pageLink(entry)}<span>{entry.prd.title}</span>{editLink(entry)}</header>)}
            </details>} />;
          const shown = path ? docs.filter(entry => entry.path === path) : docs;
          if (!shown.length) return payload && <div className="oneprd-empty"><p>{copy.projectEmpty}</p><p>{text.emptyHint}</p></div>;
          return <div className="oneprd-project-doc">
            <section>
              {shown.map((entry) => <header key={entry.path}>
                {pageLink(entry)}<span>{entry.prd.title}</span>{editLink(entry)}
              </header>)}
            </section>
            {PRD_CHAPTERS.map((key) => {
              const sources = shown.filter(({ prd }) => prd[key]?.trim());
              if (!sources.length) return null;
              return <section key={key}>
                <h3>{copy.labels[key]}</h3>
                {sources.map((entry) => <div key={entry.path}>{pageLink(entry)}<div className="oneprd-markdown">{renderMarkdown(entry.prd[key]!)}</div></div>)}
              </section>;
            })}
            <section>
              <h3>{copy.rules} · {shown.reduce((sum, entry) => sum + entry.prd.rules.length, 0)}</h3>
              {shown.map((entry) => <article key={entry.path}>
                <header>{pageLink(entry)}</header>
                {entry.prd.rules.map((rule) => <div key={rule.id}>
                  <strong>{rule.number}. {rule.title}</strong>
                  {rule.anchor && <button type="button" className="oneprd-link" onClick={() => locate({ path: entry.path, label: entry.title + ' · ' + rule.title, anchor: rule.anchor })}>
                    {locale.startsWith('zh') ? '定位原型' : 'Locate in prototype'}
                  </button>}
                  <div className="oneprd-markdown">{renderMarkdown(rule.detail)}</div>
                  {rule.acceptance && <p>{text.acceptance} · {rule.acceptance}</p>}
                </div>)}
              </article>)}
            </section>
          </div>;
        }}
      </DocumentBook>}
      {view === 'flow' && overview && docs.some(({ prd }) => !prd.nodes.length) && <details open={!node}>
        <summary>{copy.noFlow}</summary>
        <div>{docs.filter(({ prd }) => !prd.nodes.length).map((entry) => <header key={entry.path}>{pageLink(entry)}{editLink(entry)}</header>)}</div>
      </details>}
      {view === 'flow' && overview && node && <>
        <header>{pageLink(node.entry)}<span>{node.label}</span>{editLink(node.entry)}</header>
        <div className="oneprd-project-flow">
          <FlowGraph nodes={graph.nodes} edges={graph.edges} activeNode={node.id} onSelectNode={setSelected}
            onOpenNode={viewerOnly ? undefined : editNode} />
        </div>
      </>}
    </section>
  );
}


export function projectGraph(docs: Source[]) {
  const nodes = docs.flatMap((entry) => entry.prd.nodes.map((node) => ({
    ...node, entry, sourceId: node.id, id: entry.path + ':' + node.id,
    ruleIds: node.ruleIds.map((id) => entry.path + ':' + id),
  })));
  const edges = docs.flatMap(({ path, prd }) => prd.edges.map((edge) => ({
    ...edge, from: path + ':' + edge.from, to: path + ':' + edge.to,
  })));
  return { nodes, edges };
}
