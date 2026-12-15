import { useEffect, useMemo, useState } from 'react';
import { PRD_CHAPTERS, type ProjectPrd } from '@open-design/contracts/studio';
import { useProjectCollabContext } from '../collab/collab-context';
import { workspaceResourceUrl } from '../collab/workspace-identity';
import type { PreviewPayload } from './ProjectPreviewPage';
import { oneprdPreviewUrl } from './preview-url';
import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';
import { workflowText } from './locale';
import { FlowGraph } from './FlowGraph';
import { htmlPageDocs, readPageMeta, sortPages, type PageDoc, type PageFile } from './page-library';
import { DocumentBook } from './DocumentBook';
import type { ProjectTreeFile } from './ProjectFileTree';
import { renderMarkdown } from '../runtime/markdown';
import './editor.css';

type Entry = PageDoc & { prd?: ProjectPrd | null };
type Source = PageDoc & { prd: ProjectPrd };
type View = 'doc' | 'flow';

interface Props {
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

export function ProjectRequirements({ projectId, projectName, view, files, dirty, viewerOnly, onOpen, refreshKey, flushPending }: Props) {
  const { locale, t } = useI18n();
  const text = oneprdEditorText(locale);
  const copy = workflowText(locale);
  const { workspaceContext } = useProjectCollabContext();
  const [payload, setPayload] = useState<PreviewPayload | null>();
  const [selected, setSelected] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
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
  const missing = payload ? entries.filter((entry) => !entry.prd) : [];
  const title = view === 'doc' ? text.barDoc : text.barFlow;
  const treeFiles: ProjectTreeFile[] = (payload?.pages ?? []).map((page) => ({
    path: page.path,
    title: page.title,
    kind: page.kind === 'sketch' || /\.sketch\.json$/iu.test(page.path) ? 'board' : 'page',
    ...(page.prd?.rules.length ? { badge: page.prd.rules.length } : {}),
  }));
  const openPreview = async () => {
    if (flushPending && !await flushPending()) return;
    const previewPath = node?.entry.path ?? docs[0]?.path ?? entries[0]?.path ?? '';
    const base = oneprdPreviewUrl({
      origin: window.location.origin,
      projectId,
      projectName,
      path: previewPath,
    });
    window.open(
      workspaceContext ? workspaceResourceUrl(base, workspaceContext) : base,
      '_blank',
      'noopener,noreferrer',
    );
  };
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
    <section className="oneprd-project" aria-label={title}>
      <header>
        <h2>{projectName && projectName + ' · '}{title}</h2>
        <span>{payload ? copy.coverage + ' ' + docs.length + '/' + entries.length : payload === null ? text.loadFailed : t('common.loading')}</span>
        {dirty.size > 0 && <span className="oneprd-chip oneprd-chip--dirty">{copy.savedOnly}</span>}
        <button
          type="button"
          className="oneprd-button od-tooltip"
          data-tooltip={text.docPreview}
          data-tooltip-placement="bottom"
          data-testid="oneprd-project-preview"
          onClick={openPreview}
        >
          {text.docPreview}
        </button>
        <button type="button" className="oneprd-button od-tooltip" data-tooltip={t('fileViewer.reload')}
          data-tooltip-placement="bottom" onClick={() => setRevision(revision + 1)}>{t('fileViewer.reload')}</button>
      </header>
      {missing.length > 0 && <details>
        <summary>{copy.uncovered} · {missing.length}</summary>
        <div>{missing.map((entry) => <div key={entry.path}>{pageLink(entry)}</div>)}</div>
      </details>}
      {payload && !docs.length && view === 'flow' && <div className="oneprd-empty"><p>{copy.projectEmpty}</p><p>{text.emptyHint}</p></div>}
      {view === 'doc' && <DocumentBook projectId={projectId} pages={entries} treeFiles={treeFiles}
        viewerOnly={viewerOnly} revision={revision + (refreshKey ?? 0)}>
        {(path, locate) => {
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
      {view === 'flow' && docs.some(({ prd }) => !prd.nodes.length) && <details open={!node}>
        <summary>{copy.noFlow}</summary>
        <div>{docs.filter(({ prd }) => !prd.nodes.length).map((entry) => <header key={entry.path}>{pageLink(entry)}{editLink(entry)}</header>)}</div>
      </details>}
      {view === 'flow' && node && <>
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
