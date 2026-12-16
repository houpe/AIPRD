import { Fragment, useState, type ReactNode } from 'react';
import { Icon } from '../components/Icon';

export type PreviewDocItem = {
  id: string;
  title: string;
  path?: string;
  actions?: ReactNode;
  outline?: ReactNode;
  active: boolean;
  onSelect: () => void;
};

export function PreviewDocsGroup({
  docs,
  label = '项目文档',
  emptyLabel = '暂无文档',
  children,
}: {
  docs: PreviewDocItem[];
  label?: string;
  emptyLabel?: string;
  children?: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <div className="pv-group" data-testid="pv-group-docs">
      <div className="pv-group__head">
        <button
          type="button"
          className="pv-group__toggle"
          aria-expanded={!collapsed}
          onClick={() => setCollapsed(!collapsed)}
        >
          <Icon name={collapsed ? 'chevron-right' : 'chevron-down'} size={13} />
          <span className="pv-group__name">{label}</span>
          <span className="pv-group__count">{docs.length}</span>
        </button>
      </div>
      {collapsed ? null : (
        <div className="pv-group__children">
          {docs.length === 0 && !children ? (
            <p className="pv-count">{emptyLabel}</p>
          ) : (
            docs.map((item) => (
              <Fragment key={item.id}>
              <div className="pv-doc-row">
                <button
                  type="button"
                  className={`pv-nav-item od-tooltip${item.active ? ' is-active' : ''}`}
                  aria-current={item.active ? 'page' : undefined}
                  title={item.path || item.title}
                  data-tooltip={item.path || item.title}
                  data-tooltip-placement="right"
                  onClick={item.onSelect}
                >
                  <Icon name="file-text" size={16} />
                  <span className="pv-nav-item__name">{item.title}</span>
                </button>
                {item.actions}
              </div>
              {item.active && item.outline}
              </Fragment>
            ))
          )}
          {children}
        </div>
      )}
    </div>
  );
}
