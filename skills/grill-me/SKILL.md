---
name: grill-me
zh_name: "需求澄清访谈"
en_name: "Grill Me"
description: |
  Run a focused design-tree interview to resolve ambiguous product decisions
  before implementation. Use whenever scope, flow, rules, exceptions or
  acceptance criteria are unclear; ask a structured questionnaire and wait
  for the user's answers.
zh_description: "实现前通过问卷澄清不清楚的需求、流程、规则和验收标准"
triggers:
  - "grill me"
  - "clarify requirements"
  - "confirm scope"
  - "澄清需求"
  - "需求确认"
  - "ask before building"
od:
  mode: utility
  category: product
  scenario: product
  example_prompt: "Use grill-me to clarify unresolved product decisions before implementing."
---

# grill-me

Resolve uncertainty before acting. Keep the interview focused on decisions
that change what gets built, not on details you can discover yourself.

## Workflow

1. Build a design tree of decisions the task depends on: user, goal, scope,
   flow, rules, exceptions and acceptance criteria.
2. Inspect the conversation, project files and tools for facts. Never ask the
   user for a fact you can verify yourself.
3. Find the current frontier: decisions whose prerequisites are already
   settled. Ask only that frontier now; leave dependent decisions for a later
   round.
4. Ask one round at a time, normally 1–3 high-impact questions. Give each
   question concrete options and a recommended answer with a short reason.
5. Use the host's `<question-form>` protocol and set `allowCustom: true` on
   every finite-choice question so the user can either select an option or
   write their own answer.
6. Stop after emitting the form. Do not call tools, edit files or start
   implementation while waiting for answers.
7. After the user answers, update the tree. If the frontier still has open
   decisions, ask the next round; otherwise summarize the shared understanding
   and continue the original task.

## Question form

Emit exactly one form per round in the user's language. Example:

```html
<question-form id="grill-me" title="确认需求范围">
{"questions":[{"id":"scope","type":"radio","label":"这次先覆盖哪些角色？（推荐：仅管理员）","required":true,"allowCustom":true,"customLabel":"自己填","customPlaceholder":"输入你自己的答案…","options":["仅管理员","管理员和运营","全部角色"]}]}
</question-form>
```

- Use `radio`, `checkbox` or `select` for finite choices.
- Always include `"allowCustom": true`, `customLabel` and `customPlaceholder`.
- Put the recommended option first and state the recommendation in the label
  or option description.
- Do not duplicate questions already answered in `[form answers — grill-me]`.
- If the user's answer creates a new material ambiguity, ask one follow-up
  round before implementing.
