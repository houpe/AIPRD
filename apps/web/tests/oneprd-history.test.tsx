// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../src/i18n';
import { OneprdEditor } from '../src/oneprd/OneprdEditor';

const versions = [1, 2, 3].map(version => ({
  id: `v${version}`, version, label: `v${version}`, contentDigest: 'same', current: version === 3,
}));

function detail(id: string) {
  return Response.json({
    version: versions.find(v => v.id === id),
    oneprd: { title: `审批${id}`, background: '', goal: '', ideal: '', testCases: '', risks: '', rules: [], nodes: [], edges: [], pending: false },
  });
}

function mount(noPrd = false) {
  let release!: () => void;
  const delayed = new Promise<Response>(resolve => { release = () => resolve(detail('v1')); });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.endsWith('/versions')) return Response.json({ versions, prdBase: {versionId: 'v3', digest: 'same'} });
    if (url.endsWith('/v1')) return delayed;
    if (url.endsWith('/v2')) return detail('v2');
    if (url.endsWith('/v3')) return noPrd ? Response.json({version: versions[2]}) : detail('v3');
    return Response.json({deliveries: []});
  }));
  render(<I18nProvider initial="zh-CN">
    <OneprdEditor projectId="p1" path="index.html" host={null} reloadKey={0} view="history" onClose={() => {}} />
  </I18nProvider>);
  return release;
}

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('keeps the last selection when an earlier history request finishes late', async () => {
  const release = mount();
  fireEvent.click(await screen.findByRole('button', { name: 'v1' }));
  fireEvent.click(screen.getByRole('button', { name: 'v2' }));
  await screen.findByText('只读');
  await act(async () => { release(); });
  expect(screen.queryByText('审批v1')).toBeNull();
  expect(screen.getAllByText('审批v2').length).toBeGreaterThan(0);
});

it('still offers the saved history when the latest file has no requirements', async () => {
  mount(true);
  fireEvent.click(await screen.findByRole('button', { name: 'v2' }));
  await screen.findByText('只读');
  expect(screen.getAllByText('审批v2').length).toBeGreaterThan(0);
});
