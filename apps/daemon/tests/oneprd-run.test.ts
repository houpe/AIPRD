import fs from 'node:fs';
import { describe, expect, it } from 'vitest';

import { STUDIO_PRESETS, studioPresetPrompt } from '@open-design/contracts/studio';
import { renderOneprdRequirementDirective } from '@open-design/contracts';

import { finalTurnSegment, parseOneprdPages, readPrdRun, shouldCollectOneprd } from '../src/oneprd-run.js';

function page(prdPath: string, extra: Record<string, unknown> = {}) {
  return {
    path: prdPath,
    pending: true,
    title: '员工请假申请',
    background: '',
    goal: '',
    rules: [
      {
        id: 'r1',
        number: 1,
        title: '提交申请',
        detail: '填写请假类型与时间',
        acceptance: '提交后进入审批',
        status: 'draft',
        anchor: 'submit',
      },
    ],
    nodes: [],
    edges: [],
    ...extra,
  };
}

function reply(pages: unknown[], fence = 'oneprd-json') {
  return `原型已更新。\n\n\`\`\`${fence}\n${JSON.stringify({ pages })}\n\`\`\`\n`;
}

describe('readPrdRun', () => {
  it('validates discovery, optional outputs and scoped regeneration separately', () => {
    const settings = { mode: 'generate', approach: 'explore', outputs: ['events', 'plan'] };
    expect(readPrdRun(settings)).toEqual({ ok: true, run: settings });
    expect(readPrdRun({ ...settings, outputs: ['unknown'] }).ok).toBe(false);
    expect(readPrdRun({ ...settings, approach: 'unknown' }).ok).toBe(false);
    expect(readPrdRun({ mode: 'generate', section: 'testCases' }).ok).toBe(false);
    const run = { mode: 'generate', path: 'index.html', section: 'testCases', base: { versionId: 'v1', digest: 'a'.repeat(64) } } as const;
    expect(readPrdRun(run)).toEqual({ ok: true, run });
    expect(readPrdRun({ ...run, section: 'rules' }).ok).toBe(false);
    expect(parseOneprdPages(reply([{ path: 'other.html', testCases: 'bad' }]), run).ok).toBe(false);
    expect(parseOneprdPages(reply([{ path: run.path, testCases: ' ' }]), run).ok).toBe(false);
    expect(parseOneprdPages(reply([{ path: run.path, testCases: 'case', title: 'bad' }]), run)).toEqual({
      ok: true, pages: [{ path: run.path, raw: { testCases: 'case' } }],
    });
  });

  it('keeps an ordinary turn without oneprd', () => {
    expect(readPrdRun(undefined)).toEqual({ ok: true, run: null });
  });

  it('accepts every preset on a generate turn', () => {
    for (const preset of STUDIO_PRESETS) {
      const parsed = readPrdRun({ mode: 'generate', preset: preset.id });
      expect(parsed).toEqual({ ok: true, run: { mode: 'generate', preset: preset.id } });
    }
  });

  it('refuses every extract request because no run can be held read-only', () => {
    for (const request of [
      { mode: 'extract', path: 'index.html' },
      { mode: 'extract', path: 'index.html', base: { versionId: 'v1', digest: 'a'.repeat(64) } },
    ]) {
      const parsed = readPrdRun(request);
      expect(parsed.ok).toBe(false);
      if (parsed.ok) continue;
      expect(parsed.code).toBe('ONEPRD_EXTRACT_UNSUPPORTED');
      expect(parsed.message).toContain('read-only');
    }
  });

  it('rejects an unknown mode, preset, path or base', () => {
    expect(readPrdRun({ mode: 'rewrite' }).ok).toBe(false);
    expect(readPrdRun({ mode: 'generate', preset: 'not-a-preset' }).ok).toBe(false);
    expect(readPrdRun({ mode: 'generate', path: '../escape.html' }).ok).toBe(false);
    expect(readPrdRun({ mode: 'generate', path: '/abs.html' }).ok).toBe(false);
    expect(readPrdRun({ mode: 'generate', path: 'index.html' }).ok).toBe(true);
    expect(readPrdRun({ mode: 'generate', base: { versionId: 'v1' } }).ok).toBe(false);
    expect(readPrdRun({ mode: 'generate', extra: true }).ok).toBe(false);
  });
});

describe('shouldCollectOneprd', () => {
  it('collects generated requirement records in direct and clarify approaches only', () => {
    expect(shouldCollectOneprd({ mode: 'generate', approach: 'clarify' })).toBe(true);
    expect(shouldCollectOneprd({ mode: 'generate', approach: 'direct' })).toBe(true);
    expect(shouldCollectOneprd({ mode: 'generate' })).toBe(true);
    expect(shouldCollectOneprd({ mode: 'generate', approach: 'explore' })).toBe(false);
    expect(shouldCollectOneprd({ mode: 'extract' })).toBe(false);
    expect(shouldCollectOneprd(null)).toBe(false);
  });
});

describe('finalTurnSegment', () => {
  it('drops everything before the last tool call', () => {
    const text = '先看看文件：\n\n```oneprd-json\n{"pages":[]}\n```\n最终答复没有提案。';
    expect(finalTurnSegment(text, text.indexOf('最终答复'))).toBe('最终答复没有提案。');
  });

  it('keeps the whole text when no tool call was seen', () => {
    expect(finalTurnSegment('最终答复', 0)).toBe('最终答复');
  });

  it('keeps the whole text when the mark is stale', () => {
    expect(finalTurnSegment('最终答复', 99)).toBe('最终答复');
  });
});

describe('parseOneprdPages', () => {
  it('takes only the final oneprd-json block of the turn', () => {
    const text = [
      '先看旧提案：',
      '',
      '```oneprd-json',
      JSON.stringify({ pages: [page('old.html')] }),
      '```',
      '',
      '最终提案：',
      '',
      '```oneprd-json',
      JSON.stringify({ pages: [page('a.html'), page('b.html')] }),
      '```',
    ].join('\n');
    const parsed = parseOneprdPages(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.pages.map((p) => p.path)).toEqual(['a.html', 'b.html']);
  });

  it('takes nothing when the final segment carries no block', () => {
    const text = '```oneprd-json\n{"pages":[{"path":"old.html"}]}\n```\n工具跑完之后只写了一句解释。';
    expect(parseOneprdPages(finalTurnSegment(text, text.indexOf('工具跑完')))).toEqual({ ok: true, pages: [] });
  });

  it('ignores a cancelled or truncated turn', () => {
    expect(parseOneprdPages('')).toEqual({ ok: true, pages: [] });
    expect(parseOneprdPages('正在生成……\n\n```oneprd-json\n{"pages":[{"path":"a.html"')).toEqual({
      ok: true,
      pages: [],
    });
    expect(parseOneprdPages('普通对话，没有提案。')).toEqual({ ok: true, pages: [] });
  });

  it('rejects duplicate page paths', () => {
    const parsed = parseOneprdPages(reply([page('a.html'), page('a.html')]));
    expect(parsed.ok).toBe(false);
  });

  it('retains other chapters when an optional output is absent or malformed', () => {
    const result = parseOneprdPages(reply([page('a.html', { events: 3, review: 'ok', activation: 'unexpected' })]), {
      mode: 'generate', outputs: ['events', 'review', 'plan'],
    });
    expect(result.ok && result.pages[0]?.raw).toMatchObject({ review: 'ok', events: '', plan: '' });
    expect(result.ok && result.pages[0]?.raw).not.toHaveProperty('activation');
  });

  it('rejects invalid JSON and unsafe paths', () => {
    expect(parseOneprdPages('```oneprd-json\n{ not json }\n```').ok).toBe(false);
    expect(parseOneprdPages(reply([{ ...page('a.html'), path: '../a.html' }])).ok).toBe(false);
    expect(parseOneprdPages(reply([{ ...page('a.html'), path: '' }])).ok).toBe(false);
    expect(parseOneprdPages(reply([])).ok).toBe(false);
  });
});

describe('renderOneprdRequirementDirective', () => {
  it('names the fence, keeps confirmed statuses out of the model hands and takes the request preset', () => {
    const directive = renderOneprdRequirementDirective('ztocc-web');
    expect(directive).toContain('oneprd-json');
    expect(directive).toContain(studioPresetPrompt('ztocc-web'));
    expect(directive).not.toContain('```html');
    expect(renderOneprdRequirementDirective()).not.toContain(studioPresetPrompt('ztocc-web'));
  });
});

// server.ts 是 @ts-nocheck，拼提示的作用域错误只能靠源码结构守住。
describe('server.ts onePRD wiring', () => {
  const source = fs.readFileSync(new URL('../src/server.ts', import.meta.url), 'utf8');

  it('keeps oneprdSection out of composeDaemonSystemPrompt', () => {
    const start = source.indexOf('const composeDaemonSystemPrompt = async (');
    const end = source.indexOf('const prepareOdNextInitialPromptBundle =', start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    expect(source.slice(start, end)).not.toContain('oneprdSection');
  });

  it('declares oneprdSection and visibleAssistantText before the finalize closure reads them', () => {
    const startChatRun = source.indexOf('const startChatRun = async (');
    const decl = source.indexOf('const oneprdSection =');
    const use = source.indexOf('${oneprdSection}');
    expect(decl).toBeGreaterThan(startChatRun);
    expect(use).toBeGreaterThan(decl);
    const textDecl = source.indexOf('let visibleAssistantText = ');
    const closureCall = source.indexOf('await snapshotAiHtmlVersionsBeforeSuccess();');
    expect(textDecl).toBeGreaterThan(startChatRun);
    expect(closureCall).toBeGreaterThan(textDecl);
  });
});
