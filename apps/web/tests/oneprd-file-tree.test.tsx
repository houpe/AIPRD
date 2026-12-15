// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectFileTree, buildProjectTree } from '../src/oneprd/ProjectFileTree';
import { emptyPageMeta, type PageMeta } from '../src/oneprd/page-library';

afterEach(() => cleanup());

const files = [
  { path: 'home.html', title: '首页', kind: 'page' as const, badge: 2 },
  { path: 'flow.sketch.json', title: '流程图', kind: 'board' as const },
];

it('splits pages and boards into groups and nests folders', () => {
  const meta: PageMeta = {
    ...emptyPageMeta(),
    folders: [{ id: 'f1', name: '页面夹', scope: 'page' }],
    folderOf: { 'home.html': 'f1' },
  };
  const groups = buildProjectTree(files, meta);
  expect(groups.find((g) => g.kind === 'page')!.folders[0]!.files[0]!.path).toBe('home.html');
  expect(groups.find((g) => g.kind === 'board')!.files[0]!.path).toBe('flow.sketch.json');
});

it('creates a folder from the group add button', () => {
  const onMetaChange = vi.fn();
  render(<ProjectFileTree files={files} meta={emptyPageMeta()} editable onMetaChange={onMetaChange} />);
  fireEvent.click(screen.getByLabelText('在页面下新建文件夹'));
  fireEvent.change(screen.getByLabelText('新建文件夹名称'), { target: { value: '章节' } });
  fireEvent.submit(screen.getByLabelText('新建文件夹名称').closest('form')!);
  expect(onMetaChange).toHaveBeenCalledTimes(1);
  expect(onMetaChange.mock.calls[0]![0].folders[0]).toMatchObject({ name: '章节' });
});
