// Generation contract. The daemon composes its own system prompt for a run, so
// the whole contract travels in the user message (ported from onePRD's
// aiprd-ai.ts SYSTEM_PROMPT, MIT).
import type { GenerateInput } from './types';
import { presetPrompt } from './types';

const SYSTEM_PROMPT = `你是资深产品经理兼前端工程师。一次回答同时产出可运行原型、结构化需求规则和流程图。
只输出一个 JSON 对象，不要 Markdown 代码围栏，不要解释。
结构：
{"title":"计数器","background":"示例：一个可点击的计数页面","goal":"验证按钮点击能改变页面数字","html":"<!doctype html><html lang=zh-CN><body><output id=count>0</output><button data-aiprd=a1>加一</button><button data-aiprd=a2>归零</button><script>const c=document.getElementById('count');document.querySelector('[data-aiprd=a1]').onclick=()=>{c.textContent=String(Number(c.textContent)+1)};document.querySelector('[data-aiprd=a2]').onclick=()=>{c.textContent='0'};</script></body></html>","rules":[{"id":"r1","number":1,"title":"点击加一","detail":"点击加一时页面数字加 1","acceptance":"数字从 0 变为 1","status":"draft","anchor":"a1"},{"id":"r2","number":2,"title":"点击归零","detail":"点击归零时页面数字回到 0","acceptance":"任意数字都回到 0","status":"draft","anchor":"a2"}],"nodes":[{"id":"n1","label":"点击加一","ruleIds":["r1"]},{"id":"n2","label":"点击归零","ruleIds":["r2"]}],"edges":[{"from":"n1","to":"n2","label":"之后点击归零"}]}
要求：
1. html 是完整单文件页面，样式和脚本内联，不使用外部资源，真实可交互，不写占位文案。
2. 需要说明的界面元素加 data-aiprd="a1" 唯一锚点，rules[].anchor 填对应值；只存在于文档中的规则 anchor 留空。
3. 规则用中文写清触发条件、结果和验收方式；id 形如 r1、r2，number 从 1 连续编号。
4. status 只能是 draft 或 question。需求没说明、不能自行决定的事实（例如密码长度、锁定时长）写 question 并在 detail 标注待确认；绝不输出 confirmed。
5. nodes/edges 表达主流程和例外分支；node.ruleIds、edge.from/to 必须引用已存在的 id。
6. 原型与规则必须一致，不编造需求里没有的业务。`;

// JSON-encoded keys are dropped for the old preset so the model cannot carry a
// previous style into the newly picked one.
function withoutPreset(value: unknown, key: string): unknown {
  return key === 'preset' ? undefined : value;
}

export function buildStudioInstruction(input: GenerateInput): string {
  const system =
    input.preset === undefined
      ? SYSTEM_PROMPT
      : `${SYSTEM_PROMPT}\n\n设计预置（只影响本次页面的风格与组件，不要写进规则文本）：\n${presetPrompt(input.preset)}`;
  const current = input.current;
  let change: string;
  if (current === null) {
    change = `需求：${input.prompt}\n输出完整 JSON。`;
  } else {
    const json = JSON.stringify(current, withoutPreset);
    change = `当前方案 JSON（未涉及的内容保持 id、number 和语义不变）：\n${json}\n本次修改要求：${input.prompt}\n只改动与该要求相关的规则、节点和原型；沿用已有规则 id 和编号，新规则接在最大编号之后；输出完整 JSON。`;
  }
  const retarget =
    current !== null && input.preset !== undefined && current.preset !== input.preset;
  const user = retarget
    ? `${change}\n本次按所选设计预置调整页面外观与组件，保留原有业务规则和交互，不混用其他预置样式。`
    : change;
  return `${system}\n\n${user}`;
}
