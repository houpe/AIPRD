// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { freezeDesign, previewRuntimeStateFromHtml } from '../src/oneprd/design-store';

it('builds a design runtime snapshot from static HTML when URL bridges are unavailable', () => {
  const html = '<!doctype html><html data-theme="dark"><body class="app"><main>实时页面</main></body></html>';
  const state = previewRuntimeStateFromHtml(html);
  expect(state?.bodyHtml).toContain('实时页面');
  expect(state?.htmlAttrs['data-theme']).toBe('dark');
  expect(state?.bodyAttrs.class).toBe('app');
  const frozen = freezeDesign(html, state!, 'http://127.0.0.1/project/');
  expect(frozen).toContain('实时页面');
});
