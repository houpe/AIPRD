import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { useProjectCollabContext } from '../collab/collab-context';
import { workspaceProjectHeaders } from '../collab/workspace-identity';
import { pageDirectoryText } from './page-i18n';
import {
  addFolder,
  assignFolder,
  deliveriesToIterations,
  emptyPageMeta,
  groupPages,
  htmlPageDocs,
  movePage,
  planPageOpen,
  readPageMeta,
  writePageMeta,
  type PageDelivery,
  type PageDoc,
  type PageFile,
  type PageMeta,
} from './page-library';
import './OneprdPages.css';

export interface OneprdPagesPanelProps {
  projectId: string;
  files: PageFile[];
  onOpenPage: (path: string) => void;
  /** 冻结版本走 daemon 的 review.html，不能退回到 FileViewer 的最新内容。 */
  onOpenFrozenUrl?: (url: string) => void;
  /** 传了就不再请求交付列表（宿主已有数据时用）。 */
  deliveries?: PageDelivery[];
  viewerOnly?: boolean;
}

const newFolderId = () => `g-${Math.random().toString(36).slice(2, 10)}`;

/** 冻结目录里的页会带上交付时记录的版本号。 */
type FrozenDoc = PageDoc & { versionId?: string };

export function OneprdPagesPanel({
  projectId,
  files,
  onOpenPage,
  onOpenFrozenUrl,
  deliveries: providedDeliveries,
  viewerOnly,
}: OneprdPagesPanelProps) {
  const text = pageDirectoryText(useI18n().locale);
  const workspaceContext = useProjectCollabContext().workspaceContext;

  const [meta, setMeta] = useState<PageMeta>(emptyPageMeta);
  const [query, setQuery] = useState('');
  const [iterationId, setIterationId] = useState('');
  const [notice, setNotice] = useState('');
  const [folderDraft, setFolderDraft] = useState('');
  const [fetched, setFetched] = useState<PageDelivery[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    setMeta(readPageMeta(projectId));
  }, [projectId]);

  useEffect(() => {
    if (providedDeliveries) return;
    let alive = true;
    setLoadFailed(false);
    const headers = workspaceContext ? workspaceProjectHeaders(workspaceContext) : {};
    fetch(`/api/projects/${encodeURIComponent(projectId)}/oneprd/deliveries`, { headers })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(String(response.status)))))
      .then((body: { deliveries?: PageDelivery[] }) => {
        if (!alive) return;
        setFetched(body.deliveries ?? []);
      })
      .catch(() => {
        if (!alive) return;
        setFetched([]);
        setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [projectId, providedDeliveries, workspaceContext]);

  const iterations = useMemo(
    () => deliveriesToIterations(providedDeliveries ?? fetched),
    [providedDeliveries, fetched],
  );
  const active = iterations.find((iteration) => iteration.id === iterationId) ?? null;

  const docs = useMemo<FrozenDoc[]>(
    () =>
      active
        ? active.pages.map((page) => ({
            path: page.path,
            title: page.title || page.path,
            mtime: 0,
            versionId: page.versionId,
          }))
        : htmlPageDocs(files),
    [active, files],
  );
  const groups = groupPages(docs, active ? emptyPageMeta() : meta, query);
  const total = groups.reduce((count, group) => count + group.pages.length, 0);

  const persist = (next: PageMeta) => {
    setMeta(next);
    writePageMeta(projectId, next);
  };

  const openPage = (page: FrozenDoc) => {
    // 交付页号取冻结时的原始顺序，搜索过滤不改变它。
    const index = docs.indexOf(page);
    const plan = planPageOpen(
      projectId,
      { path: page.path, versionId: page.versionId, pageNumber: index + 1 },
      active ? { deliveryId: active.id } : null,
    );
    if (plan.kind === 'latest') {
      onOpenPage(plan.path);
      return;
    }
    setNotice(plan.kind === 'blocked' ? text.blocked : '');
    if (plan.kind !== 'frozen') return;
    if (onOpenFrozenUrl) onOpenFrozenUrl(plan.url);
    else window.open(plan.url, '_blank', 'noopener,noreferrer');
  };

  const move = (page: PageDoc, delta: number) =>
    persist(movePage(meta, docs.map((doc) => doc.path), page.path, delta));

  const setFolder = (page: PageDoc, folderId: string) =>
    persist(assignFolder(meta, page.path, folderId || null));

  const addGroup = () => {
    persist(addFolder(meta, folderDraft, newFolderId()));
    setFolderDraft('');
  };

  const editable = !active && !viewerOnly;

  return (
    <section className="oneprd-pages">
      <div className="oneprd-pages-toolbar">
        <input
          className="oneprd-pages-search"
          value={query}
          placeholder={text.search}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          className="oneprd-pages-iteration"
          data-testid="oneprd-iteration-select"
          value={iterationId}
          aria-label={text.title}
          onChange={(event) => {
            setIterationId(event.target.value);
            setNotice('');
          }}
        >
          <option value="">{text.latest}</option>
          {iterations.map((iteration) => (
            <option key={iteration.id} value={iteration.id}>
              {iteration.name}
            </option>
          ))}
        </select>
        {editable ? (
          <div className="oneprd-pages-newfolder">
            <input
              value={folderDraft}
              placeholder={text.newFolder}
              onChange={(event) => setFolderDraft(event.target.value)}
            />
            <button type="button" className="df-plugin-install" onClick={addGroup}>
              {text.addFolder}
            </button>
          </div>
        ) : null}
      </div>
      {notice ? <p className="oneprd-pages-notice">{notice}</p> : null}
      {loadFailed ? <p className="oneprd-pages-notice">{text.loadFailed}</p> : null}
      {total === 0 ? <p className="oneprd-pages-empty">{text.empty}</p> : null}
      {groups.map((group) => (
        <div className="df-section oneprd-pages-group" key={group.folder?.id ?? '__loose'}>
          {groups.length > 1 || group.folder ? (
            <div className="df-section-label">
              <span>{group.folder?.name ?? text.loose}</span>
              <span className="df-tab-count">{group.pages.length}</span>
            </div>
          ) : null}
          {group.pages.map((page) => (
            <div className="oneprd-page-row" data-testid={`oneprd-page-${page.path}`} key={page.path}>
              <button
                type="button"
                className="oneprd-page-open"
                data-testid={`oneprd-open-${page.path}`}
                onClick={() => openPage(page)}
              >
                <span className="df-row-name-wrap">
                  <span className="df-row-name">{page.title}</span>
                  <span className="df-row-sub">{page.path}</span>
                </span>
              </button>
              {active ? <span className="oneprd-page-badge">{text.frozen}</span> : null}
              {editable ? (
                <div className="oneprd-page-ops">
                  <button type="button" aria-label={text.moveUp} onClick={() => move(page, -1)}>
                    ↑
                  </button>
                  <button type="button" aria-label={text.moveDown} onClick={() => move(page, 1)}>
                    ↓
                  </button>
                  <select
                    aria-label={text.folder}
                    value={meta.folderOf[page.path] ?? ''}
                    onChange={(event) => setFolder(page, event.target.value)}
                  >
                    <option value="">{text.loose}</option>
                    {meta.folders.map((folder) => (
                      <option key={folder.id} value={folder.id}>
                        {folder.name}
                      </option>
                    ))}
                  </select>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
