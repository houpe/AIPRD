import type { Bundle } from './types';

export const sample: Bundle = {
  title: '退款审批',
  background:
    '鲸 Mall 商家后台的售后流程：客服从订单详情发起退款，金额与原因通过校验后，按 ¥5,000 阈值分给运营主管或财务总监审批。本例离开网络独立运行，只模拟流转，不产生真实退款。',
  goal: '让评审人打开就能真实走完「填写 → 校验 → 分流 → 审批 → 重置」，并把这条退款规则讲清楚，而不是看一张假数据截图。',
  html: `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>鲸 Mall 商家后台 · 退款审批</title>
<style>
  :root {
    --ink: #0f172b;
    --muted: #66748c;
    --line: #e4e9f2;
    --bg: #f4f7fb;
    --brand: #2f6bed;
    --weak: #eef4ff;
    --ok: #0c9b6e;
    --okbg: #e9f9f1;
    --warn: #b45309;
    --warnbg: #fff6e6;
    --bad: #d92d20;
  }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    background: radial-gradient(1200px 440px at 16% -240px, #e7efff 0, transparent 62%), var(--bg);
    color: var(--ink);
    font: 13.5px/1.55 -apple-system, "PingFang SC", "Microsoft YaHei", system-ui, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .topbar {
    display: flex; align-items: center; justify-content: space-between; gap: 12px;
    height: 54px; padding: 0 20px; position: sticky; top: 0; z-index: 2;
    background: rgba(255, 255, 255, 0.9); border-bottom: 1px solid var(--line);
    backdrop-filter: blur(6px);
  }
  .brand { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .logo {
    width: 27px; height: 27px; border-radius: 9px; color: #fff;
    display: flex; align-items: center; justify-content: center;
    background: linear-gradient(135deg, #3d7bf5, #67a4ff);
    box-shadow: 0 4px 10px -4px rgba(47, 107, 237, 0.75);
  }
  .brand strong { font-size: 14.5px; letter-spacing: 0.01em; }
  .brand-sub { font-size: 12px; color: var(--muted); }
  .topbar-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .demo {
    font-size: 11px; color: #1f4fa8; background: var(--weak);
    border: 1px solid #d5e3ff; border-radius: 999px; padding: 2px 9px; white-space: nowrap;
  }
  .store { font-size: 12px; color: var(--muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .wrap { max-width: 1180px; margin: 0 auto; padding: 16px 20px 22px; }
  .headline { display: flex; align-items: flex-end; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
  .crumb { margin: 0; font-size: 11px; letter-spacing: 0.06em; color: var(--muted); }
  h1 { margin: 3px 0 0; font-size: 20px; letter-spacing: -0.01em; display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .state {
    font-size: 11px; font-weight: 600; padding: 1px 9px; border-radius: 999px;
    color: var(--warn); background: var(--warnbg); border: 1px solid #f6dfb4;
  }
  .state.ok { color: var(--ok); background: var(--okbg); border-color: #bfe9d5; }
  .sub { margin: 5px 0 0; font-size: 12px; color: var(--muted); }
  .hero { text-align: right; }
  .hero span { display: block; font-size: 11px; color: var(--muted); }
  .hero strong { font-size: 21px; letter-spacing: -0.01em; font-variant-numeric: tabular-nums; }
  .grid { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.15fr); gap: 14px; margin-top: 14px; align-items: start; }
  .col { display: flex; flex-direction: column; gap: 14px; min-width: 0; }
  .card {
    min-width: 0; padding: 13px 15px; border-radius: 14px;
    background: #fff; border: 1px solid var(--line);
    box-shadow: 0 1px 2px rgba(15, 23, 43, 0.04), 0 14px 28px -24px rgba(15, 23, 43, 0.35);
  }
  .card-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 9px; }
  .card-head h2 { display: flex; align-items: center; gap: 7px; margin: 0; font-size: 13px; letter-spacing: 0.01em; }
  .ico {
    display: inline-flex; width: 22px; height: 22px; border-radius: 7px;
    align-items: center; justify-content: center; background: var(--weak); color: var(--brand);
  }
  .tag {
    font-size: 11px; color: var(--muted); background: #f5f7fb;
    border: 1px solid var(--line); border-radius: 999px; padding: 1px 8px; white-space: nowrap;
  }
  .kv { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 9px 16px; margin: 0; }
  .kv div { min-width: 0; }
  .kv dt { font-size: 11px; color: var(--muted); }
  .kv dd { margin: 1px 0 0; font-size: 12.5px; font-variant-numeric: tabular-nums; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .kv .wide { grid-column: span 2; }
  .flow { list-style: none; margin: 0; padding: 2px 0 0; }
  .step { position: relative; display: flex; gap: 9px; padding: 4px 0 8px; }
  .step:not(:last-child)::after {
    content: ""; position: absolute; left: 9.5px; top: 25px; bottom: 0;
    width: 1.5px; background: var(--line);
  }
  .dot {
    position: relative; z-index: 1; flex: 0 0 20px; width: 20px; height: 20px;
    display: flex; align-items: center; justify-content: center; border-radius: 50%;
    font-size: 10.5px; font-weight: 700; color: var(--muted);
    background: #eef2f8; border: 1px solid var(--line);
  }
  .step strong { display: block; font-size: 12.5px; line-height: 20px; }
  .step p { margin: 0; font-size: 11.5px; color: var(--muted); }
  .step.on .dot { background: var(--brand); border-color: var(--brand); color: #fff; }
  .step.done .dot { background: var(--okbg); border-color: #bfe9d5; color: var(--ok); }
  .result {
    display: flex; gap: 9px; align-items: flex-start; margin-top: 8px;
    padding: 9px 12px; border-radius: 11px;
    background: #f8fafd; border: 1px dashed #d9e2f0;
  }
  .res-icon { flex: 0 0 8px; width: 8px; height: 8px; margin-top: 6px; border-radius: 50%; background: #aeb9cc; }
  .result.pending { background: #fffdf6; border-color: #f2dfb4; }
  .result.pending .res-icon { background: #d99a2b; }
  .result.ok { background: #f5fdf9; border-color: #bfe9d5; }
  .result.ok .res-icon { background: var(--ok); }
  .res-body strong { display: block; font-size: 12.5px; }
  .res-body p { margin: 3px 0 0; font-size: 11.5px; color: var(--muted); }
  .field { margin-top: 11px; }
  .card-head + .field { margin-top: 0; }
  label { display: flex; align-items: center; gap: 6px; margin-bottom: 5px; font-size: 12px; color: #3a465e; }
  .opt { font-size: 10.5px; color: var(--muted); background: #f5f7fb; border-radius: 5px; padding: 0 5px; }
  .money {
    display: flex; align-items: center; gap: 7px; padding: 0 12px; border-radius: 9px;
    background: #fbfcfe; border: 1px solid var(--line);
    transition: border-color 0.15s, box-shadow 0.15s, background 0.15s;
  }
  .money:focus-within { background: #fff; border-color: var(--brand); box-shadow: 0 0 0 3px rgba(47, 107, 237, 0.12); }
  .money.bad { border-color: var(--bad); box-shadow: 0 0 0 3px rgba(217, 45, 32, 0.1); }
  .money span { font-size: 13px; color: var(--muted); }
  .money input {
    flex: 1; min-width: 0; padding: 9px 0; border: 0; outline: 0; background: transparent;
    font-size: 15px; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--ink);
  }
  .reasons { display: flex; flex-wrap: wrap; gap: 7px; }
  .reasons button {
    min-width: 84px; padding: 6px 13px; border-radius: 8px; cursor: pointer;
    font: inherit; font-size: 12px; text-align: center; color: #33415c;
    background: #fff; border: 1px solid var(--line); transition: 0.15s;
  }
  .reasons button:hover { border-color: #b8cdf4; color: var(--brand); }
  .reasons button[aria-pressed="true"] { background: var(--weak); border-color: var(--brand); color: #1f4fa8; font-weight: 600; }
  .reasons button:disabled { opacity: 0.55; cursor: not-allowed; }
  textarea {
    width: 100%; min-width: 0; padding: 8px 11px; border-radius: 9px; resize: none;
    font: inherit; font-size: 12.5px; color: var(--ink);
    background: #fbfcfe; border: 1px solid var(--line); outline: 0;
  }
  textarea:focus { background: #fff; border-color: var(--brand); box-shadow: 0 0 0 3px rgba(47, 107, 237, 0.12); }
  .hint { margin: 6px 0 0; padding-right: 26px; font-size: 11px; color: var(--muted); }
  .hint.director { color: #1f4fa8; }
  .err { display: none; margin: 5px 0 0; font-size: 11.5px; color: var(--bad); }
  .err.show { display: block; }
  .actions { display: flex; align-items: center; gap: 9px; margin-top: 14px; flex-wrap: wrap; }
  .actions button { height: 34px; padding: 0 20px; border-radius: 9px; font: inherit; font-size: 12.5px; cursor: pointer; white-space: nowrap; transition: 0.15s; }
  .primary {
    min-width: 108px; color: #fff; border: 1px solid #2f6bed;
    background: linear-gradient(180deg, #3b7bf7, #2f6bed);
    box-shadow: 0 6px 14px -8px rgba(47, 107, 237, 0.8);
  }
  .primary:hover { filter: brightness(1.05); }
  .ghost { min-width: 80px; color: #41506a; background: #fff; border: 1px solid var(--line); }
  .ghost:hover { color: var(--brand); border-color: #b8cdf4; }
  .actions button:disabled { opacity: 0.5; cursor: not-allowed; filter: none; box-shadow: none; }
  .locked { margin-left: auto; font-size: 11px; color: var(--muted); }
  .approve {
    margin-top: 8px; height: 30px; padding: 0 14px; border-radius: 8px; cursor: pointer;
    font: inherit; font-size: 12px; color: #1f4fa8; background: #fff; border: 1px solid #c9dafb;
  }
  .approve:hover { background: var(--weak); }
  .approve:disabled { opacity: 0.5; cursor: not-allowed; }
  @media (max-width: 880px) {
    .grid { grid-template-columns: minmax(0, 1fr); }
  }
  @media (max-width: 560px) {
    .wrap { padding: 12px 12px 18px; }
    .topbar { padding: 0 12px; }
    .store { display: none; }
    .hero { text-align: left; }
    .kv { grid-template-columns: minmax(0, 1fr); }
    .kv .wide { grid-column: span 1; }
    .locked { margin-left: 0; }
  }
</style>
</head>
<body>
<div class="topbar">
  <div class="brand">
    <span class="logo" aria-hidden="true">
      <svg viewBox="0 0 24 24" width="15" height="15" fill="none">
        <path d="M4 15c2.4 0 3.4-3 5.8-3s3.4 3 5.8 3 3.4-3 4.4-3" stroke="currentColor" stroke-width="2" stroke-linecap="round"></path>
        <path d="M4 9.5c2.4 0 3.4-3 5.8-3s3.4 3 5.8 3 3.4-3 4.4-3" stroke="currentColor" stroke-width="2" stroke-linecap="round" opacity=".5"></path>
      </svg>
    </span>
    <strong>鲸 Mall</strong><span class="brand-sub">商家后台</span>
  </div>
  <div class="topbar-right">
    <span class="demo">离线示例 · 不产生真实交易</span>
    <span class="store">华东三店</span>
  </div>
</div>
<main class="wrap">
  <div class="headline">
    <div>
      <p class="crumb">订单售后 / 退款审批</p>
      <h1>退款审批 <span class="state" id="stateChip">待提交</span></h1>
      <p class="sub">订单 SO20261214-0387 · 提交后仅在本页模拟审批流转</p>
    </div>
    <div class="hero"><span>订单实付</span><strong>¥ 6,480.00</strong></div>
  </div>
  <div class="grid">
    <div class="col">
      <section class="card">
        <div class="card-head">
          <h2>
            <i class="ico" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none"><path d="M6 3h12v18l-3-2-3 2-3-2-3 2z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"></path><path d="M9 8h6M9 12h4" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"></path></svg>
            </i>
            订单信息
          </h2>
          <span class="tag">待发货</span>
        </div>
        <dl class="kv">
          <div><dt>订单号</dt><dd>SO20261214-0387</dd></div>
          <div><dt>支付方式</dt><dd>微信支付</dd></div>
          <div><dt>下单时间</dt><dd>12-14 09:05</dd></div>
          <div><dt>买家</dt><dd>张*宁 · 138****0921</dd></div>
          <div class="wide"><dt>商品</dt><dd>鲸选 · 冰感凉席 双人款 1.8m × 1</dd></div>
          <div><dt>实付金额</dt><dd>¥ 6,480.00</dd></div>
          <div><dt>售后类型</dt><dd>仅退款</dd></div>
        </dl>
      </section>
      <section class="card">
        <div class="card-head">
          <h2>
            <i class="ico" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none"><path d="M6 4v6a6 6 0 0 0 6 6h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"></path><path d="M14 12l4 4-4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path><circle cx="6" cy="4" r="2" stroke="currentColor" stroke-width="1.6"></circle></svg>
            </i>
            审批流程
          </h2>
          <span class="tag">≤ ¥5,000 免总监</span>
        </div>
        <ol class="flow">
          <li class="step" id="stepSubmit"><span class="dot">1</span><div><strong>提交申请</strong><p>校验退款金额与原因</p></div></li>
          <li class="step" id="stepRoute"><span class="dot">2</span><div><strong>金额分流</strong><p>按 ¥5,000 阈值判定审批人</p></div></li>
          <li class="step" id="stepApprove"><span class="dot">3</span><div><strong>审批</strong><p>运营主管，或转财务总监</p></div></li>
          <li class="step" id="stepDone"><span class="dot">4</span><div><strong>完成</strong><p>结果写回本页，不真实退款</p></div></li>
        </ol>
        <div class="result" id="result" data-aiprd="a6" aria-live="polite">
          <span class="res-icon" aria-hidden="true"></span>
          <div class="res-body">
            <strong id="resTitle">审批结果 · 待提交</strong>
            <p id="resText">提交后在此显示审批结果与流水号。</p>
            <button type="button" class="approve" id="approveBtn" hidden>模拟财务总监同意</button>
          </div>
        </div>
      </section>
    </div>
    <section class="card">
      <div class="card-head">
        <h2>
          <i class="ico" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none"><path d="M4 10a8 8 0 1 1 2.5 5.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"></path><path d="M4 4v6h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path></svg>
          </i>
          发起退款
        </h2>
        <span class="tag">原路退回</span>
      </div>
      <div class="field">
        <label for="amount">退款金额</label>
        <div class="money" id="moneyBox">
          <span aria-hidden="true">¥</span>
          <input id="amount" data-aiprd="a1" type="text" inputmode="decimal" placeholder="0.00" autocomplete="off" aria-describedby="amountErr">
        </div>
        <p class="hint" id="routeHint" data-aiprd="a5">审批路径：金额有效后按 ¥5,000 自动分流</p>
        <p class="err" id="amountErr" role="alert"></p>
      </div>
      <div class="field">
        <label>退款原因</label>
        <div class="reasons" data-aiprd="a2" role="group" aria-label="退款原因">
          <button type="button" data-reason="尺码不合适">尺码不合适</button>
          <button type="button" data-reason="商品破损">商品破损</button>
          <button type="button" data-reason="少件漏发">少件漏发</button>
          <button type="button" data-reason="其他原因">其他原因</button>
        </div>
        <p class="err" id="reasonErr" role="alert"></p>
      </div>
      <div class="field">
        <label for="remark">补充说明 <span class="opt">选填</span></label>
        <textarea id="remark" rows="2" placeholder="向审批人说明退款背景，最多 100 字"></textarea>
      </div>
      <div class="actions">
        <button type="button" class="primary" id="submitBtn" data-aiprd="a3">提交审批</button>
        <button type="button" class="ghost" id="resetBtn" data-aiprd="a4">重置</button>
        <span class="locked">提交后本页仅模拟流转</span>
      </div>
    </section>
  </div>
</main>
<script>
  (function () {
    var LIMIT = 5000;
    var PAID = 6480;
    var done = false;
    var reason = '';
    var serial = '';
    var $ = function (id) { return document.getElementById(id); };
    var amount = $('amount');
    var money = $('moneyBox');
    var amountErr = $('amountErr');
    var reasonErr = $('reasonErr');
    var hint = $('routeHint');
    var stateChip = $('stateChip');
    var submitBtn = $('submitBtn');
    var resetBtn = $('resetBtn');
    var approveBtn = $('approveBtn');
    var result = $('result');
    var resTitle = $('resTitle');
    var resText = $('resText');
    var pills = document.querySelectorAll('.reasons button');
    var steps = { submit: $('stepSubmit'), route: $('stepRoute'), approve: $('stepApprove'), done: $('stepDone') };

    function parseAmount() {
      var text = amount.value.trim();
      if (!text) return { err: '请输入退款金额' };
      if (!/^\\d+(\\.\\d{1,2})?$/.test(text)) return { err: '金额需为数字，且最多两位小数' };
      var value = Number(text);
      if (value <= 0) return { err: '退款金额需大于 0' };
      if (value > PAID) return { err: '不能超过订单实付 ¥6,480.00' };
      return { value: value };
    }
    function showErr(node, text) {
      node.textContent = text || '';
      node.className = text ? 'err show' : 'err';
    }
    function updateHint() {
      var parse = parseAmount();
      var director = parse.value !== undefined && parse.value > LIMIT;
      hint.textContent = '审批路径：' + (parse.err ? '金额有效后按 ¥5,000 自动分流' : director ? '将转财务总监审批' : '由运营主管审批');
      hint.className = director ? 'hint director' : 'hint';
    }
    function setStep(node, state) {
      node.className = state ? 'step ' + state : 'step';
    }
    function submit() {
      if (done) return;
      var parse = parseAmount();
      var amountText = parse.err || '';
      var reasonText = reason ? '' : '请选择退款原因';
      showErr(amountErr, amountText);
      showErr(reasonErr, reasonText);
      money.className = amountText ? 'money bad' : 'money';
      amount.setAttribute('aria-invalid', amountText ? 'true' : 'false');
      if (amountText) { amount.focus(); return; }
      if (reasonText) return;
      done = true;
      serial = 'TK' + String(Date.now()).slice(-8);
      var director = parse.value > LIMIT;
      amount.readOnly = true;
      amount.blur();
      submitBtn.disabled = true;
      var i;
      for (i = 0; i < pills.length; i++) pills[i].disabled = true;
      setStep(steps.submit, 'done');
      setStep(steps.route, 'done');
      if (director) {
        setStep(steps.approve, 'on');
        stateChip.textContent = '待财务总监审批';
        stateChip.className = 'state';
        result.className = 'result pending';
        resTitle.textContent = '已转财务总监审批';
        resText.textContent = '流水号 ' + serial + ' · 等待财务总监处理，可点击下方模拟同意。';
        approveBtn.hidden = false;
      } else {
        setStep(steps.approve, 'done');
        setStep(steps.done, 'done');
        stateChip.textContent = '已通过';
        stateChip.className = 'state ok';
        result.className = 'result ok';
        resTitle.textContent = '审批通过 · 运营主管';
        resText.textContent = '流水号 ' + serial + ' · 仅本地模拟，未发生真实退款。';
        approveBtn.hidden = true;
      }
    }
    function approve() {
      if (approveBtn.hidden) return;
      approveBtn.disabled = true;
      approveBtn.hidden = true;
      setStep(steps.approve, 'done');
      setStep(steps.done, 'done');
      stateChip.textContent = '已通过';
      stateChip.className = 'state ok';
      result.className = 'result ok';
      resTitle.textContent = '审批通过 · 财务总监';
      resText.textContent = '流水号 ' + serial + ' · 仅本地模拟，未发生真实退款。';
    }
    function reset() {
      done = false;
      reason = '';
      serial = '';
      amount.value = '';
      amount.readOnly = false;
      amount.removeAttribute('aria-invalid');
      $('remark').value = '';
      showErr(amountErr, '');
      showErr(reasonErr, '');
      money.className = 'money';
      submitBtn.disabled = false;
      approveBtn.hidden = true;
      approveBtn.disabled = false;
      var i;
      for (i = 0; i < pills.length; i++) {
        pills[i].disabled = false;
        pills[i].setAttribute('aria-pressed', 'false');
      }
      stateChip.textContent = '待提交';
      stateChip.className = 'state';
      result.className = 'result';
      resTitle.textContent = '审批结果 · 待提交';
      resText.textContent = '提交后在此显示审批结果与流水号。';
      setStep(steps.submit, '');
      setStep(steps.route, '');
      setStep(steps.approve, '');
      setStep(steps.done, '');
      updateHint();
      amount.focus();
    }
    for (var i = 0; i < pills.length; i++) {
      (function (pill) {
        pill.addEventListener('click', function () {
          reason = pill.getAttribute('data-reason') || '';
          for (var j = 0; j < pills.length; j++) pills[j].setAttribute('aria-pressed', pills[j] === pill ? 'true' : 'false');
          showErr(reasonErr, '');
        });
      })(pills[i]);
    }
    amount.addEventListener('input', function () {
      money.className = 'money';
      showErr(amountErr, '');
      updateHint();
    });
    amount.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') submit();
    });
    submitBtn.addEventListener('click', submit);
    resetBtn.addEventListener('click', reset);
    approveBtn.addEventListener('click', approve);
    updateHint();
  })();
</script>
</body>
</html>`,
  rules: [
    {
      id: 'r1',
      number: 1,
      title: '退款金额校验',
      detail:
        '退款金额必填，只能填数字且最多两位小数；须大于 0 且不超过订单实付 ¥6,480.00，超出时在输入框下方提示并阻止提交。',
      acceptance:
        '空值、非数字、三位小数、0 或超过 ¥6,480.00 均被拦截并显示对应提示，焦点回到金额输入框。',
      status: 'confirmed',
      anchor: 'a1',
    },
    {
      id: 'r2',
      number: 2,
      title: '退款原因必选',
      detail:
        '必须在尺码不合适、商品破损、少件漏发、其他原因中选择一项；未选择时提示「请选择退款原因」且不提交。',
      acceptance: '未选原因直接提交时被拦截，选中后提示消失，按钮保持可用。',
      status: 'confirmed',
      anchor: 'a2',
    },
    {
      id: 'r3',
      number: 3,
      title: '五千元审批分流',
      detail:
        '提交金额不超过 ¥5,000 由运营主管审批并直接通过；超过 ¥5,000 转财务总监审批，结果区显示当前审批人与待办状态。',
      acceptance: '输入 ¥5,000 走运营主管通过；¥5,000.01 显示待财务总监审批，并可执行总监同意。',
      status: 'confirmed',
      anchor: 'a5',
    },
    {
      id: 'r4',
      number: 4,
      title: '提交不产生真实交易',
      detail:
        '提交仅在本地模拟审批流转，给出流水号与状态，不调用任何支付或退款接口，也不发起网络请求。',
      acceptance: '提交后无网络请求，页面只更新本地状态、流水号与结果区文案。',
      status: 'draft',
      anchor: 'a3',
    },
    {
      id: 'r5',
      number: 5,
      title: '重置后的订单上下文',
      detail:
        '重置清空金额、原因、说明与提示，状态回到「待提交」；订单基础信息是否一并清空尚未确认，当前保留订单信息。',
      acceptance: '重置后表单为空、提示消失、状态回到待提交，订单信息区保持不变。',
      status: 'question',
      anchor: 'a4',
    },
    {
      id: 'r6',
      number: 6,
      title: '财务总监审批与结果',
      detail:
        '金额超过阈值时结果区出现「模拟财务总监同意」，点击后状态变为已通过并禁用再次操作；普通审批流程不出现该按钮。',
      acceptance: '超阈值提交后可点击同意，结果改为「审批通过 · 财务总监」；普通流程看不到该按钮。',
      status: 'draft',
      anchor: 'a6',
    },
  ],
  nodes: [
    { id: 'n1', label: '填写退款申请', ruleIds: ['r1', 'r2'] },
    { id: 'n2', label: '提交校验', ruleIds: ['r1', 'r2'] },
    { id: 'n3', label: '五千元分流', ruleIds: ['r3'] },
    { id: 'n4', label: '运营主管通过', ruleIds: ['r3'] },
    { id: 'n5', label: '财务总监审批', ruleIds: ['r3', 'r6'] },
    { id: 'n6', label: '完成并展示结果', ruleIds: ['r4', 'r6'] },
  ],
  edges: [
    { from: 'n1', to: 'n2', label: '提交' },
    { from: 'n2', to: 'n3', label: '校验通过' },
    { from: 'n3', to: 'n4', label: '≤ ¥5,000' },
    { from: 'n3', to: 'n5', label: '> ¥5,000' },
    { from: 'n4', to: 'n6', label: '通过' },
    { from: 'n5', to: 'n6', label: '同意' },
  ],
};
