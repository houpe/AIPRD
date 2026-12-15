import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';

export type OneprdTab = 'rules' | 'doc' | 'flow' | 'history';

export function OneprdTabs({
  mode,
  active,
  view,
  count,
  onView,
}: {
  mode: 'preview' | 'source';
  active: boolean;
  view: OneprdTab;
  count: number;
  onView: (view: OneprdTab) => void;
}) {
  const text = oneprdEditorText(useI18n().locale);
  const views: Array<[OneprdTab, string]> = [
    ['rules', text.barPreview],
    ['history', text.barHistory],
  ];
  return (
    <div className="oneprd-tabbar" role="tablist" aria-label="View mode">
      {views.map(([id, label]) => {
        const selected = active ? view === id : mode === 'preview' && id === 'rules';
        return (
          <button
            key={id}
            type="button"
            role="tab"
            className={`oneprd-tabbar__tab od-tooltip${selected ? ' is-active' : ''}`}
            data-tooltip={label}
            data-tooltip-placement="bottom"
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
