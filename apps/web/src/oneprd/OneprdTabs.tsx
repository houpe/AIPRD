import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';

export type OneprdTab = 'rules' | 'doc' | 'flow' | 'history' | 'design';

export function OneprdTabs({
  mode,
  active,
  view,
  count,
  canDesign,
  onView,
}: {
  mode: 'preview' | 'source';
  active: boolean;
  view: OneprdTab;
  count: number;
  canDesign?: boolean;
  onView: (view: OneprdTab) => void;
}) {
  const { locale } = useI18n();
  const text = oneprdEditorText(locale);
  const views: Array<[OneprdTab, string]> = [
    ['rules', text.barPreview],
    ['history', text.barHistory],
  ];
  if (canDesign) views.splice(1, 0, ['design', locale.startsWith('zh') ? '设计稿' : 'Design']);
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
