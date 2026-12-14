import {
  Check,
  ChevronDown,
  Clock,
  Download,
  FolderOpen,
  History,
  Layers,
  MessageSquare,
  Palette,
  RotateCcw,
  Send,
  Settings2,
  Square,
  TriangleAlert,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type {
  Bundle,
  DesignItem,
  LocalDesign,
  ReviewInput,
  Revision,
  StudioProps,
} from './types';
import { PRESETS, type PresetId } from './types';
import { Canvas } from './Canvas';
import {
  bundleDiff,
  canvasLocked,
  confirmedChanges,
  duplicateSource,
  formatTime,
  latestBundle,
  modelCurrent,
  planSend,
  presetLocked,
  type RuleChange,
  resolvePreset,
  restoreRevision,
  summarize,
  versionLabel,
} from './studio-core';
import {
  emptyLibrary,
  exactBundle,
  type Iteration,
  type Library,
  normalizeOrder,
  type PageMeta,
  parseLibrary,
  serializeLibrary,
} from './studio-library';
import { StudioLibraryPanel } from './studio-library-panel';
import { StudioShareDialog } from './studio-share-dialog';
import './studio.css';

type Msg = {
  id: number;
  role: 'user' | 'assistant';
  text: string;
  at: number;
  tone?: 'error' | undefined;
};

const STORE_KEY = 'aiprd:studio:library';

function errText(e: unknown): string {
  if (!(e instanceof Error)) return String(e ?? '');
  // Electron 把 IPC 失败包成 "Error invoking remote method '<channel>': XxxError: ..."，对用户没意义。
  return e.message.replace(/^Error invoking remote method '[^']*':\s*[A-Za-z]*Error:\s*/, '');
}

function readLibrary(): Library {
  try {
    return parseLibrary(localStorage.getItem(STORE_KEY));
  } catch {
    return emptyLibrary;
  }
}

/** 发送区当前模型：点开直接换已配置的服务与模型，失败不假切。 */
/** 模型来自 open-design 的 agent 配置，这里只显示并能跳到设置。 */
function StudioModelPicker({
  model,
  onSettings,
}: {
  model: string | null;
  onSettings: () => void;
}) {
  return (
    <button
      type="button"
      className={`studio-model${model ? '' : ' is-off'}`}
      title={model ? `模型：${model}` : '未配置模型'}
      onClick={onSettings}
    >
      {model || '未配置模型'}
    </button>
  );
}

export function Studio({ api, sample, model, onSettings, onClassic }: StudioProps) {
  const [docs, setDocs] = useState<DesignItem[]>([]);
  const [doc, setDoc] = useState<LocalDesign | null>(null);
  const [sampleEdit, setSampleEdit] = useState(false);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [draft, setDraft] = useState('');
  const [preset, setPreset] = useState<PresetId | null | undefined>(undefined);
  const [presetOpen, setPresetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState('');
  const [pending, setPending] = useState<{
    changes: RuleChange[];
    bundle: Bundle;
    prompt: string;
  } | null>(null);
  const [unsaved, setUnsaved] = useState<{
    bundle: Bundle;
    prompt: string;
    summary: string;
  } | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [compare, setCompare] = useState<number | null>(null);
  const [leave, setLeave] = useState<{ run: () => void } | null>(null);
  const [tab, setTab] = useState<'pages' | 'chat'>('chat');
  const [lib, setLib] = useState<Library>(emptyLibrary);
  const [storeReady, setStoreReady] = useState(false);
  const [frozen, setFrozen] = useState<{ it: Iteration; index: number } | null>(null);
  const [cache, setCache] = useState<Record<string, LocalDesign | null>>({});
  const [shareOpen, setShareOpen] = useState(false);
  const [shareScope, setShareScope] = useState('current');
  const token = useRef(0);
  const gen = useRef(0);
  const seq = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const presetBtn = useRef<HTMLButtonElement>(null);

  const frozenRef = frozen ? (frozen.it.pages[frozen.index] ?? null) : null;
  const frozenView = frozenRef ? exactBundle(frozenRef, cache[frozenRef.id] ?? undefined) : null;
  const frozenMissing = frozenRef !== null && frozenView === null;
  // 冻结页读不到时回落示例，绝不把当前文档当成回看内容。
  const view = frozenMissing
    ? sample
    : (frozenView ?? pending?.bundle ?? latestBundle(doc) ?? sample);
  // 未发送的临时选择优先，否则跟随当前（含冻结）版本保存的设计系统。
  const activePreset = resolvePreset(preset, view.preset);
  const latestPending = doc?.versions.at(-1)?.pending ?? false;
  const title = frozenRef?.title || doc?.versions.at(-1)?.bundle.title || `示例 · ${sample.title}`;
  const canvasKey = frozenRef
    ? `frozen:${frozen?.it.id}:${frozen?.index}`
    : `page:${doc?.id ?? 'draft'}`;

  const push = (role: Msg['role'], text: string, tone?: Msg['tone']) =>
    setMessages((prev) => [...prev, { id: (seq.current += 1), role, text, at: Date.now(), tone }]);

  useEffect(() => {
    setLib(readLibrary());
    setStoreReady(true);
  }, []);

  useEffect(() => {
    if (!storeReady) return;
    try {
      localStorage.setItem(STORE_KEY, serializeLibrary(lib));
    } catch {
      // 存储不可用时只用内存态，不阻断工作台
    }
  }, [lib, storeReady]);

  useEffect(() => {
    let alive = true;
    api
      .list()
      .then(async (list) => {
        if (!alive) return;
        setDocs(list);
        const recent = [...list].sort((a, b) => b.at - a.at)[0];
        if (!recent) {
          push(
            'assistant',
            '当前是「退款审批」示例预览，可直接操作。发送需求会新建独立设计，不改动示例。',
          );
          return;
        }
        const mine = token.current;
        const loaded = await api.load(recent.id);
        if (!alive || token.current !== mine) return; // 用户已先选了别的页
        setDoc(loaded);
        setCache((prev) => ({ ...prev, [recent.id]: loaded }));
        push('assistant', `已打开「${recent.title}」，共 ${loaded.versions.length} 个版本。`);
        if (loaded.versions.at(-1)?.pending) {
          push(
            'assistant',
            '最新版本来自画布手改、仍标记为待同步：发送需求让 AI 同步，或继续在画布修改。',
          );
        }
      })
      .catch(() => {
        if (alive) push('assistant', '本地工作区读取失败，先以示例预览继续。', 'error');
      });
    return () => {
      alive = false;
    };
  }, [api]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [messages, pending]);

  async function refresh() {
    try {
      const list = await api.list();
      setDocs(list);
      setLib((prev) => {
        const order = normalizeOrder(
          prev.meta.order,
          list.map((d) => d.id),
        );
        return order.length === prev.meta.order.length &&
          order.every((id, i) => id === prev.meta.order[i])
          ? prev
          : { ...prev, meta: { ...prev.meta, order } };
      });
    } catch {
      // 列表刷新失败不影响当前编辑
    }
  }

  // 任何写入失败都必须抛给调用方，草稿留在本页由用户重试。
  async function commit(bundle: Bundle, prompt: string, summary: string, isPending: boolean) {
    const revision: Revision = { at: Date.now(), prompt, summary, pending: isPending, bundle };
    setSaving(true);
    try {
      const saved = await api.save({
        id: doc?.id ?? null,
        expected: doc?.versions.length ?? 0,
        revision,
      });
      setDoc(saved);
      setCache((prev) => ({ ...prev, [saved.id]: saved }));
      // dirty 交给 Canvas：保存期间新输入的草稿仍要阻止切换。
      setUnsaved(null);
      setNotice('');
      void refresh();
      return saved;
    } finally {
      setSaving(false);
    }
  }

  async function saveAsNew(bundle: Bundle, prompt: string, summary: string, isPending: boolean) {
    setSaving(true);
    try {
      const saved = await api.save({
        id: null,
        expected: 0,
        revision: {
          at: Date.now(),
          prompt,
          summary,
          pending: isPending,
          bundle: structuredClone(bundle),
        },
      });
      setDoc(saved);
      setCache((prev) => ({ ...prev, [saved.id]: saved }));
      setDirty(false);
      setUnsaved(null);
      setNotice('');
      void refresh();
      return saved;
    } finally {
      setSaving(false);
    }
  }

  function blocked(): string {
    if (busy) return '正在生成，请先取消或等待完成。';
    if (saving) return '正在保存，完成后再试。';
    if (pending) return 'AI 改动还没批准，请先批准或拒绝。';
    if (unsaved) return '有未保存草稿，请先重试保存或丢弃。';
    return '';
  }

  function guard(run: () => void) {
    const reason = blocked();
    if (reason) {
      setNotice(reason);
      return;
    }
    if (dirty || unsaved || pending) {
      setLeave({ run });
      return;
    }
    run();
  }

  function resetChat(text: string) {
    setDraft('');
    setPreset(undefined); // 换设计即作废未发送的设计系统选择，回到版本默认
    setPresetOpen(false);
    setMessages([]);
    push('assistant', text);
  }

  function open(item: DesignItem) {
    guard(() => {
      const mine = (token.current += 1);
      api
        .load(item.id)
        .then((loaded) => {
          if (token.current !== mine) return;
          setDoc(loaded);
          setCache((prev) => ({ ...prev, [item.id]: loaded }));
          setSampleEdit(false);
          setPending(null);
          setUnsaved(null);
          setCompare(null);
          setHistoryOpen(false);
          setFrozen(null);
          setDirty(false);
          resetChat(`已打开「${item.title}」，${versionLabel(loaded.versions.length - 1)}。`);
          if (loaded.versions.at(-1)?.pending) {
            push(
              'assistant',
              '最新版本来自画布手改、仍标记为待同步：发送需求让 AI 同步，或继续在画布修改。',
            );
          }
        })
        .catch(() => push('assistant', `打开「${item.title}」失败，请重试。`, 'error'));
    });
  }

  function newDesign() {
    guard(() => {
      token.current += 1;
      setDoc(null);
      setSampleEdit(false);
      setPending(null);
      setUnsaved(null);
      setCompare(null);
      setDirty(false);
      setFrozen(null);
      setHistoryOpen(false);
      resetChat('新设计已就绪。描述产品需求开始生成，第一条需求会创建独立文档。');
      setTab('chat');
    });
  }

  // 返回合并后的缓存，分享要等全部页面读齐才继续。
  async function loadDocs(ids: string[]): Promise<Record<string, LocalDesign | null>> {
    const missing = ids.filter((id) => !(id in cache) || cache[id] === null);
    if (missing.length === 0) return cache;
    const loaded = await Promise.all(
      missing.map(async (id) => {
        try {
          return [id, await api.load(id)] as const;
        } catch {
          return [id, null] as const;
        }
      }),
    );
    const merged = { ...cache };
    for (const [id, design] of loaded) merged[id] = design;
    setCache(merged);
    return merged;
  }

  function viewIteration(it: Iteration) {
    guard(() => {
      setFrozen({ it, index: 0 });
      setPreset(undefined); // 冻结回看只看冻结版本自己的设计系统
      setTab('pages');
      setHistoryOpen(false);
      setCompare(null);
      setPending(null);
      setDirty(false);
      void loadDocs(it.pages.map((p) => p.id));
    });
  }

  async function send() {
    const reason = blocked();
    if (reason) {
      setNotice(reason);
      return;
    }
    if (frozen) {
      setNotice('回看模式只读，先退出回看再改。');
      return;
    }
    if (dirty) {
      setNotice('画布有未保存修改，先保存或放弃再发送。');
      return;
    }
    const current = modelCurrent({ doc, sampleEdit, sample });
    const plan = planSend({ model, prompt: draft, current, preset: activePreset });
    if (plan.type === 'config') {
      push('assistant', '还没有配置模型，配置后才能生成；示例和本地文档不受影响。');
      onSettings();
      return;
    }
    if (plan.type === 'empty') return;
    const { input } = plan;
    setPresetOpen(false);
    const sent = draft;
    setNotice('');
    push('user', input.prompt);
    setBusy(true);
    const mine = (gen.current += 1);
    let result: Bundle | null = null;
    try {
      result = await api.generate(input);
      if (gen.current !== mine) return; // 用户已取消，丢弃旧结果
      setDraft((cur) => (cur === sent ? '' : cur));
      const changes = confirmedChanges(input.current, result);
      if (changes.length) {
        setPending({ changes, bundle: result, prompt: input.prompt });
        push('assistant', `AI 改动了 ${changes.length} 条已确认规则，请确认差异后写入。`);
      } else {
        await commit(result, input.prompt, `AI：${summarize(input.prompt)}`, false);
        setPreset(undefined); // 新版本已带本次设计系统，回到版本默认
        push('assistant', '已生成并保存为新版本。');
      }
    } catch (e) {
      if (gen.current !== mine) return;
      // 生成已返回时失败只会是保存，分开提示避免误以为要重新生成。
      push('assistant', `${result ? '保存失败' : '生成失败'}：${errText(e)}`, 'error');
      if (result) {
        setUnsaved({
          bundle: result,
          prompt: input.prompt,
          summary: `AI：${summarize(input.prompt)}`,
        });
      }
    } finally {
      if (gen.current === mine) setBusy(false);
    }
  }

  function pickPreset(next: PresetId | null) {
    setPreset(next);
    setPresetOpen(false);
    presetBtn.current?.focus();
  }

  async function retry() {
    if (!unsaved) return;
    setBusy(true);
    try {
      await commit(unsaved.bundle, unsaved.prompt, unsaved.summary, false);
      setPreset(undefined);
      push('assistant', '草稿已保存为新版本。');
    } catch (e) {
      setNotice(`保存仍失败：${errText(e)}，草稿保留在本页。`);
    } finally {
      setBusy(false);
    }
  }

  async function approve() {
    if (!pending) return;
    setBusy(true);
    try {
      await commit(
        pending.bundle,
        pending.prompt,
        `确认 AI 修改：${summarize(pending.prompt)}`,
        false,
      );
      setPending(null);
      setPreset(undefined);
      push('assistant', '已确认差异并写入新版本。');
    } catch (e) {
      setNotice(`写入失败：${errText(e)}，差异仍待确认。`);
    } finally {
      setBusy(false);
    }
  }

  function reject() {
    setPending(null);
    setPreset(undefined); // 主动拒绝后回到已保存版本的选择
    push('assistant', '已拒绝本次修改，文档保持原样。');
  }

  async function cancel() {
    gen.current += 1;
    try {
      await api.cancel();
    } catch {
      // 取消失败不回滚本地状态
    }
    setBusy(false);
    push('assistant', '已取消本次生成。');
  }

  function restore(index: number) {
    if (!doc) return;
    if (frozenRef) {
      setNotice('回看中不能恢复版本，先退出回看。');
      return;
    }
    const rev = restoreRevision(doc, index, Date.now());
    guard(() => {
      setBusy(true);
      commit(rev.bundle, rev.prompt, rev.summary, rev.pending)
        .then(() => {
          setHistoryOpen(false);
          setCompare(null);
          setPreset(undefined); // 跟随恢复后的版本
          push('assistant', `已把${versionLabel(index)}恢复为新版本。`);
        })
        .catch((e) => setNotice(`恢复失败：${errText(e)}`))
        .finally(() => setBusy(false));
    });
  }

  async function saveFromCanvas(next: Bundle, summary: string, isPending: boolean) {
    if (unsaved) {
      const msg = '生成的草稿还没保存，先重试保存或丢弃再改画布。';
      setNotice(msg);
      throw new Error(msg);
    }
    const text = summarize(summary) || '画布修改';
    try {
      await commit(next, text, text, isPending);
    } catch (e) {
      setNotice(`保存失败：${errText(e)}，画布草稿留在本页。`);
      throw e;
    }
  }

  async function saveSample() {
    const reason = blocked();
    if (reason) {
      setNotice(reason);
      return;
    }
    if (dirty) {
      setNotice('画布有未保存修改，先保存或放弃再保存示例。');
      return;
    }
    try {
      const saved = await saveAsNew(view, '保存示例', '保存示例为新页面', false);
      push('assistant', `示例已保存为页面「${saved.versions.at(-1)?.bundle.title ?? '示例'}」。`);
    } catch (e) {
      setNotice(`保存失败：${errText(e)}，示例仍可继续预览。`);
    }
  }

  async function duplicate() {
    const reason = blocked();
    if (reason) {
      setNotice(reason);
      return;
    }
    if (dirty) {
      setNotice('画布有未保存修改，先保存或放弃再另存。');
      return;
    }
    const source = duplicateSource({
      frozen: frozenRef !== null,
      exact: frozenView,
      current: latestBundle(doc),
      sample,
    });
    if (!source) {
      setNotice(
        `「${frozenRef?.title ?? '该页'}」v${frozenRef?.version ?? '?'} 还没读齐，已拒绝另存。`,
      );
      return;
    }
    // 源自画布手改的待同步内容，另存后仍算待同步，不能冒充已确认。
    const sourcePending = frozenRef
      ? (cache[frozenRef.id]?.versions[frozenRef.version - 1]?.pending ?? false)
      : latestPending;
    try {
      const saved = await saveAsNew(
        source,
        '另存为新页面',
        `另存为：${summarize(source.title)}`,
        sourcePending,
      );
      push(
        'assistant',
        `已另存为新页面「${saved.versions.at(-1)?.bundle.title ?? source.title}」。`,
      );
    } catch (e) {
      setNotice(`另存失败：${errText(e)}`);
    }
  }

  // 分享严格按冻结版本：读不齐就整份拒绝，宁可不出也不出示例或错误版本。
  function currentShareBundle(): Bundle | null {
    if (pending) {
      setNotice('AI 改动还没批准，不能分享；请先批准或拒绝。');
      return null;
    }
    if (!frozenRef) return view;
    const exact = exactBundle(frozenRef, cache[frozenRef.id] ?? undefined);
    if (!exact) {
      setNotice(`「${frozenRef.title}」v${frozenRef.version} 读不到，已拒绝导出。`);
      return null;
    }
    return exact;
  }

  async function shareInput(): Promise<ReviewInput | null> {
    const page = currentShareBundle();
    if (!page) return null;
    const iteration = lib.iterations.find((it) => it.id === shareScope);
    if (!iteration) return { title, pages: [page], issues: [] };
    const map = await loadDocs(iteration.pages.map((p) => p.id));
    const pages: Bundle[] = [];
    const missing: string[] = [];
    for (const ref of iteration.pages) {
      const exact = exactBundle(ref, map[ref.id] ?? undefined);
      if (exact) pages.push(exact);
      else missing.push(`${ref.title} v${ref.version}`);
    }
    if (missing.length > 0) {
      setNotice(
        `${missing.length} 页读不到冻结版本（${summarize(missing.join('、'), 32)}），已拒绝导出。`,
      );
      return null;
    }
    return { title: iteration.name, pages, issues: iteration.issues };
  }

  const shareOptions = [
    { id: 'current', label: frozenRef ? `当前页 v${frozenRef.version}` : '当前页' },
    ...lib.iterations.map((it) => ({ id: it.id, label: `迭代 · ${it.name}` })),
  ];
  const shareTarget = lib.iterations.find((it) => it.id === shareScope);
  const shareSummary = shareTarget
    ? `${shareTarget.pages.length} 页 · ${shareTarget.issues.length} 条需求（按冻结版本导出）`
    : `${title} · ${doc ? `v${doc.versions.length}` : '示例'}`;

  const historyLocked = frozenRef !== null;
  const compareChanges =
    compare !== null && doc?.versions[compare]
      ? confirmedChanges(doc.versions[compare].bundle, view)
      : [];
  const compareFields =
    compare !== null && doc?.versions[compare]
      ? bundleDiff(doc.versions[compare].bundle, view)
      : [];
  const modelLine = model ? `模型：${model}` : '未配置模型';
  const presetLabel = activePreset
    ? (PRESETS.find((p) => p.id === activePreset)?.label ?? activePreset)
    : '设计系统 · 不指定';

  return (
    <div className="studio-root">
      <header className="studio-titlebar">
        <div className="studio-traffic" />
        <div className="studio-brand">
          <Layers size={15} />
          <span>onePRD</span>
        </div>
        <div className="studio-title">
          <button
            type="button"
            className="studio-title-btn"
            onClick={() => {
              setTab('pages');
              setHistoryOpen(false);
            }}
          >
            <FolderOpen size={14} />
            <span>{title}</span>
            <ChevronDown size={13} />
          </button>
          <span className="studio-version-chip">
            {frozenRef ? `回看 v${frozenRef.version}` : doc ? `v${doc.versions.length}` : '示例'}
          </span>
        </div>
        <div className="studio-actions">
          <button
            type="button"
            className={`studio-ghost${historyOpen ? ' is-on' : ''}`}
            onClick={() => setHistoryOpen((v) => !v)}
          >
            <History size={14} />
            历史
          </button>
          <button
            type="button"
            className="studio-ghost"
            onClick={() => {
              setShareScope('current');
              setShareOpen(true);
            }}
          >
            <Download size={14} />
            分享/导出
          </button>
          <button type="button" className="studio-ghost" onClick={onSettings} aria-label="模型设置">
            <Settings2 size={14} />
          </button>
          <button type="button" className="studio-ghost" onClick={() => guard(onClassic)}>
            经典设计模式
          </button>
        </div>
      </header>

      {historyOpen && (
        <aside className="studio-pop studio-pop-history">
          <div className="studio-pop-head">
            <span>历史版本</span>
            <button type="button" className="studio-icon-btn" onClick={() => setHistoryOpen(false)}>
              <X size={14} />
            </button>
          </div>
          {!doc ? (
            <p className="studio-pop-empty">示例不产生版本，发送需求或手动保存后开始记录。</p>
          ) : (
            <>
              <ul className="studio-list">
                {doc.versions
                  .map((rev, index) => ({ rev, index }))
                  .reverse()
                  .map(({ rev, index }) => (
                    <li
                      key={rev.at}
                      className={index === doc.versions.length - 1 ? 'is-latest' : ''}
                    >
                      <div className="studio-version-row">
                        <span className="studio-list-title">
                          {versionLabel(index)}
                          {rev.pending && <em className="studio-tag">待确认</em>}
                          {index === doc.versions.length - 1 && (
                            <em className="studio-tag">当前</em>
                          )}
                        </span>
                        <span className="studio-list-meta">
                          {formatTime(rev.at)} · {summarize(rev.summary || rev.prompt, 18)}
                        </span>
                      </div>
                      <div className="studio-version-ops">
                        <button
                          type="button"
                          className="studio-link"
                          disabled={historyLocked}
                          onClick={() => setCompare(compare === index ? null : index)}
                        >
                          <Clock size={12} /> 查看对比
                        </button>
                        {index !== doc.versions.length - 1 && (
                          <button
                            type="button"
                            className="studio-link"
                            disabled={historyLocked}
                            onClick={() => restore(index)}
                          >
                            <RotateCcw size={12} /> 恢复为新版本
                          </button>
                        )}
                      </div>
                    </li>
                  ))}
              </ul>
              {historyLocked && (
                <p className="studio-note">
                  回看中，历史仅展示；恢复和对比针对的是「{doc?.versions.at(-1)?.bundle.title}
                  」，先退出回看再操作。
                </p>
              )}
              {compare !== null && !historyLocked && (
                <div className="studio-compare">
                  <p className="studio-compare-head">
                    与{versionLabel(compare)}相比，当前文档已确认规则变化：
                  </p>
                  {compareChanges.length === 0 && compareFields.length === 0 ? (
                    <p className="studio-pop-empty">与{versionLabel(compare)}完全一致。</p>
                  ) : (
                    <ul className="studio-diff">
                      {compareChanges.map((c) => (
                        <li key={c.ruleId}>
                          <span className="studio-diff-title">
                            #{c.number} {c.title}
                            <em className="studio-tag">
                              {c.kind === 'removed' ? '被删除' : '已修改'}
                            </em>
                          </span>
                          {c.kind === 'changed' && <p className="studio-diff-line">{c.after}</p>}
                        </li>
                      ))}
                      {compareFields.length > 0 && (
                        <li>
                          <span className="studio-diff-title">其它字段变化</span>
                          <p className="studio-diff-line">{compareFields.join('、')}</p>
                        </li>
                      )}
                    </ul>
                  )}
                </div>
              )}
            </>
          )}
        </aside>
      )}

      <div className="studio-body">
        <aside className="studio-chat">
          <div className="studio-tabs">
            <button
              type="button"
              className={`studio-tab${tab === 'pages' ? ' is-on' : ''}`}
              onClick={() => setTab('pages')}
            >
              <FolderOpen size={13} /> 页面目录
            </button>
            <button
              type="button"
              className={`studio-tab${tab === 'chat' ? ' is-on' : ''}`}
              onClick={() => setTab('chat')}
            >
              <MessageSquare size={13} /> 对话
            </button>
          </div>

          {notice && (
            <div className="studio-notice">
              <TriangleAlert size={14} />
              <span>{notice}</span>
              <button type="button" className="studio-icon-btn" onClick={() => setNotice('')}>
                <X size={13} />
              </button>
            </div>
          )}

          {tab === 'pages' ? (
            <StudioLibraryPanel
              docs={docs}
              meta={lib.meta}
              iterations={lib.iterations}
              activeId={doc?.id ?? null}
              frozen={frozen}
              frozenMissing={frozenMissing}
              onMeta={(meta: PageMeta) => setLib((prev) => ({ ...prev, meta }))}
              onOpen={open}
              onNewPage={newDesign}
              onSaveSample={() => void saveSample()}
              onDuplicate={() => void duplicate()}
              onIterations={(iterations) => setLib((prev) => ({ ...prev, iterations }))}
              onViewIteration={viewIteration}
              onFrozenPage={(index) => setFrozen((prev) => (prev ? { ...prev, index } : prev))}
              onExitFrozen={() => setFrozen(null)}
              onShareIteration={(it) => {
                void loadDocs(it.pages.map((p) => p.id));
                setShareScope(it.id);
                setShareOpen(true);
              }}
            />
          ) : (
            <>
              <div className="studio-chat-head">
                <span>需求对话</span>
                {latestPending && (
                  <span
                    className="studio-chip is-on"
                    title="最新版本来自画布手改，尚未经对话确认同步"
                  >
                    待同步
                  </span>
                )}
                {!doc && (
                  <button
                    type="button"
                    className={`studio-chip${sampleEdit ? ' is-on' : ''}`}
                    onClick={() => setSampleEdit((v) => !v)}
                    title="勾选后，第一条需求会以示例为基础修改"
                  >
                    {sampleEdit ? <Check size={12} /> : <Layers size={12} />}
                    在示例上修改
                  </button>
                )}
              </div>

              <div className="studio-messages">
                {messages.map((m) => (
                  <div
                    key={m.id}
                    className={`studio-msg is-${m.role}${m.tone ? ` is-${m.tone}` : ''}`}
                  >
                    <span className="studio-msg-role">{m.role === 'user' ? '我' : 'AI'}</span>
                    <p>{m.text}</p>
                  </div>
                ))}

                {unsaved && (
                  <div className="studio-card">
                    <strong>草稿未保存</strong>
                    <p>生成的修改已保留在本页，未写入本地文档。</p>
                    <div className="studio-card-ops">
                      <button
                        type="button"
                        className="studio-primary"
                        onClick={retry}
                        disabled={busy}
                      >
                        重试保存
                      </button>
                      <button
                        type="button"
                        className="studio-ghost"
                        onClick={() => {
                          setUnsaved(null);
                          setPreset(undefined); // 丢弃后回到已保存版本的选择
                        }}
                      >
                        丢弃草稿
                      </button>
                    </div>
                  </div>
                )}

                {pending && (
                  <div className="studio-card is-warning">
                    <strong>AI 修改了已确认规则</strong>
                    <ul className="studio-diff">
                      {pending.changes.map((c) => (
                        <li key={c.ruleId}>
                          <span className="studio-diff-title">
                            #{c.number} {c.title}
                            <em className="studio-tag">
                              {c.kind === 'removed' ? '被删除' : '已修改'}
                            </em>
                          </span>
                          <p className="studio-diff-line">原：{summarize(c.before, 60)}</p>
                          {c.kind === 'changed' && (
                            <p className="studio-diff-line">新：{summarize(c.after, 60)}</p>
                          )}
                        </li>
                      ))}
                    </ul>
                    <div className="studio-card-ops">
                      <button
                        type="button"
                        className="studio-primary"
                        onClick={approve}
                        disabled={busy}
                      >
                        批准并写入
                      </button>
                      <button
                        type="button"
                        className="studio-ghost"
                        onClick={reject}
                        disabled={busy}
                      >
                        拒绝
                      </button>
                    </div>
                  </div>
                )}
                <div ref={endRef} />
              </div>

              <div className="studio-composer">
                <div
                  className="studio-preset"
                  onBlur={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setPresetOpen(false);
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && presetOpen) {
                      e.stopPropagation();
                      setPresetOpen(false);
                      presetBtn.current?.focus();
                    }
                  }}
                >
                  <button
                    ref={presetBtn}
                    type="button"
                    className={`studio-preset-btn${activePreset ? ' is-on' : ''}`}
                    aria-expanded={presetOpen}
                    aria-label="设计系统"
                    onClick={() => setPresetOpen((v) => !v)}
                    disabled={presetLocked({
                      busy,
                      saving,
                      pending: pending !== null,
                      unsaved: unsaved !== null,
                      frozen: frozenRef !== null,
                    })}
                  >
                    <Palette size={13} />
                    <span>{presetLabel}</span>
                    <ChevronDown size={12} />
                  </button>
                  {presetOpen && (
                    <div className="studio-preset-menu" role="group" aria-label="设计系统">
                      <button
                        type="button"
                        aria-pressed={activePreset === null}
                        data-preset="none"
                        className={`studio-preset-opt${activePreset === null ? ' is-on' : ''}`}
                        onClick={() => pickPreset(null)}
                      >
                        <span>不指定</span>
                        <em>沿用对话默认风格</em>
                      </button>
                      {PRESETS.map((p) => (
                        <button
                          key={p.id}
                          type="button"
                          aria-pressed={activePreset === p.id}
                          data-preset={p.id}
                          className={`studio-preset-opt${activePreset === p.id ? ' is-on' : ''}`}
                          onClick={() => pickPreset(p.id)}
                        >
                          <span>{p.label}</span>
                          <em>{p.description}</em>
                        </button>
                      ))}
                      <p className="studio-preset-note">发送后生效，后续修改沿用该版本的选择。</p>
                    </div>
                  )}
                </div>
                <textarea
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  placeholder={doc ? '继续描述要调整的需求…' : '第一条需求会新建一个设计…'}
                  rows={3}
                />
                <div className="studio-composer-bar">
                  <StudioModelPicker model={model} onSettings={onSettings} />
                  <button type="button" className="studio-link" onClick={onSettings}>
                    配置
                  </button>
                  <span className="studio-spacer" />
                  {busy ? (
                    <button type="button" className="studio-ghost" onClick={cancel}>
                      <Square size={13} /> 取消
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="studio-primary"
                      onClick={() => void send()}
                    >
                      <Send size={13} /> 发送
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
        </aside>

        <main className="studio-canvas">
          <Canvas
            key={canvasKey}
            bundle={view}
            disabled={canvasLocked({
              busy,
              pending: pending !== null,
              frozen: frozenRef !== null,
              unsaved: unsaved !== null,
            })}
            onSave={saveFromCanvas}
            onDirty={setDirty}
            onSync={(prompt) => {
              setDraft(prompt);
              setTab('chat');
              push(
                'assistant',
                '已把同步说明填入输入框，确认后点「发送」才会调用模型，不会自动生成。',
              );
            }}
          />
        </main>
      </div>

      {shareOpen && (
        <StudioShareDialog
          options={shareOptions}
          selected={shareScope}
          summary={shareSummary}
          onSelect={setShareScope}
          onExportHtml={async () => {
            const input = await shareInput();
            if (!input) return null;
            return api.review(input);
          }}
          onPublish={async (destination) => {
            const input = await shareInput();
            if (!input) return null;
            return api.publish(input, destination);
          }}
          {...(shareTarget
            ? {}
            : {
                onZip: async () => {
                  const page = currentShareBundle();
                  return page ? api.export(page) : null;
                },
              })}
          onClose={() => setShareOpen(false)}
        />
      )}

      {leave && (
        <div className="studio-overlay">
          <div className="studio-dialog">
            <strong>还有未保存或未确认的内容</strong>
            <p>画布草稿、待确认的 AI 改动会随切换丢弃；已保存的版本不受影响。</p>
            <div className="studio-card-ops">
              <button
                type="button"
                className="studio-ghost"
                onClick={() => {
                  const next = leave.run;
                  setLeave(null);
                  setDirty(false);
                  setPending(null);
                  setUnsaved(null);
                  next();
                }}
              >
                放弃修改并继续
              </button>
              <button type="button" className="studio-primary" onClick={() => setLeave(null)}>
                留在此页
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
