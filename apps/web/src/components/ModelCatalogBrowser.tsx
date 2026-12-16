import { useMemo, useState } from 'react';
import type { AgentModelOption } from '../types';
import { AgentIcon } from './AgentIcon';
import { ModelBrandIcon } from './ModelBrandIcon';
import { RemixIcon } from './RemixIcon';
import {
  groupModelsByCompany,
  modelCompany,
  modelRailLabel,
} from './modelOptions';
import { modelProviderIconSrc } from './modelProviderIcon';

const RAIL_MIN_MODELS = 8;

/** Large cross-vendor catalogs get the searchable company-rail browse; small
 *  or single-vendor catalogs keep the caller's flat list. */
export function shouldUseModelRail(models: AgentModelOption[]): boolean {
  return models.length >= RAIL_MIN_MODELS && groupModelsByCompany(models).length >= 2;
}

interface Props {
  models: AgentModelOption[];
  value: string;
  agentId: string;
  searchPlaceholder: string;
  emptyLabel: string;
  searchTestId?: string;
  listTestId?: string;
  companyTestIdPrefix?: string;
  rowTestId: (model: AgentModelOption) => string;
  lockTestId?: (model: AgentModelOption) => string;
  isLocked: (model: AgentModelOption) => boolean;
  lockedTitle: (model: AgentModelOption) => string;
  getMeta?: (model: AgentModelOption) => string | null;
  onSelect: (model: AgentModelOption) => void;
  onLockedSelect: (model: AgentModelOption) => void;
}

export function ModelCatalogBrowser({
  models,
  value,
  agentId,
  searchPlaceholder,
  emptyLabel,
  searchTestId,
  listTestId,
  companyTestIdPrefix,
  rowTestId,
  lockTestId,
  isLocked,
  lockedTitle,
  getMeta,
  onSelect,
  onLockedSelect,
}: Props) {
  const [query, setQuery] = useState('');
  const [hoverCompany, setHoverCompany] = useState<string | null>(null);
  const normalized = query.trim().toLowerCase();
  const visible = useMemo(() => {
    if (!normalized) return models;
    return models.filter((model) =>
      `${model.id}\n${model.label}`.toLowerCase().includes(normalized),
    );
  }, [models, normalized]);
  const groups = useMemo(() => groupModelsByCompany(visible), [visible]);
  const selectedKey = value ? modelCompany(value).key : groups[0]?.key ?? null;
  const activeKey =
    hoverCompany && groups.some((group) => group.key === hoverCompany)
      ? hoverCompany
      : groups.some((group) => group.key === selectedKey)
        ? selectedKey
        : groups[0]?.key ?? null;
  const activeGroup = groups.find((group) => group.key === activeKey) ?? null;

  return (
    <>
      <div className="avatar-model-search">
        <RemixIcon name="search-line" size={14} />
        <input
          type="search"
          className="avatar-model-search__input"
          value={query}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
          data-testid={searchTestId}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <div className="avatar-model-rail">
        <div
          className="avatar-model-rail__companies"
          role="tablist"
          aria-label={searchPlaceholder}
        >
          {groups.map((group) => {
            const isActive = group.key === activeKey;
            const hasSelected = group.options.some((model) => model.id === value);
            const sampleId = group.options[0]?.id ?? group.key;
            return (
              <button
                key={group.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                aria-label={group.name}
                title={group.name}
                className={`avatar-model-rail__company${isActive ? ' is-active' : ''}${hasSelected ? ' has-selected' : ''}`}
                data-testid={
                  companyTestIdPrefix ? `${companyTestIdPrefix}${group.key}` : undefined
                }
                onMouseEnter={() => setHoverCompany(group.key)}
                onFocus={() => setHoverCompany(group.key)}
                onClick={() => setHoverCompany(group.key)}
              >
                {modelProviderIconSrc(sampleId) ? (
                  <ModelBrandIcon
                    modelId={sampleId}
                    size={18}
                    className="avatar-model-rail__icon"
                  />
                ) : (
                  <AgentIcon id={agentId} size={16} />
                )}
              </button>
            );
          })}
        </div>
        <div className="avatar-model-rail__pane">
          <div className="avatar-model-rail__heading">{activeGroup?.name ?? ''}</div>
          <div
            className="avatar-model-list"
            role="radiogroup"
            aria-label={searchPlaceholder}
            data-testid={listTestId}
          >
            {activeGroup ? (
              activeGroup.options.map((model) => {
                const active = model.id === value;
                const locked = isLocked(model);
                const meta = getMeta?.(model) ?? null;
                return (
                  <button
                    key={model.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    aria-disabled={locked ? 'true' : undefined}
                    title={locked ? lockedTitle(model) : model.label}
                    className={`avatar-model-option${active ? ' is-active' : ''}${locked ? ' is-locked' : ''}`}
                    data-testid={rowTestId(model)}
                    onClick={() => {
                      if (locked) {
                        onLockedSelect(model);
                        return;
                      }
                      onSelect(model);
                    }}
                  >
                    <span className="avatar-model-option-label">
                      {modelRailLabel(model.id, model.label)}
                    </span>
                    {meta ? (
                      <span className="avatar-model-option-meta">{meta}</span>
                    ) : null}
                    {locked ? (
                      <span
                        className="avatar-model-option-check"
                        data-testid={lockTestId?.(model)}
                      >
                        <RemixIcon name="lock-line" size={14} />
                      </span>
                    ) : active ? (
                      <span className="avatar-model-option-check">
                        <RemixIcon name="check-line" size={14} />
                      </span>
                    ) : null}
                  </button>
                );
              })
            ) : (
              <div className="avatar-model-empty">{emptyLabel}</div>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
