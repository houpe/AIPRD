import { describe, expect, it } from 'vitest';

import {
  mergeProjectPrd,
  parseProjectPrd,
  prdMarkdown,
  reviseRule,
  type ProjectPrd,
  type StudioRule,
} from '../src/studio';

const HTML = '<button data-aiprd="submit">提交</button>';

function rule(over: Partial<StudioRule> = {}): StudioRule {
  return {
    id: 'r1',
    number: 1,
    title: '提交申请',
    detail: '用户填写表单后提交，进入待审批状态。',
    acceptance: '提交后状态为待审批。',
    status: 'draft',
    anchor: '',
    ...over,
  };
}

function prd(over: Partial<ProjectPrd> = {}): ProjectPrd {
  return {
    title: '员工请假申请',
    background: '员工需要在线提交请假单。',
    goal: '减少线下审批。',
    ideal: '',
    testCases: '',
    risks: '',
    rules: [],
    nodes: [],
    edges: [],
    pending: false,
    ...over,
  };
}

describe('parseProjectPrd', () => {
  it('修改规则保留原验收，待复核状态跨版本保留直到人工确认', () => {
    const original = rule();
    const edited = reviseRule(original, { ...original, detail: '提交前检查事由' });
    const saved = parseProjectPrd(prd({ rules: [edited] }), HTML);
    expect(saved.rules[0]).toMatchObject({ acceptance: original.acceptance, acceptancePending: true });
    const merged = mergeProjectPrd(prd({ rules: [rule({ detail: edited.detail })] }), saved, HTML);
    expect(merged.rules[0]?.acceptancePending).toBe(true);
    const confirmed = parseProjectPrd(prd({ rules: [{ ...edited, acceptancePending: false }] }), HTML);
    expect(confirmed.rules[0]?.acceptancePending).toBeUndefined();
    expect(reviseRule(original, { ...original, title: '改名' }).acceptancePending).toBeUndefined();
  });

  it('Draw.io 布局和手动节点随版本保存，AI 只改文档时保留流程', () => {
    const drawio = '<mxGraphModel><root><mxCell id="0"/></root></mxGraphModel>';
    const nodes = [{ id: 'a', label: '申请', ruleIds: ['r1'] }];
    const saved = parseProjectPrd(prd({ rules: [rule()], nodes, drawio }), HTML);
    expect(saved.drawio).toBe(drawio);
    expect(mergeProjectPrd(prd(), saved, HTML)).toMatchObject({ drawio, nodes });
    const changed = mergeProjectPrd(prd({ nodes: [{ id: 'a', label: '提交', ruleIds: [] }] }), saved, HTML);
    expect(changed).toMatchObject({ drawio, nodes: [{ ...nodes[0], label: '提交' }] });
    expect(() => parseProjectPrd({ ...saved, drawio: 1 }, HTML)).toThrow(/drawio/);
  });

  it('保存手动布局，拒绝非法坐标', () => {
    const node = { id: 'a', label: '申请', ruleIds: [], offset: { x: -30, y: 72 } };
    expect(parseProjectPrd(prd({ nodes: [node] }), HTML).nodes).toEqual([node]);
    expect(() => parseProjectPrd(prd({ nodes: [{ ...node, offset: { x: Infinity, y: 1 } }] }), HTML)).toThrow(/offset/);
  });

  it('does not carry html into the saved requirement', () => {
    const raw = { ...prd({ rules: [rule({ anchor: 'submit' })] }), html: '<p>ignored</p>' };
    const parsed = parseProjectPrd(raw, HTML);
    expect(parsed).not.toHaveProperty('html');
    expect(parsed.title).toBe('员工请假申请');
    expect(parsed.rules[0]!.anchor).toBe('submit');
  });

  it('rejects rule references that do not exist instead of guessing', () => {
    const raw = prd({
      rules: [rule()],
      nodes: [{ id: 'n1', label: '提交', ruleIds: ['r9'] }],
    });
    expect(() => parseProjectPrd(raw, HTML)).toThrow(/不存在的规则/);
  });

  it('rejects a proposal without a boolean pending flag', () => {
    const raw = { ...prd(), pending: 'yes' };
    expect(() => parseProjectPrd(raw, HTML)).toThrow(/pending/);
  });

  it('parses the optional PRD chapters and defaults legacy records to empty text', () => {
    const parsed = parseProjectPrd(
      prd({ ideal: '理想态', testCases: '用例一', risks: '风险一' }),
      HTML,
    );
    expect(parsed.ideal).toBe('理想态');
    expect(parsed.testCases).toBe('用例一');
    expect(parsed.risks).toBe('风险一');

    const legacy = { ...prd() } as Record<string, unknown>;
    delete legacy['ideal'];
    delete legacy['testCases'];
    delete legacy['risks'];
    const old = parseProjectPrd(legacy, HTML);
    expect(old.ideal).toBe('');
    expect(old.testCases).toBe('');
    expect(old.risks).toBe('');
  });
});

describe('mergeProjectPrd', () => {
  it('keeps the confirmed clause and demotes the rewrite to a draft suggestion', () => {
    const current = prd({ rules: [rule({ status: 'confirmed' })] });
    const next = prd({
      rules: [rule({ detail: '改为提交后自动通过。', status: 'confirmed' })],
    });

    const merged = mergeProjectPrd(next, current, HTML);

    expect(merged.rules[0]!.status).toBe('confirmed');
    expect(merged.rules[0]!.detail).toBe('用户填写表单后提交，进入待审批状态。');
    expect(merged.suggestions?.map((item) => item.detail)).toContain('改为提交后自动通过。');
    expect(merged.suggestions?.[0]!.status).toBe('draft');
  });

  it('keeps existing PRD chapters when a proposal leaves them empty', () => {
    const current = prd({ ideal: '旧理想', testCases: '旧用例', risks: '旧风险' });
    const next = prd({ ideal: '', testCases: '', risks: '' });
    const merged = mergeProjectPrd(next, current, HTML);
    expect(merged.ideal).toBe('旧理想');
    expect(merged.testCases).toBe('旧用例');
    expect(merged.risks).toBe('旧风险');
  });

  it('renders the three chapters in PRD markdown', () => {
    const md = prdMarkdown(prd({ ideal: '理想', testCases: '用例', risks: '风险' }));
    expect(md).toContain('## AI 理想态');
    expect(md).toContain('## 测试集');
    expect(md).toContain('## 风险');
    expect(md).toContain('理想');
  });

  it('retains a clause the proposal dropped', () => {
    const current = prd({
      rules: [rule(), rule({ id: 'r2', number: 2, title: '撤销申请', status: 'confirmed' })],
    });
    const next = prd({ rules: [rule()] });

    const merged = mergeProjectPrd(next, current, HTML);

    expect(merged.rules.map((item) => item.id)).toEqual(['r1', 'r2']);
    expect(merged.rules[1]!.status).toBe('confirmed');
  });

  it('keeps a manual @ binding even when the html no longer contains it', () => {
    const current = prd({ rules: [rule({ anchor: '@#approve-btn', status: 'confirmed' })] });
    const next = prd({ rules: [rule({ anchor: '', status: 'confirmed' })] });

    const merged = mergeProjectPrd(next, current, HTML);

    expect(merged.rules[0]!.anchor).toBe('@#approve-btn');
  });

  it('keeps a data-aiprd anchor that still exists and gives new rules the next number', () => {
    const current = prd({ rules: [rule({ anchor: 'submit' })] });
    const next = prd({
      rules: [rule({ anchor: 'submit' }), rule({ id: 'r2', number: 99, status: 'confirmed' })],
    });

    const merged = mergeProjectPrd(next, current, HTML);

    expect(merged.rules[0]!.anchor).toBe('submit');
    expect(merged.rules[1]!.number).toBe(2);
    expect(merged.rules[1]!.status).toBe('draft');
  });

  it('keeps anchors for script-rendered single-file apps where the markup lives inside scripts', () => {
    const scriptHtml =
      '<div id="app"></div><script>const t = \'<button data-aiprd="submit">提交</button>\';' +
      'const anchor = r.status === "director" ? "director-approve" : "finance-approve";' +
      'el.innerHTML = `<button data-aiprd="${anchor}">通过</button>`;</script>';
    const next = prd({
      rules: [
        rule({ anchor: 'submit' }),
        rule({ id: 'r2', number: 2, anchor: 'director-approve' }),
        rule({ id: 'r3', number: 3, anchor: 'submit' }),
      ],
    });

    const merged = mergeProjectPrd(next, undefined, scriptHtml);

    expect(merged.rules.map((item) => item.anchor)).toEqual(['submit', 'director-approve', 'submit']);
  });

  it('does not invent a run id for the daemon to stamp', () => {
    const merged = mergeProjectPrd(prd({ rules: [rule()] }), undefined, HTML);
    expect(merged.runId).toBeUndefined();
    expect(mergeProjectPrd(prd({ runId: 'run-1' }), undefined, HTML).runId).toBe('run-1');
  });

  it('does not let the model rebind a confirmed element', () => {
    const html = '<button data-aiprd="submit"></button><button data-aiprd="approve"></button>';
    const current = prd({ rules: [rule({ anchor: 'submit', status: 'confirmed' })] });
    const next = prd({ rules: [rule({ anchor: 'approve', status: 'confirmed' })] });

    const merged = mergeProjectPrd(next, current, html);

    expect(merged.rules[0]!.anchor).toBe('submit');
  });

  it('keeps a binding the new html lost so the ui can ask for a rebind', () => {
    const current = prd({ rules: [rule({ anchor: 'submit', status: 'confirmed' })] });
    const next = prd({ rules: [rule({ anchor: '', status: 'confirmed' })] });

    const merged = mergeProjectPrd(next, current, '<div></div>');

    expect(merged.rules[0]!.anchor).toBe('submit');
  });

  it('retains distinct clauses for a shared element', () => {
    const current = parseProjectPrd(prd({ rules: [rule({ anchor: 'submit', category: 'question' })] }), HTML);
    const next = prd({
      rules: [rule({ anchor: 'submit' }), rule({ id: 'r2', number: 2, anchor: 'submit' })],
    });

    const merged = mergeProjectPrd(next, current, HTML);

    expect(merged.rules.map((item) => item.anchor)).toEqual(['submit', 'submit']);
    expect(merged.rules[0]!.category).toBe('question');
  });

  it('ignores model-supplied suggestions and keeps the existing pending one', () => {
    const current = prd({
      rules: [rule({ status: 'confirmed' })],
      suggestions: [rule({ detail: '旧建议', anchor: '', status: 'draft' })],
    });
    const next = prd({
      rules: [rule({ status: 'confirmed' })],
      suggestions: [rule({ id: 'fake', number: 1, status: 'confirmed' })],
    });

    const merged = mergeProjectPrd(next, current, HTML);

    expect(merged.suggestions?.map((item) => item.id)).toEqual(['r1']);
    expect(merged.suggestions?.[0]!.detail).toBe('旧建议');
    expect(merged.suggestions?.every((item) => item.status !== 'confirmed')).toBe(true);
  });

  it('round-trips through parseProjectPrd so nothing beyond the limits is saved', () => {
    const current = prd({ rules: [rule({ anchor: '@#btn', status: 'confirmed' })] });
    const next = prd({
      rules: [rule({ detail: '新写法', status: 'confirmed' }), rule({ id: 'r2', number: 2 })],
    });

    const merged = mergeProjectPrd(next, current, HTML);

    expect(parseProjectPrd(merged, HTML)).toEqual(merged);
  });

  it('rejects an over-limit clause instead of persisting it', () => {
    const next = prd({ rules: [rule({ detail: 'x'.repeat(20_001) })] });
    expect(() => mergeProjectPrd(next, undefined, HTML)).toThrow(/超过/);
  });
});
