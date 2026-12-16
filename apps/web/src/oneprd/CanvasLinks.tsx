import { useEffect, useId, useMemo, useState } from 'react';
import { appendResourceQuery } from '../collab/workspace-identity';
import { useProjectCollabContext } from '../collab/collab-context';
import { projectRawUrl, writeProjectTextFile } from '../providers/registry';
import type { OneprdRect } from './bridge';

type Link = { source: string; anchor: string; destination: string };
type Board = { page: { path: string }; left: number; top: number };
const linkFile = 'oneprd-canvas.json';

export function useCanvasLinks(projectId: string, query: string) {
  const { workspaceContext } = useProjectCollabContext();
  const url = appendResourceQuery(projectRawUrl(projectId, linkFile, workspaceContext), query);
  const [links, setLinks] = useState<Link[]>([]);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [points, setPoints] = useState<Record<string, OneprdRect[]>>({});
  const pins = useMemo(() => {
    const groups = new Map<string, string[]>();
    for (const link of links) {
      const list = groups.get(link.source) ?? [];
      list.push(link.anchor);
      groups.set(link.source, list);
    }
    return groups;
  }, [links]);
  useEffect(() => {
    const controller = new AbortController();
    setBusy(true);
    setError('');
    setLinks([]);
    setPoints({});
    void fetch(url, { cache: 'no-store', signal: controller.signal }).then(async response => {
      if (!response.ok && response.status !== 404) throw Error();
      const data = response.ok ? await response.json() : [];
      if (!Array.isArray(data) || data.some(item => typeof item?.source !== 'string' ||
        typeof item.destination !== 'string' || typeof item.anchor !== 'string')) throw Error();
      if (controller.signal.aborted) return;
      setLinks(data);
      setBusy(false);
    }).catch(() => { if (!controller.signal.aborted) setError('连线读取失败，请重新打开画布'); });
    return () => controller.abort();
  }, [url]);
  function measure(path: string, rects: OneprdRect[]) {
    setPoints(current => JSON.stringify(current[path]) === JSON.stringify(rects) ? current : { ...current, [path]: rects });
  }
  async function save(next: Link[]) {
    if (busy) return;
    setBusy(true);
    setError('');
    const saved = await writeProjectTextFile(projectId, linkFile, JSON.stringify(next), undefined, workspaceContext);
    if (saved) setLinks(next);
    else setError('连线保存失败，请重试');
    setBusy(false);
  }
  return { links, busy, error, points, measure, save, pins };
}

export function CanvasLinks({ state, boards, view, width, height, editable }: {
  state: ReturnType<typeof useCanvasLinks>;
  boards: Board[];
  view: { left: number; top: number; zoom: number };
  width: number;
  height: number;
  editable: boolean;
}) {
  const marker = useId();
  const { links, points, save, busy } = state;
  if (!links.length) return null;
  const index = new Map(boards.map(board => [board.page.path, board]));
  return <svg className="live-links" width="100%" height="100%">
    <defs><marker id={marker} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto">
      <path d="M0 0 L10 5 L0 10 L2 5Z" fill="currentColor" />
    </marker></defs>
    {links.map(link => {
      const source = index.get(link.source);
      const destination = index.get(link.destination);
      const rect = points[link.source]?.find(item => item.anchor === link.anchor);
      if (!source || !destination || !rect?.visible || rect.count !== 1) return null;
      const across = Math.abs(source.left - destination.left) >= width;
      const direction = across ? Math.sign(destination.left - source.left) : Math.sign(destination.top - source.top) || 1;
      const startX = rect.x + rect.width * (across ? (direction + 1) / 2 : 0.5);
      const startY = rect.y + rect.height * (across ? 0.5 : (direction + 1) / 2);
      if (startX < 0 || startY < 0 || startX > width || startY > height) return null;
      const fromX = view.left + (source.left + startX) * view.zoom;
      const fromY = view.top + (source.top + startY) * view.zoom;
      const toX = view.left + (destination.left + width * (across ? (1 - direction) / 2 : 0.5)) * view.zoom;
      const toY = view.top + (destination.top + height * (across ? 0.5 : (1 - direction) / 2)) * view.zoom;
      const bend = direction * Math.max(22, Math.abs(across ? toX - fromX : toY - fromY) * 0.52);
      const offsetX = across ? bend : 0;
      const offsetY = across ? 0 : bend;
      const curve = ['M', fromX, fromY, 'C', fromX + offsetX, fromY + offsetY, toX - offsetX, toY - offsetY, toX, toY].join(' ');
      const label = '删除连线 ' + link.source + ' → ' + link.destination;
      return <g key={JSON.stringify(link)}>
        <path d={curve} stroke="white" strokeWidth={5} />
        <path d={curve} stroke="currentColor" strokeWidth={2.5} markerEnd={'url(#' + marker + ')'} />
        <circle cx={fromX} cy={fromY} r={5} stroke="white" strokeWidth={2} fill="currentColor" />
        {editable && <foreignObject x={(fromX + toX) / 2 - 11} y={(fromY + toY) / 2 - 11} width={22} height={22}>
          <button type="button" title={label} aria-label={label} disabled={busy} onClick={() => void save(links.filter(item => item !== link))}>×</button>
        </foreignObject>}
      </g>;
    })}
  </svg>;
}
