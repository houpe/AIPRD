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

import { isStudioPreset, studioPresetPrompt } from '../studio.js';

export const ONEPRD_JSON_FENCE = 'oneprd-json';

export function renderOneprdRequirementDirective(preset?: string): string {
  const lines = [
    '## onePRD requirement record',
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
    '- Every rule that points at the page uses its own anchor: tag the element with `data-aiprd="<value>"`, give each value to exactly one element on that page, and never give two rules the same value. If the page builds its markup in JavaScript, still use the same `data-aiprd` values in the rendered output; the host checks anchors against the running prototype and asks the user to rebind any it cannot find.',
    '- `nodes[]` and `edges[]` sketch the page\'s flow; both may be empty when it has no multi-step journey:',
    '',
    '  ```json',
    '  "nodes":[{"id":"n1","label":"填写申请","ruleIds":["r1"]},{"id":"n2","label":"待审批","ruleIds":["r2"]}],',
    '  "edges":[{"from":"n1","to":"n2","label":"提交"}],',
    '  ```',
    '',
    '  Node ids are local to the page and unique; every `ruleIds` entry names a rule of the same page; every edge names two node ids.',
    '- Numbers are unique and start at 1. Build or edit the prototype pages first, then list one entry per page you created or changed in this turn. Do not restate pages from earlier turns. A page with no requirement change gets no entry.',
    '- The host keeps existing confirmed rules and records your rewrites as suggestions, so write what the page should say now, not a diff.',
  ];
  if (isStudioPreset(preset)) {
    lines.push('', 'Follow this design system for the pages:', '', studioPresetPrompt(preset));
  }
  return lines.join('\n');
}
