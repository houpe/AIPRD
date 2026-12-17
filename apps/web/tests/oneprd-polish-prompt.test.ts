import { describe, expect, it } from 'vitest';
import type { ProjectPrd } from '@open-design/contracts/studio';
import { buildDocPolishPrompt } from '../src/oneprd/flow-model';

const prd: ProjectPrd = {
  title: 'customers',
  background: '客户管理',
  goal: '新增客户',
  ideal: '一键完成',
  testCases: '[r1] 点击新建客户打开弹窗',
  risks: '',
  rules: [{
    id: 'r1',
    number: 1,
    title: '新建客户',
    detail: '点击按钮打开表单',
    acceptance: '表单可见',
    status: 'confirmed',
    anchor: '#createCustomer',
  }],
  nodes: [{ id: 'n1', label: '打开客户列表', ruleIds: ['r1'] }],
  edges: [],
  pending: false,
};

describe('buildDocPolishPrompt', () => {
  it('带齐页面、规则、流程与测试集上下文，并要求同步交付物', () => {
    const prompt = buildDocPolishPrompt({
      projectName: 'CRM',
      page: 'customers.html',
      title: 'customers',
      html: '<h1>customers</h1><table><tbody><tr><td><button data-page="customers.html" data-anchor="#createCustomer" data-number="1">按钮 · 新建客户</button></td></tr></tbody></table>',
      prd,
    });
    expect(prompt).toContain('页面：customers.html · customers');
    expect(prompt).not.toContain('[object Object]');
    expect(prompt).toContain('规则1「新建客户」[r1] 点击按钮打开表单');
    expect(prompt).toContain('验收：表单可见');
    expect(prompt).toContain('锚点：#createCustomer');
    expect(prompt).toContain('流程节点：打开客户列表 [r1]');
    expect(prompt).toContain('测试集引用：[r1] 点击新建客户打开弹窗');
    expect(prompt).toContain('页面目标、交互说明、业务规则、异常处理、验收标准、其他');
    expect(prompt).toContain('同步更新标注、PRD 文档、流程节点和测试集引用');
    expect(prompt).toContain('不要修改原型 HTML 文件');
  });
});
