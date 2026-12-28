/**
 * Host runtime contract: the onePRD requirement record a turn carries back.
 *
 * One source for every prompt path. Native daemon runs (legacy and OD Next)
 * append `renderOneprdRequirementDirective` to the composed system prompt; an
 * external/BYOK host that accepts `ChatRequest.oneprd` must do the same so the
 * reply contract cannot drift. Models never write this JSON into a file — the
 * daemon reads it from the final reply only. See `docs/prompt-composition.md`.
 *
 * Extraction needs a hard read-only run, which no runtime can promise, so the
 * daemon refuses that mode and this directive only covers generation.
 */

import { isStudioPreset, studioPresetPrompt, type PrdRun, type PrdExtra } from '../studio.js';

export const ONEPRD_JSON_FENCE = 'oneprd-json';

function renderGrillGate(includeRequirementRecord: boolean): string {
  return [
    '## onePRD confirmation gate (grill-me)',
    'Before any implementation, check for material ambiguity in the user, goal, scope, flow, business rules, exceptions or acceptance criteria. Verify facts in the conversation or project yourself; do not ask the user for facts you can inspect. Whenever user confirmation is needed, always use the questionnaire popup instead of asking in plain chat text.',
    'If any material decision is unresolved, use the bundled `grill-me` skill. It is always installed with the app, so never skip it or tell the user to install it because no user copy exists. Use its design-tree method: ask only the current frontier whose prerequisites are settled, in one round, with a concrete recommendation and short reason for each question.',
    'Emit exactly one <question-form id="grill-me" title="…"> block in the user language, with JSON like:',
    '{"questions":[{"id":"scope","type":"radio","label":"…（推荐：…）","required":true,"allowCustom":true,"customLabel":"自己填","customPlaceholder":"输入你自己的答案…","options":["…","…"]}]}',
    'For every finite-choice question, use radio, checkbox or select and explicitly set "allowCustom": true so the user can either select an option or type their own answer. Treat a custom answer as equally authoritative. Put the recommended option first when practical.',
    `When you emit this form, stop the turn immediately: do not call tools, edit or write files, generate a prototype${includeRequirementRecord ? ', or output oneprd-json' : ''}. Wait for the user. After a [form answers — grill-me] message, treat those answers as confirmed, continue the chosen approach, and do not repeat answered questions unless a new material ambiguity appears.`,
  ].join('\n');
}

const instructions: Record<PrdExtra, string> = {
  review: 'Review rules, UI, flow and tests for conflicts and gaps. Give severity, evidence and fixes.',
  plan: 'Break down implementation tasks, dependencies, milestones and acceptance gates. Flag unknown estimates.',
  events: 'List analytics events with triggers, parameters, privacy limits and success metrics.',
  experiment: 'Define A/B hypothesis, variants, population, guardrails and decision criteria.',
  activation: 'Describe the activation path, first-value milestone, drop-offs and recovery actions.',
};

export function renderOneprdRequirementDirective(preset?: string, run?: PrdRun): string {
  if (run?.approach === 'explore') {
    return [
      renderGrillGate(false),
      '',
      '## onePRD discovery only',
      'Always finish discovery through the grill-me questionnaire rather than plain prose. Summarize the user, scenario, goal, scope, exclusions and success criteria in the user language. Distinguish assumptions.',
      'Offer 2–3 distinct solutions with trade-offs. Ask the user to choose a direction using a required radio question with allowCustom:true, and recommend one with rationale.',
      'Render exactly one <question-form id="grill-me" title="Confirm scope"> (or another concise user-language title), with allowCustom:true on finite choices. Stop after </question-form>. No tools, files or implementation this turn.',
    ].join('\n');
  }
  if (run?.section) {
    const key = run.section;
    return [
      renderGrillGate(true),
      '',
      '## onePRD single chapter',
      'Only rewrite the requested chapter in the user language. Preserve the confirmed scope. Do not write files or generate a prototype.',
      instructions[key as PrdExtra] ?? 'Use concrete outcomes, rules and acceptance criteria relevant to this chapter.',
      'Prefix test cases and analytics events with the corresponding rule ID in square brackets, e.g. [r1].',
      'End with one fenced oneprd-json block containing this shape, replacing the ellipsis with nonempty text:',
      JSON.stringify({ pages: [{ path: run.path, [key]: '…' }] }),
    ].join('\n');
  }
  const lines = [
    renderGrillGate(true),
    '',
    ...(run?.approach === 'clarify' ? [
      '## onePRD clarify before generating',
      'Ask 1–3 questions about unresolved decisions affecting the flow or acceptance criteria. If scope and key decisions are clear, or the user has just supplied the answers in a [form answers — grill-me] message, do not ask again: proceed with the requirement record below. Recommend an answer with rationale.',
      '',
    ] : []),
    '## onePRD flowcharts and built-in Draw.io',
    'When the user asks for a flowchart, process diagram or flow chart without naming an output format, clarify the format first with the bundled `grill-me` question-form: one required radio question (options in the user language, recommended option first) offering the built-in Draw.io canvas (recommended) and a Mermaid Markdown document; set allowCustom:true. Stop after the form and wait for the answer. Once a [form answers — grill-me] message supplies the format, treat it as chosen and do not ask again. If the user explicitly asks for Draw.io in this app, treat that as the built-in canvas and do not ask between formats.',
    '- Built-in Draw.io: use the target HTML page\'s requirement record in `oneprd-json` to describe the diagram with `nodes` and `edges`. The host renders those nodes and edges in the project\'s built-in Draw.io canvas and preserves any existing manual `drawio` layout. Create the target HTML page first if the project has none, then include its page entry in `oneprd-json` when you add or change flow nodes or edges, even if the HTML itself did not change. Do not output raw Draw.io XML, write a standalone .drawio file, embed an online Draw.io viewer, or fetch online Draw.io.',
    '- Mermaid Markdown: create or update a project `.md` document containing a fenced ```mermaid code block for the diagram. Do not put the diagram into prototype HTML or `oneprd-json`, and do not write a standalone .drawio file.',
    '',
    '## onePRD requirement record',
    'Proceed directly with the chosen scope only after the confirmation gate passes. Carry forward discovery answers and exclusions. Keep rule IDs stable. Cross-check UI actions, flow branches and tests against the same rules. Put any remaining open decisions in the grill-me form before implementing. Prefix each test case and analytics event with its rule ID in square brackets, e.g. [r1].',
    '',
    'This turn also returns the page\'s requirement record (onePRD). It is data for the host, not a deliverable:',
    `- End your final reply with exactly one fenced code block tagged \`${ONEPRD_JSON_FENCE}\`. Never put it in a file, a version, or the HTML.`,
    '- Shape, with one entry per page you built:',
    '',
    '  ```oneprd-json',
    '  {"pages":[{"path":"index.html","pending":true,"title":"…","background":"…","goal":"…","ideal":"…","testCases":"…","risks":"…","rules":[],"nodes":[],"edges":[]}]}',
    '  ```',
    '',
    '  `path` is relative to the project root and appears once.',
    '- `background` / `goal` are the PRD background and goal. `ideal` is the AI ideal state: what the shipped experience should achieve for the user (outcomes and success signals, not implementation tasks). `testCases` lists the key test cases (happy path, boundary and error cases, one per line). `risks` lists known risks, assumptions and open questions. Write these three chapters for the page in the same turn; use an empty string when a chapter truly has nothing to say.',
    '- `rules[]` holds the page\'s requirements, one per clause:',
    '',
    '  ```json',
    '  {"id":"r1","number":1,"title":"提交请假申请","detail":"…","acceptance":"…","status":"draft","anchor":"submit"}',
    '  ```',
    '',
    '  `status` may only be `draft` or `question` — confirming a rule belongs to the user. `anchor` is the `data-aiprd` value this rule governs, or `""` when it has none.',
    '- Tag each relevant rendered element with a unique data-aiprd value. Give each value to exactly one element per page, including JavaScript-rendered elements. Several rules may share that element and anchor. Give each rule a stable unique id and category (interaction, business, exception or question).',
    '- For useful review states such as success/failure or empty/results, put data-aiprd-states="Success|Failure" on the anchored element using localized labels. Implement these states in the prototype: listen on document for the bubbling oneprd:state event, match event.target to the element and render event.detail.state. Previews must be local, reversible and free of submission or network side effects.',
    '- `nodes[]` and `edges[]` sketch the page\'s flow; both may be empty when it has no multi-step journey:',
    '',
    '  ```json',
    '  "nodes":[{"id":"n1","label":"填写申请","ruleIds":["r1"]},{"id":"n2","label":"待审批","ruleIds":["r2"]}],',
    '  "edges":[{"from":"n1","to":"n2","label":"提交"}],',
    '  ```',
    '',
    '  Node ids are local to the page and unique; every `ruleIds` entry names a rule of the same page; every edge names two node ids.',
    '- Numbers are unique and start at 1. Build or edit the prototype pages first, then list one entry per page you created or changed in this turn. Do not restate pages from earlier turns. A page whose requirement record and flow did not change gets no entry.',
    '- The host keeps existing confirmed rules and records your rewrites as suggestions, so write what the page should say now, not a diff.',
    '',
    '## onePRD page requirements document (`oneprd-doc2.json`)',
    '- Each page article in `oneprd-doc2.json` uses one fixed six-column table with headers: `页面目标`, `交互说明`, `业务规则`, `异常处理`, `验收标准`, `其他`.',
    '- Every inserted prototype control owns one table row. Put the control button, including its `data-page`, `data-anchor` and `data-number`, in the first column (`页面目标`); write concrete Chinese requirements in the other five columns.',
    '- Inserting a control must add a new row instead of appending a legacy inline control or an old h2 section layout. Keep each page article isolated: editing one page must not overwrite another page.',
    '- When a change adds or adjusts requirements, synchronize the element annotations, the page table, the PRD chapters, flow nodes and test-case references in the same turn.',
  ];
  for (const key of run?.outputs ?? []) {
    lines.push('Include the additional page field "' + key + '" as plain text. ' + instructions[key]);
  }
  if (isStudioPreset(preset)) {
    lines.push('', 'Follow this design system for the pages:', '', studioPresetPrompt(preset));
  }
  return lines.join('\n');
}
