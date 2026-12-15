// @vitest-environment jsdom
// 标注层：角标原位、点角标才开右侧清单、未命中重绑提示、关掉后 Esc 回焦角标。
import type { ComponentProps } from 'react';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StudioRule } from '@open-design/contracts/studio';

import { I18nProvider } from '../src/i18n';
import { AnnotationOverlay, RuleDock } from '../src/oneprd/AnnotationOverlay';

const rule = (over: Partial<StudioRule> & Pick<StudioRule, 'id' | 'number'>): StudioRule => ({
  title: '',
  detail: '',
  acceptance: '',
  status: 'draft',
  anchor: '',
  ...over,
});

const rules: StudioRule[] = [
  rule({ id: 'r1', number: 1, title: '加一', detail: '点击按钮加一', acceptance: '数字加一', status: 'confirmed', anchor: 'a1' }),
  rule({ id: 'r2', number: 2, title: '重置', status: 'question', anchor: 'a2' }),
  rule({ id: 'r3', number: 3, title: '文档规则' }),
];

const badges = [{ ruleId: 'r1', number: 1, x: 40, y: 20 }];

function mount(over: Partial<ComponentProps<typeof AnnotationOverlay>> = {}) {
  const props = {
    rules,
    badges,
    missing: [],
    deferred: [],
    selected: null,
    onSelect: vi.fn(),
    onLocate: vi.fn(),
    onDoc: vi.fn(),
    onFlow: vi.fn(),
    onRebind: vi.fn(),
    ...over,
  };
  // 清单只在选中时由宿主挂载：角标层与停靠清单一起渲染，和真实宿主一致。
  const view = render(
    <I18nProvider initial="zh-CN">
      <AnnotationOverlay
        badges={props.badges}
        missing={props.missing}
        deferred={props.deferred}
        selected={props.selected}
        onSelect={props.onSelect}
        onRebind={props.onRebind}
      />
      {props.selected ? (
        <RuleDock
          rules={props.rules}
          selected={props.selected}
          onSelect={props.onSelect}
          onLocate={props.onLocate}
          onDoc={props.onDoc}
          onFlow={props.onFlow}
          onRebind={props.onRebind}
        />
      ) : null}
    </I18nProvider>,
  );
  return { ...props, view };
}

afterEach(cleanup);

describe('标注层', () => {
  it('角标按收到坐标原位渲染，未选中不出清单', () => {
    mount();
    const badge = screen.getByLabelText('规则 1') as HTMLElement;
    expect(badge.style.left).toBe('40px');
    expect(badge.style.top).toBe('20px');
    expect(screen.queryByLabelText('需求清单')).toBeNull();
  });

  it('点角标只把选中交给父级', () => {
    const onSelect = vi.fn();
    mount({ onSelect });
    fireEvent.click(screen.getByLabelText('规则 1'));
    expect(onSelect).toHaveBeenCalledWith('r1');
  });

  it('选中后整份清单都在，行可切换选中，选中行单独高亮', () => {
    const onSelect = vi.fn();
    mount({ selected: 'r2', onSelect });
    const panel = screen.getByLabelText('需求清单');
    expect(within(panel).getByText('3 条')).toBeTruthy();
    for (const item of rules) expect(within(panel).getByText(item.title)).toBeTruthy();
    const on = within(panel).getByText('重置').closest('article') as HTMLElement;
    const off = within(panel).getByText('加一').closest('article') as HTMLElement;
    expect(on.dataset.selected).toBe('true');
    expect(off.dataset.selected).toBeUndefined();
    fireEvent.click(off);
    expect(onSelect).toHaveBeenCalledWith('r1');
  });

  it('清单跟着选中的行滚动到可见', () => {
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView');
    mount({ selected: 'r2' });
    expect(scroll).toHaveBeenCalled();
    scroll.mockRestore();
  });

  it('当前视图未显示的规则单独提示，不混进未命中警告', () => {
    mount({ deferred: rules.slice(0, 2) });
    expect(screen.getByText('2 条规则在当前视图未显示，打开对应弹窗后可定位')).toBeTruthy();
    expect(screen.queryByText(/未在原型中找到锚点/)).toBeNull();
  });

  it('未命中的规则只列前三条，点一条交给重绑', () => {
    const onRebind = vi.fn();
    const missing = [
      rule({ id: 'm1', number: 6, anchor: 'a6' }),
      rule({ id: 'm2', number: 7, anchor: 'a7' }),
      rule({ id: 'm3', number: 8, anchor: 'a8' }),
      rule({ id: 'm4', number: 9, anchor: 'a9' }),
    ];
    mount({ missing, onRebind });
    expect(screen.getByText(/4 条规则未在原型中找到锚点/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: '规则9' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '规则6' }));
    expect(onRebind).toHaveBeenCalledWith(missing[0]);
  });

  it('清单底部四个入口各交回整条规则，文档规则没有定位只给待关联', () => {
    const props = mount({ selected: 'r1' });
    const panel = screen.getByLabelText('需求清单');
    const row = within(panel).getByText('加一').closest('article') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: '定位原型' }));
    expect(props.onLocate).toHaveBeenCalledWith(rules[0]);
    fireEvent.click(within(row).getByRole('button', { name: 'PRD' }));
    expect(props.onDoc).toHaveBeenCalledWith(rules[0]);
    fireEvent.click(within(row).getByRole('button', { name: '流程' }));
    expect(props.onFlow).toHaveBeenCalledWith(rules[0]);
    fireEvent.click(within(row).getByRole('button', { name: '重绑' }));
    expect(props.onRebind).toHaveBeenCalledWith(rules[0]);

    const doc = within(panel).getByText('文档规则').closest('article') as HTMLElement;
    expect(within(doc).getByText('待关联')).toBeTruthy();
    expect(within(doc).queryByRole('button', { name: '定位原型' })).toBeNull();
  });

  it('状态与验收按规则真实值显示，缺省给待确认', () => {
    mount({ selected: 'r2' });
    const panel = screen.getByLabelText('需求清单');
    const row = within(panel).getByText('重置').closest('article') as HTMLElement;
    expect(within(row).getByText('待确认')).toBeTruthy();
    expect(within(row).getByText('验收：待确认')).toBeTruthy();
    expect(within(row).getByText('尚未填写条件与结果')).toBeTruthy();
  });

  it('关闭按钮收起清单并回焦原角标', () => {
    const onSelect = vi.fn();
    mount({ selected: 'r1', onSelect });
    fireEvent.click(screen.getByRole('button', { name: '关闭需求清单' }));
    expect(onSelect).toHaveBeenCalledWith(null);
    expect(document.activeElement).toBe(screen.getByLabelText('规则 1'));
  });

  it('Esc 收起清单并回焦原角标，没有选中时不动', () => {
    const onSelect = vi.fn();
    mount({ selected: 'r1', onSelect });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onSelect).toHaveBeenCalledWith(null);
    expect(document.activeElement).toBe(screen.getByLabelText('规则 1'));

    cleanup();
    const idle = vi.fn();
    mount({ onSelect: idle });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(idle).not.toHaveBeenCalled();
  });

  it('英文宿主下文案跟着换，不落中文', () => {
    render(
      <I18nProvider initial="en">
        <AnnotationOverlay badges={badges} missing={[]} selected="r1" onSelect={vi.fn()} onRebind={vi.fn()} />
        <RuleDock
          rules={rules}
          selected="r1"
          onSelect={vi.fn()}
          onLocate={vi.fn()}
          onDoc={vi.fn()}
          onFlow={vi.fn()}
          onRebind={vi.fn()}
        />
      </I18nProvider>,
    );
    const panel = screen.getByLabelText('Requirement list');
    const row = within(panel).getByText('加一').closest('article') as HTMLElement;
    expect(within(row).getByRole('button', { name: 'Locate in prototype' })).toBeTruthy();
  });
});
