// 标注层：角标、未命中重绑提示、点角标才开的右侧需求清单。数据与联动全在宿主。
import { AlertTriangle, X } from 'lucide-react';
import { useEffect, useRef, type ReactElement } from 'react';
import type { StudioRule } from '@open-design/contracts/studio';

import { useI18n } from '../i18n';
import type { Locale } from '../i18n/types';
import type { RuleBadge } from './editor-model';
import styles from './AnnotationOverlay.module.css';

export interface AnnotationOverlayProps {
  rules: StudioRule[];
  badges: RuleBadge[];
  missing: StudioRule[];
  selected: string | null;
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

export function AnnotationOverlay({
  rules,
  badges,
  missing,
  selected,
  onSelect,
  onLocate,
  onDoc,
  onFlow,
  onRebind,
}: AnnotationOverlayProps): ReactElement {
  const text = overlayText(useI18n().locale);
  const badgeRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const active = selected ? rules.find((rule) => rule.id === selected) : undefined;

  useEffect(() => {
    if (!selected) return;
    document.getElementById(`oneprd-overlay-${selected}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [selected]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape' || !selected) return;
      // 先记下当前选中，收起后把焦点还给它的角标。
      const focusId = selected;
      onSelect(null);
      badgeRefs.current[focusId]?.focus();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selected, onSelect]);

  function closeList() {
    const focusId = selected;
    onSelect(null);
    if (focusId) badgeRefs.current[focusId]?.focus();
  }

  return (
    <div className={styles.overlay}>
      {badges.map((badge) => (
        <button
          key={badge.ruleId}
          type="button"
          ref={(el) => {
            badgeRefs.current[badge.ruleId] = el;
          }}
          className={badge.ruleId === selected ? `${styles.badge} ${styles.badgeOn}` : styles.badge}
          style={{ left: badge.x, top: badge.y }}
          aria-label={fill(text.ruleBadge, badge.number)}
          onClick={() => onSelect(badge.ruleId)}
        >
          {badge.number}
        </button>
      ))}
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
      {active ? (
        <aside className={styles.panel} aria-label={text.listTitle}>
          <header className={styles.panelHead}>
            <strong>{text.listTitle}</strong>
            <span className={styles.chip}>{fill(text.count, rules.length)}</span>
            <button
              type="button"
              className={styles.icon}
              aria-label={text.closeList}
              onClick={closeList}
            >
              <X size={12} />
            </button>
          </header>
          <div className={styles.panelList}>
            {rules.map((rule) => (
              <article
                key={rule.id}
                id={`oneprd-overlay-${rule.id}`}
                className={rule.id === active.id ? `${styles.req} ${styles.reqOn}` : styles.req}
                data-selected={rule.id === active.id ? 'true' : undefined}
                onClick={() => onSelect(rule.id)}
              >
                <header>
                  <span className={styles.num}>{rule.number}</span>
                  <strong>{rule.title || text.unnamed}</strong>
                  <span className={`${styles.status} ${styles[rule.status]}`}>
                    {rule.status === 'confirmed'
                      ? text.statusConfirmed
                      : rule.status === 'question'
                        ? text.statusQuestion
                        : text.statusDraft}
                  </span>
                </header>
                <p>{rule.detail || text.noDetail}</p>
                <p className={styles.muted}>
                  {text.acceptance}
                  {rule.acceptance || text.pendingAcceptance}
                </p>
                <footer>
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
      ) : null}
    </div>
  );
}
