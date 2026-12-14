import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../i18n';
import { useWorkspaceContext } from '../collab/useWorkspaceContext';
import { workspaceProjectHeaders } from '../collab/workspace-identity';
import { prdDeliveryText } from './PrdDelivery.i18n';
import './PrdDelivery.css';

export interface PrdDeliveryProps {
  projectId: string;
  /** The file being viewed; its saved version is what "current page" means. */
  path: string;
  /** The saved version being viewed; null means the file has unsaved edits. */
  versionId: string | null;
}

type DeliveryPage = { path: string; versionId: string; title: string };
type DeliverySummary = {
  id: string;
  name: string;
  createdAt: number;
  pageCount: number;
  pages: DeliveryPage[];
};
type PageRow = { path: string; versionId: string };
type VersionRow = { id: string; version: number };
type ProjectFile = { name: string; path?: string; kind: string };
type DeliveryDetail = {
  issues: string[];
  pages: { path: string; versionId: string; title: string }[];
};

// The daemon drops lines past 50 when freezing; the panel blocks first so
// nothing is lost without the author knowing.
const ISSUE_LIMIT = 50;

const filePathOf = (file: ProjectFile) => file.path ?? file.name;
const pathSegments = (filePath: string) => filePath.split('/').map(encodeURIComponent).join('/');
const issueLines = (notes: string) =>
  notes
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
const isHttpsDestination = (url: string): boolean => {
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === 'https:' && parsed.hostname.length > 0;
  } catch {
    return false;
  }
};
const latestId = (rows: VersionRow[]) =>
  [...rows].sort((left, right) => right.version - left.version)[0]?.id ?? '';
const stemOf = (filePath: string) =>
  filePath.split('/').pop()?.replace(/\.html?$/iu, '') || 'delivery';

async function readError(response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as
    | { error?: { message?: string } }
    | null;
  return body?.error?.message ?? `HTTP ${response.status}`;
}

function saveBlob(blob: Blob, filename: string): void {
  if (typeof URL.createObjectURL !== 'function') return;
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = filename;
  anchor.click();
  URL.revokeObjectURL(href);
}

export function PrdDelivery({ projectId, path: currentPath, versionId }: PrdDeliveryProps) {
  const text = prdDeliveryText(useI18n().locale);
  const workspaceContext = useWorkspaceContext().context;
  const base = `/api/projects/${encodeURIComponent(projectId)}/oneprd`;

  const [deliveries, setDeliveries] = useState<DeliverySummary[]>([]);
  const [files, setFiles] = useState<string[]>([]);
  const [rows, setRows] = useState<PageRow[]>([]);
  const [versions, setVersions] = useState<Record<string, VersionRow[]>>({});
  const [freezing, setFreezing] = useState(false);
  const [freezeName, setFreezeName] = useState('');
  const [notes, setNotes] = useState('');
  const [selected, setSelected] = useState<DeliverySummary | null>(null);
  const [detail, setDetail] = useState<{ for: string; body: DeliveryDetail } | null>(null);
  const [destination, setDestination] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [publishedUrl, setPublishedUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const request = useCallback(async (url: string, init?: RequestInit) => {
    const headers = {
      ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(workspaceContext ? workspaceProjectHeaders(workspaceContext) : {}),
    };
    const response = await fetch(url, { ...init, headers });
    if (!response.ok) throw new Error(await readError(response));
    return response;
  }, [workspaceContext]);

  const loadDeliveries = useCallback(async () => {
    const response = await request(`${base}/deliveries`);
    const body = (await response.json()) as { deliveries: DeliverySummary[] };
    setDeliveries(body.deliveries);
  }, [base, request]);

  const loadVersions = useCallback(async (filePath: string) => {
    // Version routes match the raw path, so only the segments are escaped; a
    // whole-path encodeURIComponent would turn `pages/a.html` into one segment.
    const response = await request(
      `/api/projects/${encodeURIComponent(projectId)}/files/${pathSegments(filePath)}/versions`,
    );
    const body = (await response.json()) as { versions: VersionRow[] };
    setVersions((previous) => ({ ...previous, [filePath]: body.versions }));
    return body.versions;
  }, [projectId, request]);

  const detailSeq = useRef(0);
  const openDelivery = useCallback(async (summary: DeliverySummary) => {
    setSelected(summary);
    setDetail(null);
    setPublishedUrl('');
    setConfirmed(false);
    const seq = ++detailSeq.current;
    try {
      const response = await request(`${base}/deliveries/${encodeURIComponent(summary.id)}`);
      const body = (await response.json()) as Partial<DeliveryDetail>;
      if (seq !== detailSeq.current) return;
      const pages = Array.isArray(body.pages) ? body.pages : [];
      setDetail({
        for: summary.id,
        body: { issues: Array.isArray(body.issues) ? body.issues : [], pages },
      });
      // A page's version label is its saved version number, not the internal id.
      await Promise.allSettled(pages.map((page) => loadVersions(page.path)));
    } catch (failure) {
      if (seq === detailSeq.current) setError((failure as Error).message);
    }
  }, [base, loadVersions, request]);

  // A different file or version is a different delivery target: nothing picked
  // for the previous one may carry over.
  useEffect(() => {
    setRows([]);
    setFreezing(false);
    setFreezeName('');
    setNotes('');
    setSelected(null);
    setDetail(null);
    setDestination('');
    setConfirmed(false);
    setPublishedUrl('');
    setError('');
    void loadDeliveries().catch((failure: Error) => setError(failure.message));
  }, [loadDeliveries, projectId, currentPath, versionId]);

  const openFreeze = async () => {
    if (freezing) {
      setFreezing(false);
      return;
    }
    setError('');
    setFreezing(true);
    setRows([{ path: currentPath, versionId: versionId ?? '' }]);
    try {
      const [saved, filesResponse] = await Promise.all([
        loadVersions(currentPath),
        request(`/api/projects/${encodeURIComponent(projectId)}/files`),
      ]);
      const body = (await filesResponse.json()) as { files: ProjectFile[] };
      setFiles(body.files.filter((file) => file.kind === 'html').map(filePathOf));
      const fallback = versionId || latestId(saved);
      setRows((previous) =>
        previous.map((row) =>
          row.path === currentPath ? { ...row, versionId: row.versionId || fallback } : row,
        ),
      );
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  const changeRowPath = async (index: number, nextPath: string) => {
    setError('');
    setRows((previous) =>
      previous.map((row, position) =>
        position === index ? { path: nextPath, versionId: '' } : row,
      ),
    );
    try {
      const saved = await loadVersions(nextPath);
      setRows((previous) =>
        previous.map((row, position) =>
          position === index && row.path === nextPath
            ? { ...row, versionId: row.versionId || latestId(saved) }
            : row,
        ),
      );
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  const addRow = async () => {
    const used = new Set(rows.map((row) => row.path));
    const nextPath = files.find((file) => !used.has(file)) ?? currentPath;
    setRows((previous) => [...previous, { path: nextPath, versionId: '' }]);
    try {
      const saved = await loadVersions(nextPath);
      setRows((previous) =>
        previous.map((row) =>
          row.path === nextPath && !row.versionId ? { ...row, versionId: latestId(saved) } : row,
        ),
      );
    } catch (failure) {
      setError((failure as Error).message);
    }
  };

  const setRowVersion = (index: number, nextVersion: string) => {
    setRows((previous) =>
      previous.map((row, position) =>
        position === index ? { ...row, versionId: nextVersion } : row,
      ),
    );
  };

  const moveRow = (index: number, offset: number) => {
    setRows((previous) => {
      const target = index + offset;
      if (target < 0 || target >= previous.length) return previous;
      const next = [...previous];
      [next[index], next[target]] = [next[target]!, next[index]!];
      return next;
    });
  };

  const removeRow = (index: number) => {
    setRows((previous) => previous.filter((_row, position) => position !== index));
  };

  const exportZip = async () => {
    if (!versionId) return;
    setBusy(true);
    setError('');
    try {
      const response = await request(`${base}/export`, {
        method: 'POST',
        body: JSON.stringify({ path: currentPath, versionId }),
      });
      saveBlob(await response.blob(), `${stemOf(currentPath)}.zip`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const downloadReview = async () => {
    if (!versionId) return;
    setBusy(true);
    setError('');
    try {
      const query = new URLSearchParams({ path: currentPath, versionId });
      const response = await request(`${base}/review.html?${query}`);
      saveBlob(await response.blob(), `${stemOf(currentPath)}.review.html`);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const submitFreeze = async () => {
    if (rows.length === 0 || rows.some((row) => !row.path || !row.versionId)) return;
    const issues = issueLines(notes);
    if (issues.length > ISSUE_LIMIT) return;
    setBusy(true);
    setError('');
    try {
      const response = await request(`${base}/deliveries`, {
        method: 'POST',
        body: JSON.stringify({
          name: freezeName,
          issues,
          pages: rows.map((row) => ({ path: row.path, versionId: row.versionId })),
        }),
      });
      const created = (await response.json()) as DeliverySummary;
      setFreezing(false);
      setRows([]);
      await Promise.all([openDelivery(created), loadDeliveries()]);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const publish = async () => {
    if (!selected || !isHttpsDestination(destination) || !confirmed) return;
    setBusy(true);
    setError('');
    try {
      const response = await request(`${base}/deliveries/${encodeURIComponent(selected.id)}/publish`, {
        method: 'POST',
        body: JSON.stringify({ destination: destination.trim(), confirm: true }),
      });
      const body = (await response.json()) as { url: string };
      setPublishedUrl(body.url);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const reviewHref = selected
    ? `${base}/deliveries/${encodeURIComponent(selected.id)}/review.html`
    : '';
  const rowFiles = useMemo(
    () => (files.includes(currentPath) ? files : [currentPath, ...files]),
    [files, currentPath],
  );
  const issues = issueLines(notes);
  const tooManyIssues = issues.length > ISSUE_LIMIT;
  const destinationOk = isHttpsDestination(destination);
  const destinationHost = destinationOk ? new URL(destination.trim()).hostname : '';
  const versionLabel = (row: { path: string; versionId: string }) => {
    const saved = (versions[row.path] ?? []).find((entry) => entry.id === row.versionId);
    return saved ? `v${saved.version}` : row.versionId;
  };

  return (
    <section className="prd-delivery" aria-label={text.title}>
      <h3 className="prd-delivery__heading">{text.title}</h3>

      <div className="prd-delivery__row">
        <button type="button" onClick={() => void exportZip()} disabled={!versionId || busy}>
          {text.exportZip}
        </button>
        <button type="button" onClick={() => void downloadReview()} disabled={!versionId || busy}>
          {text.downloadReview}
        </button>
        {versionId ? null : <p className="prd-delivery__hint">{text.exportNeedsSave}</p>}
      </div>

      <div className="prd-delivery__row">
        <button type="button" onClick={() => void openFreeze()} disabled={busy}>
          {text.freezeTitle}
        </button>
      </div>

      {freezing ? (
        <div className="prd-delivery__panel">
          <label>
            {text.name}
            <input value={freezeName} onChange={(event) => setFreezeName(event.target.value)} />
          </label>
          <label>
            {text.reviewNotes}
            <textarea value={notes} onChange={(event) => setNotes(event.target.value)} />
          </label>
          {rows.map((row, index) => (
            <div className="prd-delivery__page" key={`${row.path}-${index}`}>
              <select
                aria-label={text.pageFile(index + 1)}
                value={row.path}
                onChange={(event) => void changeRowPath(index, event.target.value)}
              >
                {rowFiles.map((file) => (
                  <option key={file} value={file}>
                    {file}
                  </option>
                ))}
              </select>
              <select
                aria-label={text.pageVersion(index + 1)}
                value={row.versionId}
                onChange={(event) => setRowVersion(index, event.target.value)}
              >
                {row.versionId ? null : <option value="">—</option>}
                {(versions[row.path] ?? []).map((version) => (
                  <option key={version.id} value={version.id}>
                    v{version.version}
                  </option>
                ))}
              </select>
              <button
                type="button"
                aria-label={text.moveUp(index + 1)}
                onClick={() => moveRow(index, -1)}
                disabled={index === 0}
              >
                ↑
              </button>
              <button
                type="button"
                aria-label={text.moveDown(index + 1)}
                onClick={() => moveRow(index, 1)}
                disabled={index === rows.length - 1}
              >
                ↓
              </button>
              <button
                type="button"
                aria-label={text.removePage(index + 1)}
                onClick={() => removeRow(index)}
                disabled={rows.length === 1}
              >
                ×
              </button>
            </div>
          ))}
          <div className="prd-delivery__row">
            <button type="button" onClick={() => void addRow()} disabled={busy}>
              {text.addPage}
            </button>
            <button
              type="button"
              onClick={() => void submitFreeze()}
              disabled={busy || tooManyIssues || rows.some((row) => !row.path || !row.versionId)}
            >
              {text.freeze}
            </button>
          </div>
          {tooManyIssues ? (
            <p className="prd-delivery__hint">{text.issueLimit(ISSUE_LIMIT)}</p>
          ) : null}
        </div>
      ) : null}

      <div>
        <p className="prd-delivery__label">{text.deliveries}</p>
        {deliveries.length === 0 ? (
          <p className="prd-delivery__hint">{text.empty}</p>
        ) : (
          <ul className="prd-delivery__list">
            {deliveries.map((delivery) => (
              <li key={delivery.id}>
                <button
                  type="button"
                  className="prd-delivery__item"
                  aria-current={selected?.id === delivery.id}
                  onClick={() => void openDelivery(delivery)}
                >
                  {delivery.name}
                  <span className="prd-delivery__hint"> · {delivery.pageCount}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      {selected ? (
        <div className="prd-delivery__panel">
          <a href={reviewHref} target="_blank" rel="noreferrer">
            {text.review}
          </a>

          {detail && detail.for === selected.id ? (
            <div className="prd-delivery__scope" aria-label={text.scopeLabel}>
              <p className="prd-delivery__label">{text.issuesLabel}</p>
              {detail.body.issues.length === 0 ? (
                <p className="prd-delivery__hint">{text.noIssues}</p>
              ) : (
                <ul className="prd-delivery__issues">
                  {detail.body.issues.map((issue, index) => (
                    <li key={`${index}-${issue}`}>{issue}</li>
                  ))}
                </ul>
              )}
              <p className="prd-delivery__label">{text.scopeLabel}</p>
              <ul className="prd-delivery__list">
                {detail.body.pages.map((page) => (
                  <li className="prd-delivery__item" key={`${page.path}-${page.versionId}`}>
                    <span>{page.title}</span>
                    <span className="prd-delivery__hint">{page.path}</span>
                    <span className="prd-delivery__hint">{versionLabel(page)}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <p className="prd-delivery__label">{text.publishTitle}</p>
          <label>
            {text.destination}
            <input
              value={destination}
              inputMode="url"
              onChange={(event) => {
                // A new destination is a new publish target: confirm again.
                setDestination(event.target.value);
                setConfirmed(false);
              }}
            />
          </label>
          {destination.trim() && !destinationOk ? (
            <p className="prd-delivery__hint">{text.httpsOnly}</p>
          ) : null}
          {destinationHost ? (
            <p className="prd-delivery__hint">
              {text.hostLabel} <strong>{destinationHost}</strong>
            </p>
          ) : null}
          <label className="prd-delivery__check">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            {text.confirm}
          </label>
          <button
            type="button"
            onClick={() => void publish()}
            disabled={busy || !confirmed || !destinationOk}
          >
            {text.publishAction}
          </button>
          <output role="status">{publishedUrl}</output>
        </div>
      ) : null}

      {error ? (
        <p role="alert" className="prd-delivery__alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
