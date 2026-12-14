import { ChevronDown, ChevronUp, FolderOpen, History, Plus, RotateCcw, Share2 } from 'lucide-react';
import { useState } from 'react';
import type { DesignItem } from './types';
import { formatTime, summarize } from './studio-core';
import {
  addFolder,
  assignFolder,
  createIteration,
  groupPages,
  type Iteration,
  movePage,
  type PageMeta,
  parseIssues,
  sortPages,
} from './studio-library';

type Props = {
  docs: DesignItem[];
  meta: PageMeta;
  iterations: Iteration[];
  activeId: string | null;
  frozen: { it: Iteration; index: number } | null;
  frozenMissing: boolean;
  onMeta: (next: PageMeta) => void;
  onOpen: (item: DesignItem) => void;
  onNewPage: () => void;
  onSaveSample: () => void;
  onDuplicate: () => void;
  onIterations: (next: Iteration[]) => void;
  onViewIteration: (it: Iteration) => void;
  onFrozenPage: (index: number) => void;
  onExitFrozen: () => void;
  onShareIteration: (it: Iteration) => void;
};

export function StudioLibraryPanel(props: Props) {
  const { docs, meta, iterations, activeId, frozen, frozenMissing, onMeta } = props;
  const [query, setQuery] = useState('');
  const [folderName, setFolderName] = useState('');
  const [adding, setAdding] = useState(false);
  const [creating, setCreating] = useState(false);
  const [iterName, setIterName] = useState('');
  const [iterPick, setIterPick] = useState<string[]>([]);
  const [iterIssues, setIterIssues] = useState('');

  const groups = groupPages(docs, meta, query);
  const allIds = docs.map((d) => d.id);
  const issueCount = iterIssues ? parseIssues(iterIssues).length : 0;

  function submitFolder() {
    if (!folderName.trim()) return;
    onMeta(addFolder(meta, folderName, `folder-${Date.now()}`));
    setFolderName('');
    setAdding(false);
  }

  function submitIteration() {
    // 冻结顺序跟随目录里看到的排序，不是勾选顺序。
    const picked = sortPages(docs, meta)
      .filter((d) => iterPick.includes(d.id))
      .map((d) => ({ id: d.id, title: d.title, version: d.count }));
    const next = createIteration(
      { meta, iterations },
      {
        id: `iter-${Date.now()}`,
        at: Date.now(),
        name: iterName.trim(),
        pages: picked,
        issues: parseIssues(iterIssues),
      },
    );
    if (next.iterations === iterations) return;
    props.onIterations(next.iterations);
    setCreating(false);
    setIterName('');
    setIterPick([]);
    setIterIssues('');
  }

  return (
    <div className="studio-pages">
      {frozen && (
        <div className="studio-frozen">
          <div className="studio-frozen-head">
            <History size={13} />
            <span>回看「{frozen.it.name}」· 只读</span>
            <button type="button" className="studio-link" onClick={props.onExitFrozen}>
              退出回看
            </button>
          </div>
          <div className="studio-frozen-pages">
            {frozen.it.pages.map((p, index) => (
              <button
                type="button"
                key={p.id}
                className={`studio-chip${index === frozen.index ? ' is-on' : ''}`}
                onClick={() => props.onFrozenPage(index)}
              >
                {p.title} v{p.version}
              </button>
            ))}
          </div>
          {frozenMissing && (
            <p className="studio-note">
              该页冻结版本读取失败，画布暂时回落示例；可退出回看后重开。
            </p>
          )}
          {frozen.it.issues.length > 0 && (
            <ul className="studio-frozen-issues">
              {frozen.it.issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      <div className="studio-pages-tools">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索页面"
          aria-label="搜索页面"
        />
        <div className="studio-pages-buttons">
          <button type="button" className="studio-ghost" onClick={props.onNewPage}>
            <Plus size={13} /> 新页面
          </button>
          <button type="button" className="studio-ghost" onClick={() => setAdding((v) => !v)}>
            <FolderOpen size={13} /> 文件夹
          </button>
        </div>
        {adding && (
          <div className="studio-inline-form">
            <input
              value={folderName}
              onChange={(e) => setFolderName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && submitFolder()}
              placeholder="文件夹名称"
              aria-label="文件夹名称"
              // biome-ignore lint/a11y/noAutofocus: 新建输入即用
              autoFocus
            />
            <button type="button" className="studio-primary" onClick={submitFolder}>
              建立
            </button>
          </div>
        )}
        <div className="studio-pages-buttons">
          {activeId || frozen ? (
            <button
              type="button"
              className="studio-link"
              onClick={props.onDuplicate}
              disabled={frozenMissing}
            >
              当前页另存为新页面
            </button>
          ) : (
            <button type="button" className="studio-link" onClick={props.onSaveSample}>
              保存示例为新页面
            </button>
          )}
        </div>
      </div>

      <div className="studio-pages-scroll">
        {groups.map((group) => (
          <section key={group.folder?.id ?? 'loose'} className="studio-group">
            <header className="studio-group-head">
              <span>{group.folder?.name ?? '未归类'}</span>
              <em>{group.pages.length}</em>
            </header>
            {group.pages.map((page) => (
              <div
                key={page.id}
                className={`studio-page-row${activeId === page.id ? ' is-on' : ''}`}
              >
                <button
                  type="button"
                  className="studio-page-open"
                  onClick={() => props.onOpen(page)}
                >
                  <span className="studio-page-name">{page.title}</span>
                  <span className="studio-page-meta">
                    {formatTime(page.at)} · v{page.count}
                  </span>
                </button>
                <div className="studio-page-ops">
                  <button
                    type="button"
                    className="studio-icon-btn"
                    title="上移"
                    onClick={() => onMeta(movePage(meta, allIds, page.id, -1))}
                  >
                    <ChevronUp size={13} />
                  </button>
                  <button
                    type="button"
                    className="studio-icon-btn"
                    title="下移"
                    onClick={() => onMeta(movePage(meta, allIds, page.id, 1))}
                  >
                    <ChevronDown size={13} />
                  </button>
                  <select
                    className="studio-folder-select"
                    value={meta.folderOf[page.id] ?? ''}
                    aria-label={`归类 ${page.title}`}
                    onChange={(e) => onMeta(assignFolder(meta, page.id, e.target.value || null))}
                  >
                    <option value="">未归类</option>
                    {meta.folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ))}
          </section>
        ))}
        {docs.length === 0 && (
          <p className="studio-pop-empty">还没有页面。保存示例或发送需求即可生成第一页。</p>
        )}
      </div>

      <div className="studio-iterations">
        <header className="studio-group-head">
          <span>迭代</span>
          <button type="button" className="studio-link" onClick={() => setCreating((v) => !v)}>
            <RotateCcw size={12} /> 冻结新迭代
          </button>
        </header>
        {creating && (
          <div className="studio-iter-form">
            <input
              value={iterName}
              onChange={(e) => setIterName(e.target.value)}
              placeholder="迭代名称，如 一期验收"
              aria-label="迭代名称"
            />
            <div className="studio-iter-picks">
              {docs.map((d) => (
                <label key={d.id} className="studio-check">
                  <input
                    type="checkbox"
                    checked={iterPick.includes(d.id)}
                    onChange={(e) =>
                      setIterPick((prev) =>
                        e.target.checked ? [...prev, d.id] : prev.filter((id) => id !== d.id),
                      )
                    }
                  />
                  <span>
                    {d.title} v{d.count}
                  </span>
                </label>
              ))}
            </div>
            <textarea
              value={iterIssues}
              onChange={(e) => setIterIssues(e.target.value)}
              rows={3}
              placeholder="粘贴 ONES 需求，一行一条"
              aria-label="ONES 需求"
            />
            <div className="studio-iter-foot">
              <span className="studio-model">{issueCount} 条需求</span>
              <button
                type="button"
                className="studio-primary"
                disabled={!iterName.trim() || iterPick.length === 0}
                onClick={submitIteration}
              >
                冻结为迭代
              </button>
            </div>
          </div>
        )}
        <ul className="studio-iter-list">
          {iterations.map((it) => (
            <li key={it.id}>
              <button
                type="button"
                className="studio-iter-open"
                onClick={() => props.onViewIteration(it)}
              >
                <span className="studio-page-name">{it.name}</span>
                <span className="studio-page-meta">
                  {formatTime(it.at)} · {it.pages.length} 页 · {it.issues.length} 条需求
                </span>
                {it.pages.length > 0 && (
                  <span className="studio-page-meta">
                    {summarize(it.pages.map((p) => `${p.title} v${p.version}`).join('、'), 40)}
                  </span>
                )}
              </button>
              <button
                type="button"
                className="studio-icon-btn"
                title="分享该迭代"
                onClick={() => props.onShareIteration(it)}
              >
                <Share2 size={13} />
              </button>
            </li>
          ))}
          {iterations.length === 0 && <li className="studio-pop-empty">尚未冻结迭代。</li>}
        </ul>
      </div>
    </div>
  );
}
