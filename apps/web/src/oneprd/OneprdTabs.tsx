import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';

export type OneprdTab = 'rules' | 'doc' | 'flow' | 'history';

/**
 * 预览区顶部的五个文字入口，同一组横向滚动：预览 / 需求标注 ③ / PRD 文档 /
 * 流程图 / 版本历史。点文字就够，不用找图标；只有当前一项选中。
 */
export function OneprdTabs({
  mode,
  active,
  view,
  count,
  onMode,
  onView,
}: {
  mode: 'preview' | 'source';
  active: boolean;
  view: OneprdTab;
  count: number;
  sourceDisabled?: boolean;
  sourceLabel: string;
  /** 源码不可用时的悬浮说明（只读访客）。 */
  sourceTitle?: string;
  onMode: (mode: 'preview' | 'source') => void;
  onView: (view: OneprdTab) => void;
}) {
  const text = oneprdEditorText(useI18n().locale);
  const views: Array<[OneprdTab, string]> = [
    ['rules', text.barRules],
    ['doc', text.barDoc],
    ['flow', text.barFlow],
    ['history', text.barHistory],
  ];
  return (
    <div className="oneprd-tabbar" role="tablist" aria-label="View mode">
      <button
        type="button"
        role="tab"
        className={`oneprd-tabbar__tab${!active && mode === 'preview' ? ' is-active' : ''}`}
        aria-label={text.barPreview}
        title={text.barPreview}
        aria-selected={!active && mode === 'preview'}
        onClick={() => onMode('preview')}
      >
        {text.barPreview}
      </button>
      {views.map(([id, label]) => {
        const selected = active && view === id;
        return (
          <button
            key={id}
            type="button"
            role="tab"
            className={`oneprd-tabbar__tab${selected ? ' is-active' : ''}`}
            aria-selected={selected}
            aria-pressed={selected}
            onClick={() => onView(id)}
          >
            {label}
            {id === 'rules' && count > 0 ? <span className="oneprd-tabbar__count">{count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
