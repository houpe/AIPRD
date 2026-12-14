import { useEffect, useMemo, useState } from 'react';
import type { ProjectFileVersion } from '@open-design/contracts';
import { useI18n } from '../i18n';
import { useProjectCollabContext } from '../collab/collab-context';
import { workspaceProjectHeaders, workspaceResourceUrl } from '../collab/workspace-identity';
import { pageDirectoryText } from './page-i18n';
import { copyName, copyVersion } from './version-copy';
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
  /** 另存副本成功后宿主刷新文件列表；不传就直接打开副本。 */
  onFileCopied?: (path: string) => void;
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
  onFileCopied,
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
  const [copyFor, setCopyFor] = useState<{ path: string; versionId: string } | null>(null);
  const [copyDraft, setCopyDraft] = useState('');
  const [copyBusy, setCopyBusy] = useState(false);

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

  // 冻结页是浏览器导航，工作区身份只能走 query，且必须落在 #page=N 之前，
  // 否则 fragment 会把 query 吞掉。本地项目（无 workspaceContext）原样返回。
  const scopeFrozenUrl = (url: string) => {
    if (!workspaceContext) return url;
    const cut = url.indexOf('#');
    const base = cut === -1 ? url : url.slice(0, cut);
    const hash = cut === -1 ? '' : url.slice(cut);
    return `${workspaceResourceUrl(base, workspaceContext)}${hash}`;
  };

  // 版本路由按原始路径匹配，只能逐段转义，整路径转义会并成一段。
  const versionsUrl = (path: string) =>
    `/api/projects/${encodeURIComponent(projectId)}/files/${path.split('/').map(encodeURIComponent).join('/')}/versions`;

  const sendJson = (url: string, init: RequestInit) =>
    fetch(url, {
      ...init,
      headers: {
        'content-type': 'application/json',
        ...(workspaceContext ? workspaceProjectHeaders(workspaceContext) : {}),
      },
    });

  // 交付页号取冻结时的原始顺序，搜索过滤不改变它。
  const pageNumber = (page: FrozenDoc) => docs.indexOf(page) + 1;

  const openPage = (page: FrozenDoc) => {
    const plan = planPageOpen(
      projectId,
      { path: page.path, versionId: page.versionId, pageNumber: pageNumber(page) },
      active ? { deliveryId: active.id } : null,
    );
    if (plan.kind === 'latest') {
      onOpenPage(plan.path);
      return;
    }
    setNotice(plan.kind === 'blocked' ? text.blocked : '');
    if (plan.kind !== 'frozen') return;
    const url = scopeFrozenUrl(plan.url);
    if (onOpenFrozenUrl) onOpenFrozenUrl(url);
    else window.open(url, '_blank', 'noopener,noreferrer');
  };

  // 副本永远基于该页最新已保存版本：没版本就没有可另存的内容。
  const requestCopy = async (page: FrozenDoc) => {
    setNotice('');
    setCopyFor(null);
    try {
      const response = await fetch(versionsUrl(page.path), {
        headers: workspaceContext ? workspaceProjectHeaders(workspaceContext) : {},
      });
      if (!response.ok) throw new Error(String(response.status));
      const body = (await response.json()) as { versions?: ProjectFileVersion[] };
      const latest = [...(body.versions ?? [])].sort((a, b) => b.version - a.version)[0];
      if (!latest) {
        setNotice(text.copyNoVersion);
        return;
      }
      setCopyFor({ path: page.path, versionId: latest.id });
      setCopyDraft(copyName(page.path, latest.version));
    } catch {
      setNotice(text.copyFailed);
    }
  };

  const submitCopy = async () => {
    if (!copyFor) return;
    setCopyBusy(true);
    try {
      const outcome = await copyVersion(
        (init) => sendJson(`${versionsUrl(copyFor.path)}/${encodeURIComponent(copyFor.versionId)}/copy`, init),
        copyFor.path,
        copyDraft,
      );
      if (!outcome.ok) {
        setNotice(
          outcome.kind === 'conflict'
            ? text.copyConflict
            : outcome.kind === 'empty'
              ? text.copyNameRequired
              : `${text.copyFailed}${outcome.detail}`,
        );
        return;
      }
      setCopyFor(null);
      setNotice(text.copySuccess(outcome.path));
      if (onFileCopied) onFileCopied(outcome.path);
      else onOpenPage(outcome.path);
    } finally {
      setCopyBusy(false);
    }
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
  // 搜索把邻居藏起来时，上移下移会把页面挪到看不见的位置，只在全量列表里开放。
  const moveLocked = query.trim() !== '';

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
            <div
              className="oneprd-page-row"
              data-testid={`oneprd-page-${page.path}`}
              key={active ? `${page.path}#${pageNumber(page)}` : page.path}
            >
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
                  <button
                    type="button"
                    aria-label={text.moveUp}
                    disabled={moveLocked}
                    onClick={() => move(page, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={text.moveDown}
                    disabled={moveLocked}
                    onClick={() => move(page, 1)}
                  >
                    ↓
                  </button>
                  <button
                    type="button"
                    aria-label={text.copy}
                    data-testid={`oneprd-copy-${page.path}`}
                    disabled={copyBusy}
                    onClick={() => void requestCopy(page)}
                  >
                    ⧉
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
              {copyFor?.path === page.path ? (
                <form
                  className="oneprd-page-copy"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void submitCopy();
                  }}
                >
                  <input
                    aria-label={text.copyName}
                    data-testid="oneprd-copy-name"
                    value={copyDraft}
                    disabled={copyBusy}
                    onChange={(event) => setCopyDraft(event.target.value)}
                  />
                  <button type="submit" data-testid="oneprd-copy-submit" disabled={copyBusy}>
                    {text.copyAction}
                  </button>
                  <button type="button" disabled={copyBusy} onClick={() => setCopyFor(null)}>
                    {text.copyCancel}
                  </button>
                </form>
              ) : null}
            </div>
          ))}
        </div>
      ))}
    </section>
  );
}
