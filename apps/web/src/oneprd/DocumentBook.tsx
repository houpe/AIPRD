import { useState, type ReactNode } from 'react';
import type { ProjectPrd } from '@open-design/contracts/studio';
import { Icon } from '../components/Icon';
import { useI18n } from '../i18n';
import { LinkedDoc, useLinkedDocs } from './LinkedDoc';
import { PreviewDocsGroup } from './PreviewDocsGroup';
import type { Target } from './PrototypePane';

type Page = { path: string; title: string; prd?: ProjectPrd | null };
type Document = { path: string; title: string };
type Choice = { kind: 'basic' } | { kind: 'page'; page: string; orphan?: boolean };

export function DocumentBook({ projectId, pages, viewerOnly, children, revision, flushPending, reload,
  projectName, onBack, onReload, onSend, markdownFiles = [], onOpenDocument, onCreateDocument, onFlow }: {
  reload?: number;
  onSend?: (prompt: string, draft: boolean) => Promise<boolean>;
  flushPending?: () => Promise<boolean>;
  revision: number;
  projectId: string;
  pages: Page[];
  markdownFiles?: Document[];
  onOpenDocument?: (path: string) => void;
  onCreateDocument?: () => void;
  onFlow?: () => void;
  viewerOnly?: boolean;
  projectName?: string;
  onBack?: () => void;
  onReload?: () => void;
  children: (path: string, locate: (target: Target) => void, openNav?: () => void) => ReactNode;
}) {
  const { locale } = useI18n();
  const zh = locale.startsWith('zh');
  const linked = useLinkedDocs(projectId, viewerOnly, reload);
  const [choice, setChoice] = useState<Choice>({ kind: 'basic' });
  const [nav, setNav] = useState(true);
  const [pagesOpen, setPagesOpen] = useState(true);
  const linkedPaths = new Set(pages.map(item => item.path));
  const orphans = (linked.articles ?? []).filter(item => !linkedPaths.has(item.page));
  const activeBasic = choice.kind === 'basic';

  function updateChoice(next: Choice) {
    setChoice(next);
  }

  async function choose(next: Choice) {
    if (linked.articles !== undefined && !await linked.flush()) return;
    if (!linked.loading && flushPending && !await flushPending()) return;
    updateChoice(next);
  }

  function locate(target: Target) {
    if (!target.path) return;
    void choose({ kind: 'page', page: target.path });
  }

  function pageRow(entry: Page) {
    const active = choice.kind === 'page' && choice.page === entry.path && !choice.orphan;
    return <div className="pv-doc-row" key={entry.path}>
      <button type="button" className={`pv-nav-item od-tooltip${active ? ' is-active' : ''}`}
        aria-current={active ? 'page' : undefined} title={entry.path} data-tooltip={entry.path}
        data-tooltip-placement="right" onClick={() => void choose({ kind: 'page', page: entry.path })}>
        <Icon name="file-text" size={16} className="pv-icon--page" />
        <span className="pv-nav-item__name">{entry.title}</span>
      </button>
    </div>;
  }

  const selected = choice.kind === 'page' ? pages.find(item => item.path === choice.page) : undefined;
  const selectedArticle = choice.kind === 'page'
    ? linked.articles?.find(item => item.page === choice.page) : undefined;
  const orphan = choice.kind === 'page' && (!!choice.orphan || (!selected && !!selectedArticle));
  const chosen = choice.kind === 'page' && (selected || selectedArticle)
    ? { path: choice.page, title: selected?.title || selectedArticle?.title || choice.page, prd: selected?.prd ?? null }
    : null;
  const directory = zh ? '文档目录' : 'Documents';
  const openNav = nav ? undefined : () => setNav(true);
  return <div className="oneprd-book">
    {nav && <nav className="pv-tree" aria-label={directory}>
      <div className="oneprd-doc-nav-head">
        <strong>{zh ? '文档汇总' : 'Document summary'}</strong>
        {!viewerOnly && onCreateDocument && <button type="button" className="oneprd-icon od-tooltip"
          aria-label={zh ? '新建文档' : 'New document'} title={zh ? '新建文档' : 'New document'}
          onClick={onCreateDocument}><Icon name="plus" size={16} /></button>}
        <button type="button" className="oneprd-icon od-tooltip" aria-label={zh ? '收起文档目录' : 'Hide documents'}
          title={zh ? '收起文档目录' : 'Hide documents'} onClick={() => setNav(false)}>
          <Icon name="panel-left" size={16} />
        </button>
      </div>
      {markdownFiles.length > 0 && <div className="pv-group" data-testid="pv-group-markdown-docs">
        <div className="pv-group__head"><span className="pv-group__name">{zh ? 'Markdown 文档' : 'Markdown documents'}</span>
          <span className="pv-group__count">{markdownFiles.length}</span></div>
        <div className="pv-group__children">{markdownFiles.map(item => <div className="pv-doc-row" key={item.path}>
          <button type="button" className="pv-nav-item od-tooltip" title={item.path} data-tooltip={item.path}
            data-tooltip-placement="right" onClick={() => onOpenDocument?.(item.path)}>
            <Icon name="file-text" size={16} /><span className="pv-nav-item__name">{item.title}</span>
          </button>
        </div>)}</div>
      </div>}
      {onFlow && <PreviewDocsGroup label={zh ? '流程图' : 'Flow chart'} testId="pv-group-flow" docs={[{
        id: 'flow', title: zh ? '流程图' : 'Flow chart', icon: 'fork', active: false,
        onSelect: () => onFlow(),
      }]} />}
      <div className="pv-group oneprd-doc-basic" data-testid="pv-group-basic">
        <div className="pv-doc-row">
          <button type="button" className={`pv-nav-item${activeBasic ? ' is-active' : ''}`}
            aria-current={activeBasic ? 'page' : undefined} onClick={() => void choose({ kind: 'basic' })}>
            <Icon name="file-text" size={16} />
            <span className="pv-nav-item__name">{zh ? '基础信息' : 'Basics'}</span>
          </button>
        </div>
      </div>
      <div className="pv-group" data-testid="pv-group-page-docs">
        <div className="pv-group__head">
          <button type="button" className="pv-group__toggle" aria-expanded={pagesOpen}
            onClick={() => setPagesOpen(!pagesOpen)}>
            <Icon name={pagesOpen ? 'chevron-down' : 'chevron-right'} size={13} />
            <span className="pv-group__name">{zh ? '页面功能说明' : 'Page notes'}</span>
            <span className="pv-group__count">{pages.length}</span>
          </button>
        </div>
        {pagesOpen ? <div className="pv-group__children">
          {pages.map(pageRow)}
          {orphans.length > 0 ? <div className="oneprd-doc-orphans" aria-label={zh ? '已解绑页面' : 'Unlinked documents'}>
            <small>{zh ? '已解绑页面' : 'Unlinked'}</small>
            {orphans.map(item => {
              const active = choice.kind === 'page' && choice.page === item.page && orphan;
              return <div className="pv-doc-row" key={item.page}>
                <button type="button" className={`pv-nav-item od-tooltip${active ? ' is-active' : ''}`}
                  aria-current={active ? 'page' : undefined} title={item.page} data-tooltip={item.page}
                  data-tooltip-placement="right" onClick={() => void choose({ kind: 'page', page: item.page, orphan: true })}>
                  <Icon name="file" size={16} />
                  <span className="pv-nav-item__name">{item.title}</span>
                </button>
              </div>;
            })}
          </div> : null}
        </div> : null}
      </div>
    </nav>}
    <div className="oneprd-reading">
      {activeBasic ? children('', locate, openNav) : null}
      {choice.kind === 'page' && linked.loading ? <p role="status">{zh ? '正在加载页面文档…' : 'Loading page notes…'}</p> : null}
      {choice.kind === 'page' && !linked.loading && chosen ? <LinkedDoc
        key={chosen.path + (orphan ? ':orphan' : '')}
        projectId={projectId}
        page={chosen}
        orphan={orphan}
        notes={!!selected?.prd && !orphan}
        available={pages.map(item => ({ path: item.path, title: item.title }))}
        book={linked}
        projectName={projectName}
        onBack={onBack}
        onReload={onReload}
        onOpenNav={openNav}
        onSwitchPage={next => { if (next !== chosen.path) void choose({ kind: 'page', page: next }); }}
        onSend={onSend}
        onRelink={page => updateChoice({ kind: 'page', page })}
        onRemoved={() => updateChoice({ kind: 'basic' })}
      >{chosen ? children(chosen.path, locate) : null}</LinkedDoc> : null}
      {choice.kind === 'page' && !linked.loading && !chosen ? <p>{zh ? '页面已移除' : 'Page removed'}</p> : null}
    </div>
  </div>;
}
