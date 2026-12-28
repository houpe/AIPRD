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
import { BasicDoc } from './BasicDoc';
import { DocumentBook } from './DocumentBook';
import { useProjectDraft } from './ProjectDraft';
import { renderMarkdown } from '../runtime/markdown';
import './editor.css';

type Entry = PageDoc & { prd?: ProjectPrd | null };
type Source = PageDoc & { prd: ProjectPrd };
type View = 'doc' | 'flow';

interface Props {
  initialPage?: string;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
  onFlow?: () => void;
  flushPending?: () => Promise<boolean>;
  refreshKey?: number;
  projectId: string;
  projectName?: string;
  onBack?: () => void;
  view: View;
  files: PageFile[];
  dirty: Set<string>;
  viewerOnly?: boolean;
  onOpen: (path: string, view?: View, nodeId?: string) => void;
  onCreateDocument?: () => void;
  onCreateFlow?: () => void | Promise<void>;
}

export function ProjectRequirements({ projectId, projectName, onBack, view, files, dirty, viewerOnly, onOpen, onCreateDocument, onCreateFlow, onFlow, onSend, initialPage, refreshKey, flushPending }: Props) {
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
  const [creatingFlow, setCreatingFlow] = useState(false);
  const project = useProjectDraft(projectId, view === 'doc', viewerOnly, revision + (refreshKey ?? 0));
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
  const markdownFiles = useMemo(() => files
    .map(file => file.path || file.name)
    .filter(path => /\.md$/iu.test(path))
    .map(path => ({ path, title: path.split('/').pop()!.replace(/\.md$/iu, '') })), [files]);

  const docs = useMemo(() => entries.filter((entry): entry is Source => !!entry.prd), [entries]);
  const graph = useMemo(() => projectGraph(docs), [docs]);
  const node = graph.nodes.find((item) => item.id === selected) ?? graph.nodes[0];
  const overview = viewerOnly || flowPath === '';
  const current = entries.find(item => item.path === (flowPath ?? initialPage)) ?? node?.entry ?? entries[0];
  useEffect(() => {
    if (view === 'flow' && payload && current && flowPath === undefined) setFlowPath(current.path);
  }, [view, payload, current, flowPath]);
  const page = overview ? node?.entry : current;
  const title = view === 'doc' ? text.barDoc : text.barFlow;
  const editingFlow = view === 'flow' && !overview && !!current && !!payload;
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
  async function reload() {
    if (flushPending && !await flushPending()) return;
    setRevision(value => value + 1);
  }
  async function createFlowPage() {
    if (!onCreateFlow || creatingFlow) return;
    setCreatingFlow(true);
    try {
      await onCreateFlow();
    } finally {
      setCreatingFlow(false);
    }
  }
  return (
    <section className={editingFlow ? 'oneprd-project oneprd-project--flow' : 'oneprd-project'} aria-label={title}>
      {view === 'flow' && <header>
        {onBack && <button type="button" className="oneprd-button" onClick={onBack}
          aria-label={locale.startsWith('zh') ? '返回' : 'Back'}>
          <Icon name="arrow-left" size={14} />{locale.startsWith('zh') ? '返回' : 'Back'}
        </button>}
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
        {view === 'flow' && !viewerOnly && onCreateFlow && (
          <button type="button" className="oneprd-button" disabled={creatingFlow} onClick={() => void createFlowPage()}>
            <Icon name="plus" size={14} />{locale.startsWith('zh') ? '新建流程图' : 'New flow'}
          </button>
        )}
        {editingFlow && <div className="oneprd-flow-tools" ref={setFlowTools} />}
        {payload === null && <span className="oneprd-coverage">{text.loadFailed}</span>}
        {dirty.size > 0 && <span className="oneprd-chip oneprd-chip--dirty" title={[copy.savedOnly, ...dirty].join('\n')}>
          {text.dirty} · {[...dirty][0]}{dirty.size > 1 && ' +' + (dirty.size - 1)}
        </span>}
        <button type="button" className="oneprd-icon od-tooltip" aria-label={t('fileViewer.reload')} title={t('fileViewer.reload')}
          data-tooltip={t('fileViewer.reload')}
          data-tooltip-placement="bottom" onClick={reload}><Icon name="reload" size={14} /></button>
        {editingFlow && <div className="oneprd-actions" ref={setFlowActions} data-testid="oneprd-actions" />}
      </header>}
      {view === 'doc' && project.error && <p role="alert">{project.error}
        {project.dirty && <button type="button" className="oneprd-link" onClick={project.discard}>{text.discard}</button>}
      </p>}
      {editingFlow && flowTools && flowActions && <div className="oneprd-project-flow oneprd-project-flow--edit">
        <OneprdEditor key={current.path + ':' + revision} projectId={projectId} projectName={projectName} path={current.path}
          flowTools={flowTools} actionsHost={flowActions} flowHeaderMode
          host={null} view="flow" reloadKey={revision} workspaceContext={workspaceContext}
          onClose={() => { setFlowPath(''); setRevision(value => value + 1); }} />
      </div>}
      {payload && !docs.length && (overview || !current) && view === 'flow' && <div className="oneprd-empty"><p>{copy.projectEmpty}</p><p>{text.emptyHint}</p></div>}
      {view === 'doc' && <DocumentBook projectId={projectId} pages={entries}
        markdownFiles={markdownFiles} onOpenDocument={onOpen} onCreateDocument={onCreateDocument} onFlow={onFlow}
        flushPending={flushPending} onSend={onSend} reload={revision + (refreshKey ?? 0)}
        viewerOnly={viewerOnly} revision={revision + (refreshKey ?? 0)}
        projectName={projectName} onBack={onBack} onReload={reload}>
        {(path, locate, openNav) => {
          if (!path) {
            const status = editable ? project.saving ? text.saving : project.dirty ? text.dirty : '' : '';
            return <BasicDoc key={projectId} projectId={projectId} draft={project.draft} editable={editable}
              status={status} notice={project.notice}
              loadStatus={project.error || '读取中…'}
              projectName={projectName} onBack={onBack} onReload={reload} onOpenNav={openNav}
              onSend={onSend} onChange={editable ? project.setDraft : undefined} />;
          }
          const shown = docs.filter(entry => entry.path === path);
          if (!shown.length) return null;
          const rules = shown.reduce((sum, entry) => sum + entry.prd.rules.length, 0);
          return <div className="oneprd-project-doc oneprd-linked-prd">
            {PRD_CHAPTERS.map((key) => {
              const sources = shown.filter(({ prd }) => prd[key]?.trim());
              if (!sources.length) return null;
              return <section key={key}>
                <h3>{copy.labels[key]}</h3>
                {sources.map((entry) => <div key={entry.path}>{pageLink(entry)}<div className="oneprd-markdown">{renderMarkdown(entry.prd[key]!)}</div></div>)}
              </section>;
            })}
            {rules > 0 && <section>
              <h3>{copy.rules} · {rules}</h3>
              {shown.map((entry) => <article key={entry.path}>
                {entry.prd.rules.map((rule) => <div key={rule.id}>
                  <strong>{rule.number}. {rule.title}</strong>
                  {rule.anchor && <button type="button" className="oneprd-link" onClick={() => locate({ path: entry.path, label: entry.title + ' · ' + rule.title, anchor: rule.anchor })}>
                    {locale.startsWith('zh') ? '定位原型' : 'Locate in prototype'}
                  </button>}
                  <div className="oneprd-markdown">{renderMarkdown(rule.detail)}</div>
                  {rule.acceptance && <p>{text.acceptance} · {rule.acceptance}</p>}
                </div>)}
              </article>)}
            </section>}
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
