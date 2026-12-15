// 标注层：角标与未命中重绑提示叠在原型上；需求清单是停靠侧栏，和原型并排而不是盖住它。
import { AlertTriangle, Info, X } from 'lucide-react';
import { useEffect, useRef, type ReactElement } from 'react';
import { PRD_CHAPTERS, type StudioRule, type ProjectPrd } from '@open-design/contracts/studio';
import { renderMarkdown } from '../runtime/markdown';
import type { OneprdRect } from './bridge';
import { workflowText } from './locale';

import { useI18n } from '../i18n';
import type { Locale } from '../i18n/types';
import type { RuleBadge } from './editor-model';
import styles from './AnnotationOverlay.module.css';

export interface AnnotationOverlayProps {
  rules?: StudioRule[];
  badges: RuleBadge[];
  missing: StudioRule[];
  deferred?: StudioRule[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onRebind: (rule: StudioRule) => void;
}

export interface RuleDockProps {
  prd?: ProjectPrd | null;
  rects?: OneprdRect[] | null;
  onState?: (anchor: string, state: string) => void;
  onEdit?: (rule: StudioRule) => void;
  rules: StudioRule[];
  selected: string;
  onSelect: (id: string | null) => void;
  onLocate: (rule: StudioRule) => void;
  onDoc: (rule: StudioRule) => void;
  onFlow: (rule: StudioRule) => void;
  onRebind: (rule: StudioRule) => void;
}

interface OverlayText {
  listTitle: string;
  count: string;
  closeList: string;
  locate: string;
  doc: string;
  flow: string;
  rebind: string;
  unbound: string;
  missingHint: string;
  deferredHint: string;
  ruleBadge: string;
  ruleShort: string;
  unnamed: string;
  noDetail: string;
  acceptance: string;
  pendingAcceptance: string;
  statusDraft: string;
  statusConfirmed: string;
  statusQuestion: string;
}

const ZH_CN: OverlayText = {
  listTitle: '需求清单',
  count: '{count} 条',
  closeList: '关闭需求清单',
  locate: '定位原型',
  doc: 'PRD',
  flow: '流程',
  rebind: '重绑',
  unbound: '待关联',
  missingHint: '{count} 条规则未在原型中找到锚点',
  deferredHint: '{count} 条规则在当前视图未显示，打开对应弹窗后可定位',
  ruleBadge: '规则 {number}',
  ruleShort: '规则{number}',
  unnamed: '未命名规则',
  noDetail: '尚未填写条件与结果',
  acceptance: '验收：',
  pendingAcceptance: '待确认',
  statusDraft: '草稿',
  statusConfirmed: '已确认',
  statusQuestion: '待确认',
};

const ZH_TW: OverlayText = {
  listTitle: '需求清單',
  count: '{count} 條',
  closeList: '關閉需求清單',
  locate: '定位原型',
  doc: 'PRD',
  flow: '流程',
  rebind: '重綁',
  unbound: '待關聯',
  missingHint: '{count} 條規則未在原型中找到錨點',
  deferredHint: '{count} 條規則在目前檢視未顯示，開啟對應彈窗後可定位',
  ruleBadge: '規則 {number}',
  ruleShort: '規則{number}',
  unnamed: '未命名規則',
  noDetail: '尚未填寫條件與結果',
  acceptance: '驗收：',
  pendingAcceptance: '待確認',
  statusDraft: '草稿',
  statusConfirmed: '已確認',
  statusQuestion: '待確認',
};

const EN: OverlayText = {
  listTitle: 'Requirement list',
  count: '{count} items',
  closeList: 'Close requirement list',
  locate: 'Locate in prototype',
  doc: 'PRD',
  flow: 'Flow',
  rebind: 'Rebind',
  unbound: 'Unlinked',
  missingHint: '{count} rules have no anchor in the prototype',
  deferredHint: '{count} rules are not in this view — open the matching dialog to locate',
  ruleBadge: 'Rule {number}',
  ruleShort: 'Rule {number}',
  unnamed: 'Untitled rule',
  noDetail: 'No conditions or result yet',
  acceptance: 'Acceptance: ',
  pendingAcceptance: 'Pending',
  statusDraft: 'Draft',
  statusConfirmed: 'Confirmed',
  statusQuestion: 'Question',
};

function overlayText(locale: Locale): OverlayText {
  if (locale === 'zh-CN') return ZH_CN;
  if (locale === 'zh-TW') return ZH_TW;
  return EN;
}

function fill(template: string, value: number): string {
  return template.replace('{count}', String(value)).replace('{number}', String(value));
}

function focusBadge(ruleId: string) {
  document.querySelector<HTMLButtonElement>(`[data-oneprd-badge="${ruleId}"]`)?.focus();
}

export function AnnotationOverlay({
  rules,
  badges,
  missing,
  deferred = [],
  selected,
  onSelect,
  onRebind,
}: AnnotationOverlayProps): ReactElement {
  const text = overlayText(useI18n().locale);
  return (
    <div className={styles.overlay}>
      {badges.map((badge) => (
        <button
          key={badge.ruleId}
          type="button"
          data-oneprd-badge={badge.ruleId}
          data-category={rules?.find(rule => rule.id === badge.ruleId)?.category ?? 'business'}
          className={badge.ruleId === selected ? `${styles.badge} ${styles.badgeOn}` : styles.badge}
          style={{ left: badge.x, top: badge.y }}
          aria-label={fill(text.ruleBadge, badge.number)}
          onClick={() => onSelect(badge.ruleId)}
        >
          {badge.number}
        </button>
      ))}
      {missing.length > 0 || deferred.length > 0 ? (
        <div className={styles.notices}>
          {missing.length > 0 ? (
            <div className={styles.missing}>
              <AlertTriangle size={12} /> {fill(text.missingHint, missing.length)}
              {missing.slice(0, 3).map((rule) => (
                <button
                  key={rule.id}
                  type="button"
                  className={styles.chipLink}
                  onClick={() => onRebind(rule)}
                >
                  {fill(text.ruleShort, rule.number)}
                </button>
              ))}
            </div>
          ) : null}
          {deferred.length > 0 ? (
            <div className={styles.deferred}>
              <Info size={12} /> {fill(text.deferredHint, deferred.length)}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function RuleDock({
  prd,
  rects,
  onEdit,
  onState,
  rules,
  selected,
  onSelect,
  onLocate,
  onDoc,
  onFlow,
  onRebind,
}: RuleDockProps): ReactElement | null {
  const { locale } = useI18n();
  const text = overlayText(locale);
  const copy = workflowText(locale);
  const zh = locale.startsWith('zh');
  const active = rules.find((rule) => rule.id === selected);
  const selectedRef = useRef(selected);
  selectedRef.current = selected;

  useEffect(() => {
    document.getElementById(`oneprd-overlay-${selected}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      const focusId = selectedRef.current;
      onSelect(null);
      focusBadge(focusId);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onSelect]);

  if (!active && selected) return null;

  function closeList() {
    const focusId = selected;
    onSelect(null);
    focusBadge(focusId);
  }

  return (
    <aside className={styles.panel} data-oneprd-dock="" aria-label={text.listTitle}>
      <header className={styles.panelHead}>
        <strong>{text.listTitle}</strong>
        <span className={styles.chip}>{fill(text.count, rules.length)}</span>
        <button
          type="button"
          className={styles.icon}
          aria-label={text.closeList}
          onClick={closeList}
        >
          <X size={14} />
        </button>
      </header>
      <div className={styles.panelList}>
        {prd && PRD_CHAPTERS.map(key => prd[key]?.trim() ? <details key={key}>
          <summary>{copy.labels[key]}</summary>
          <div className="oneprd-markdown">{renderMarkdown(prd[key]!)}</div>
        </details> : null)}
        {!rules.length && <p>{zh ? '暂无匹配的需求标注' : 'No matching requirements'}</p>}
        {rules.map((rule) => (
          <article
            key={rule.id}
            id={`oneprd-overlay-${rule.id}`}
            className={rule.id === active?.id ? `${styles.req} ${styles.reqOn}` : styles.req}
            data-selected={rule.id === active?.id ? 'true' : undefined}
            onClick={() => onSelect(rule.id)}
          >
            <header>
              <span className={styles.num}>{rule.number}</span>
              <strong>{rule.title || text.unnamed}</strong>
              <span
              className={`${styles.status} ${
                rule.status === 'confirmed'
                  ? styles.confirmed
                  : rule.status === 'question'
                    ? styles.question
                    : styles.draft
              }`}
            >
                {rule.status === 'confirmed'
                  ? text.statusConfirmed
                  : rule.status === 'question'
                    ? text.statusQuestion
                    : text.statusDraft}
              </span>
            </header>
            <div className="oneprd-markdown">{renderMarkdown(rule.detail || text.noDetail)}</div>
            {rects?.find(rect => rect.anchor === rule.anchor && rect.count === 1)?.states?.map(state =>
              <button className="oneprd-button" type="button" key={state} onClick={() => onState?.(rule.anchor, state)}>{state}</button>)}
            <p className={styles.muted}>
              {text.acceptance}
              {rule.acceptance || text.pendingAcceptance}
            </p>
            {rule.anchor ? <code className={styles.anchor}>{rule.anchor}</code> : null}
            <footer>
              {onEdit && <button type="button" onClick={(event) => { event.stopPropagation(); onEdit(rule); }}>{zh ? '编辑' : 'Edit'}</button>}
              {rule.anchor ? (
                <button
                  type="button"
                  onClick={(event) => {
                    event.stopPropagation();
                    onLocate(rule);
                  }}
                >
                  {text.locate}
                </button>
              ) : (
                <span className={styles.chip}>{text.unbound}</span>
              )}
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onDoc(rule);
                }}
              >
                {text.doc}
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onFlow(rule);
                }}
              >
                {text.flow}
              </button>
              <button
                type="button"
                onClick={(event) => {
                  event.stopPropagation();
                  onRebind(rule);
                }}
              >
                {text.rebind}
              </button>
            </footer>
          </article>
        ))}
      </div>
    </aside>
  );
}
