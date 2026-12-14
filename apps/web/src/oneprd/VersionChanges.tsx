// 版本对比：所选旧版 → 当前已保存版，只读。复制副本按选中版本生成新 HTML，
// 与源文件同目录，冲突交给服务端 409 判定，这里不猜文件名。
import { useEffect, useMemo, useState } from 'react';
import type { ProjectFileVersion } from '@open-design/contracts';
import type { ProjectPrd, RuleStatus, StudioRule } from '@open-design/contracts/studio';
import { Button } from '@open-design/components';
import { useI18n } from '../i18n';
import { oneprdEditorText } from './editor-i18n';
import { versionChangesText } from './version-text';

export interface VersionChangesProps {
  /** 选中的旧版本。 */
  selected: ProjectFileVersion;
  /** 该版本对应的需求。 */
  previous: ProjectPrd | null;
  /** 当前已保存的基线版本。 */
  current: ProjectFileVersion | null;
  /** 当前已保存的需求。 */
  saved: ProjectPrd | null;
  /** 当前项目里的相对路径。 */
  path: string;
  /** 已拼好 copy 地址与 Header，只负责发请求。 */
  send: (init: RequestInit) => Promise<Response>;
  onCopied: (name: string) => void;
}

type DiffField = { label: string; before: string; after: string };
type RuleChange = { id: string; number: number; title: string; fields: DiffField[] };
type RuleDiff = { added: StudioRule[]; removed: StudioRule[]; changed: RuleChange[] };
type Message = { tone: 'info' | 'error'; text: string };

const shown = (value: string): string => value.trim() || '—';

function statusLabel(status: RuleStatus, labels: { draft: string; confirmed: string; question: string }): string {
  if (status === 'confirmed') return labels.confirmed;
  if (status === 'question') return labels.question;
  return labels.draft;
}

function diffRules(
  previous: readonly StudioRule[],
  saved: readonly StudioRule[],
  labels: { title: string; detail: string; acceptance: string; anchor: string; status: string; statuses: { draft: string; confirmed: string; question: string } },
): RuleDiff {
  const before = new Map(previous.map((rule) => [rule.id, rule]));
  const after = new Map(saved.map((rule) => [rule.id, rule]));
  const changed: RuleChange[] = [];
  for (const [id, oldRule] of before) {
    const newRule = after.get(id);
    if (!newRule) continue;
    const fields: DiffField[] = [];
    if (oldRule.title !== newRule.title) fields.push({ label: labels.title, before: oldRule.title, after: newRule.title });
    if (oldRule.detail !== newRule.detail) fields.push({ label: labels.detail, before: oldRule.detail, after: newRule.detail });
    if (oldRule.acceptance !== newRule.acceptance) {
      fields.push({ label: labels.acceptance, before: oldRule.acceptance, after: newRule.acceptance });
    }
    if (oldRule.status !== newRule.status) {
      fields.push({
        label: labels.status,
        before: statusLabel(oldRule.status, labels.statuses),
        after: statusLabel(newRule.status, labels.statuses),
      });
    }
    if (oldRule.anchor !== newRule.anchor) fields.push({ label: labels.anchor, before: oldRule.anchor, after: newRule.anchor });
    if (fields.length > 0) changed.push({ id, number: newRule.number, title: newRule.title, fields });
  }
  return {
    added: saved.filter((rule) => !before.has(rule.id)),
    removed: previous.filter((rule) => !after.has(rule.id)),
    changed,
  };
}

// 节点和连线都没有历史标识，按 id 对比节点、按「起点>终点:条件」对比连线。
function diffFlow(previous: ProjectPrd, saved: ProjectPrd, linkedLabel: string): string[] {
  const lines: string[] = [];
  const beforeNodes = new Map(previous.nodes.map((node) => [node.id, node]));
  const afterNodes = new Map(saved.nodes.map((node) => [node.id, node]));
  for (const [id, node] of afterNodes) {
    if (!beforeNodes.has(id)) lines.push(`+ ${node.label}`);
  }
  for (const [id, node] of beforeNodes) {
    const next = afterNodes.get(id);
    if (!next) {
      lines.push(`− ${node.label}`);
      continue;
    }
    if (node.label !== next.label) lines.push(`± ${node.label} → ${next.label}`);
    else if (node.ruleIds.join() !== next.ruleIds.join()) {
      lines.push(`± ${node.label}: ${linkedLabel} ${node.ruleIds.length} → ${next.ruleIds.length}`);
    }
  }
  const edgeKey = (edge: ProjectPrd['edges'][number]) => `${edge.from}>${edge.to}:${edge.label}`;
  const edgeLine = (edge: ProjectPrd['edges'][number]) => {
    const from = afterNodes.get(edge.from)?.label ?? beforeNodes.get(edge.from)?.label ?? edge.from;
    const to = afterNodes.get(edge.to)?.label ?? beforeNodes.get(edge.to)?.label ?? edge.to;
    return `${from} → ${to}${edge.label ? ` (${edge.label})` : ''}`;
  };
  const beforeEdges = new Set(previous.edges.map(edgeKey));
  const afterEdges = new Set(saved.edges.map(edgeKey));
  for (const edge of saved.edges) {
    if (!beforeEdges.has(edgeKey(edge))) lines.push(`+ ${edgeLine(edge)}`);
  }
  for (const edge of previous.edges) {
    if (!afterEdges.has(edgeKey(edge))) lines.push(`− ${edgeLine(edge)}`);
  }
  return lines;
}

function around(filePath: string, name: string): string {
  const slash = filePath.lastIndexOf('/');
  return `${slash === -1 ? '' : filePath.slice(0, slash + 1)}${name.replace(/^\/+/, '')}`;
}

function copyName(path: string, version: number): string {
  const file = path.split('/').pop() ?? path;
  return `${file.replace(/\.html?$/i, '')}-v${version}.html`;
}

async function failureText(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as { error?: { message?: string } };
    return body.error?.message ? `: ${body.error.message}` : ` (${response.status})`;
  } catch {
    return ` (${response.status})`;
  }
}

export function VersionChanges({ selected, previous, current, saved, path, send, onCopied }: VersionChangesProps) {
  const locale = useI18n().locale;
  const words = versionChangesText(locale);
  const labels = oneprdEditorText(locale);
  const [name, setName] = useState(() => copyName(path, selected.version));
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);

  const selectedId = selected.id;
  const selectedNumber = selected.version;
  const defaultName = copyName(path, selectedNumber);
  // 换了文件或版本，上一版输入和结果就作废，不能带到新对比里。
  useEffect(() => {
    setName(defaultName);
    setMessage(null);
  }, [selectedId, selectedNumber, path, defaultName]);

  const digest = !selected.contentDigest || !current?.contentDigest
    ? 'unknown'
    : selected.contentDigest === current.contentDigest ? 'same' : 'changed';
  const digestWords = digest === 'same' ? words.htmlSame : digest === 'changed' ? words.htmlChanged : words.htmlUnknown;

  const docFields = useMemo<DiffField[]>(() => {
    if (!previous || !saved) return [];
    const fields: DiffField[] = [];
    if (previous.title !== saved.title) fields.push({ label: labels.title, before: previous.title, after: saved.title });
    if (previous.background !== saved.background) {
      fields.push({ label: labels.background, before: previous.background, after: saved.background });
    }
    if (previous.goal !== saved.goal) fields.push({ label: labels.goal, before: previous.goal, after: saved.goal });
    return fields;
  }, [previous, saved, labels]);

  const ruleDiff = useMemo<RuleDiff | null>(() => {
    if (!previous || !saved) return null;
    return diffRules(previous.rules, saved.rules, {
      title: labels.title,
      detail: words.detail,
      acceptance: labels.acceptance,
      anchor: labels.anchor,
      status: words.status,
      statuses: { draft: labels.statusDraft, confirmed: labels.statusConfirmed, question: labels.statusQuestion },
    });
  }, [previous, saved, labels, words]);

  const flowLines = useMemo(() => {
    if (!previous || !saved) return [];
    return diffFlow(previous, saved, labels.linkedRules);
  }, [previous, saved, labels]);

  const copy = async () => {
    const typed = name.trim();
    if (!typed) {
      setMessage({ tone: 'error', text: words.copyNameRequired });
      return;
    }
    setBusy(true);
    try {
      const response = await send({ method: 'POST', body: JSON.stringify({ name: around(path, typed) }) });
      if (response.status === 409) {
        setMessage({ tone: 'error', text: words.copyConflict });
        return;
      }
      if (!response.ok) {
        setMessage({ tone: 'error', text: `${words.copyFailed}${await failureText(response)}` });
        return;
      }
      let copied = around(path, typed);
      try {
        const body = (await response.json()) as { file?: { name?: string }; name?: string };
        copied = body.file?.name ?? body.name ?? copied;
      } catch {
        // 服务端可能返回空正文，新名字就用请求里的相对路径。
      }
      onCopied(copied);
      setMessage({ tone: 'info', text: words.copySuccess(copied) });
      setName('');
    } catch {
      setMessage({ tone: 'error', text: words.copyFailed });
    } finally {
      setBusy(false);
    }
  };

  const ruleGroups = ruleDiff ? (
    <>
      {ruleDiff.added.length > 0 ? (
        <div>
          <h5>{words.added}</h5>
          <ul className="oneprd-rules">
            {ruleDiff.added.map((rule) => (
              <li key={`added-${rule.id}`}>#{rule.number} {rule.title}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {ruleDiff.removed.length > 0 ? (
        <div>
          <h5>{words.removed}</h5>
          <ul className="oneprd-rules">
            {ruleDiff.removed.map((rule) => (
              <li key={`removed-${rule.id}`}>#{rule.number} {rule.title}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {ruleDiff.changed.length > 0 ? (
        <div>
          <h5>{words.changed}</h5>
          <ul className="oneprd-rules">
            {ruleDiff.changed.map((rule) => (
              <li key={`changed-${rule.id}`}>
                <p>#{rule.number} {rule.title}</p>
                <ul>
                  {rule.fields.map((field) => (
                    <li key={`${rule.id}-${field.label}`}>
                      {field.label}: {shown(field.before)} → {shown(field.after)}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  ) : null;

  return (
    <div className="oneprd-version" data-testid="version-changes">
      <header className="oneprd-version__head">
        <h4 className="oneprd-version__title">{words.title}</h4>
        <span className="oneprd-chip">{words.selectedVersion}</span>
        <span>{selected.label || `v${selected.version}`}</span>
        <span aria-hidden>→</span>
        <span className="oneprd-chip">{words.currentVersion}</span>
        <span>{current ? current.label || `v${current.version}` : '—'}</span>
      </header>
      <section data-testid="version-html">
        <p>
          {digestWords} <code>{selected.contentDigest?.slice(0, 8) ?? '—'}</code> →{' '}
          <code>{current?.contentDigest?.slice(0, 8) ?? '—'}</code>
        </p>
      </section>
      {!previous || !saved ? <p className="oneprd-hint">{words.noPrd}</p> : null}
      {previous && saved ? (
        <>
          <section data-testid="version-doc">
            <h4>{words.doc}</h4>
            {docFields.length === 0 ? (
              <p className="oneprd-hint">{words.docNoChange}</p>
            ) : (
              <ul className="oneprd-rules">
                {docFields.map((field) => (
                  <li key={field.label}>
                    {field.label}: {shown(field.before)} → {shown(field.after)}
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section data-testid="version-rules">
            <h4>{words.rules}</h4>
            {ruleDiff && (ruleDiff.added.length || ruleDiff.removed.length || ruleDiff.changed.length) ? (
              ruleGroups
            ) : (
              <p className="oneprd-hint">{words.rulesNone}</p>
            )}
          </section>
          <section data-testid="version-flow">
            <h4>{words.flow}</h4>
            {flowLines.length === 0 ? (
              <p className="oneprd-hint">{words.flowNone}</p>
            ) : (
              <ul className="oneprd-rules">
                {flowLines.map((line, index) => (
                  <li key={`${index}-${line}`}>{line}</li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
      <section data-testid="version-copy">
        <h4>{words.copyTitle}</h4>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void copy();
          }}
        >
          <label className="oneprd-field">
            {words.copyName}
            <input
              className="oneprd-input"
              value={name}
              onChange={(event) => setName(event.target.value)}
              disabled={busy}
            />
          </label>
          <Button variant="primary" type="submit" disabled={busy}>
            {words.copyAction}
          </Button>
        </form>
        {message ? (
          <p
            className={`oneprd-message${message.tone === 'error' ? ' oneprd-message--error' : ''}`}
            role={message.tone === 'error' ? 'alert' : 'status'}
            data-testid="version-copy-message"
          >
            {message.text}
          </p>
        ) : null}
      </section>
    </div>
  );
}
