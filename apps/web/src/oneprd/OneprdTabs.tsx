import { useI18n } from '../i18n';
import { Icon } from '../components/Icon';
import { oneprdEditorText } from './editor-i18n';

export type OneprdTab = 'rules' | 'doc' | 'flow' | 'history' | 'design';

export function OneprdTabs({
  mode,
  active,
  view,
  count,
  canDesign,
  onView,
  onShare,
}: {
  mode: 'preview' | 'source';
  active: boolean;
  view: OneprdTab;
  count: number;
  canDesign?: boolean;
  onView: (view: OneprdTab) => void;
  /** 传入即在工具条末尾显示「分享」：把当前页面最新版本分享到 AxureShare。 */
  onShare?: () => void;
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
      {onShare ? (
        <button
          type="button"
          className="oneprd-tabbar__tab od-tooltip"
          data-tooltip={locale.startsWith('zh') ? '把当前页面最新版本分享到 AxureShare' : 'Share the latest version to AxureShare'}
          data-tooltip-placement="bottom"
          data-testid="oneprd-share-button"
          onClick={onShare}
        >
          <Icon name="share" size={14} />
          {locale.startsWith('zh') ? '分享' : 'Share'}
        </button>
      ) : null}
    </div>
  );
}
