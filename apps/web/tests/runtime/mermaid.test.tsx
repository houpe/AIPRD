// @vitest-environment jsdom

import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { hydrateMarkdownMermaidBlocks, MermaidBlock } from '../../src/runtime/mermaid';

const mermaidMock = vi.hoisted(() => ({
  initialize: vi.fn(),
  parse: vi.fn(),
  render: vi.fn(),
}));

vi.mock('mermaid', () => ({ default: mermaidMock }));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.clearAllMocks();
});

describe('MermaidBlock', () => {
  it('configures mermaid safely and renders valid source as unique SVGs', async () => {
    mermaidMock.parse.mockResolvedValue({ diagramType: 'flowchart' });
    mermaidMock.render.mockImplementation(async (id: string) => ({
      svg: `<svg data-render-id="${id}"></svg>`,
      diagramType: 'flowchart',
    }));

    const { container } = render(
      <>
        <MermaidBlock source={'graph TD\nA-->B'} fallback={<pre data-testid="fallback-a">A</pre>} />
        <MermaidBlock source={'graph TD\nC-->D'} fallback={<pre data-testid="fallback-b">B</pre>} />
      </>,
    );

    expect(container.querySelectorAll('[data-testid^="fallback-"]').length).toBe(2);
    await waitFor(() => {
      expect(container.querySelectorAll('.md-mermaid-diagram svg').length).toBe(2);
    });

    expect(mermaidMock.initialize).toHaveBeenCalledWith(expect.objectContaining({
      startOnLoad: false,
      securityLevel: 'strict',
    }));
    const ids = mermaidMock.render.mock.calls.map(([id]) => String(id));
    expect(new Set(ids).size).toBe(2);
    expect(ids.every((id) => /^od-mermaid-[a-zA-Z0-9_-]+$/.test(id))).toBe(true);
  });

  it('keeps the readable fallback when mermaid rejects the source', async () => {
    mermaidMock.parse.mockResolvedValueOnce(false);
    const { container } = render(
      <MermaidBlock source="not a diagram" fallback={<pre>not a diagram</pre>} />,
    );

    await waitFor(() => {
      expect(mermaidMock.parse).toHaveBeenCalledWith('not a diagram', { suppressErrors: true });
    });

    expect(mermaidMock.render).not.toHaveBeenCalled();
    expect(container.querySelector('.md-mermaid-diagram')).toBeNull();
    expect(container.textContent).toContain('not a diagram');
  });

  it('keeps the readable fallback when rendering throws', async () => {
    mermaidMock.parse.mockResolvedValueOnce({ diagramType: 'flowchart' });
    mermaidMock.render.mockRejectedValueOnce(new Error('bad graph'));
    const { container } = render(
      <MermaidBlock source="graph TD\nA-->B" fallback={<pre>graph TD A--&gt; B</pre>} />,
    );

    await waitFor(() => {
      expect(mermaidMock.render).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(container.querySelector('.md-mermaid-diagram')).toBeNull();
    expect(container.textContent).toContain('graph TD A--> B');
  });

  it('ignores stale async results after the source changes', async () => {
    mermaidMock.parse.mockResolvedValue({ diagramType: 'flowchart' });
    const first = deferred<{ svg: string; diagramType: string }>();
    const second = deferred<{ svg: string; diagramType: string }>();
    mermaidMock.render.mockImplementation((_id: string, source: string) =>
      source === 'graph A' ? first.promise : second.promise,
    );

    const { container, rerender } = render(
      <MermaidBlock source="graph A" fallback={<pre>fallback A</pre>} />,
    );
    await waitFor(() => {
      expect(mermaidMock.render).toHaveBeenCalledTimes(1);
    });

    rerender(<MermaidBlock source="graph B" fallback={<pre>fallback B</pre>} />);
    await waitFor(() => {
      expect(mermaidMock.render).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      second.resolve({ svg: '<svg data-current="b"></svg>', diagramType: 'flowchart' });
      await second.promise;
    });
    await waitFor(() => {
      expect(container.querySelector('svg[data-current="b"]')).toBeTruthy();
    });

    await act(async () => {
      first.resolve({ svg: '<svg data-stale="a"></svg>', diagramType: 'flowchart' });
      await first.promise;
    });
    expect(container.querySelector('svg[data-stale]')).toBeNull();
    expect(container.querySelector('svg[data-current="b"]')).toBeTruthy();
  });
});

describe('hydrateMarkdownMermaidBlocks', () => {
  it('hydrates static placeholders and hides the source code on success', async () => {
    mermaidMock.parse.mockResolvedValue({ diagramType: 'flowchart' });
    mermaidMock.render.mockResolvedValue({
      svg: '<svg data-static="ok"></svg>',
      diagramType: 'flowchart',
    });
    const root = document.createElement('div');
    root.innerHTML =
      '<div class="markdown-code-block" data-code-language="Mermaid">' +
      '<pre data-markdown-mermaid="true"><code class="language-mermaid">graph TD\nA--&gt;B</code></pre>' +
      '</div>';
    document.body.append(root);

    const stop = hydrateMarkdownMermaidBlocks(root);
    await waitFor(() => {
      expect(root.querySelector('.markdown-mermaid-diagram svg[data-static="ok"]')).toBeTruthy();
    });
    const pre = root.querySelector<HTMLElement>('pre[data-markdown-mermaid="true"]');
    expect(pre?.hidden).toBe(true);
    expect(pre?.textContent).toContain('graph TD');
    expect(root.querySelector('.markdown-mermaid-diagram')).toBeTruthy();
    stop();
  });

  it('re-finds the placeholder when the preview re-renders before rendering finishes', async () => {
    mermaidMock.parse.mockResolvedValue({ diagramType: 'flowchart' });
    const pending = deferred<{ svg: string; diagramType: string }>();
    mermaidMock.render.mockReturnValue(pending.promise);
    const root = document.createElement('div');
    const markup =
      '<pre data-markdown-mermaid="true"><code class="language-mermaid">graph TD\nA--&gt;B</code></pre>';
    root.innerHTML = markup;
    document.body.append(root);

    const stop = hydrateMarkdownMermaidBlocks(root);
    await waitFor(() => {
      expect(mermaidMock.render).toHaveBeenCalledTimes(1);
    });

    root.innerHTML = markup;

    await act(async () => {
      pending.resolve({ svg: '<svg data-static="rerendered"></svg>', diagramType: 'flowchart' });
      await pending.promise;
    });

    await waitFor(() => {
      expect(root.querySelector('.markdown-mermaid-diagram svg[data-static="rerendered"]')).toBeTruthy();
    });
    expect(root.querySelector<HTMLElement>('pre[data-markdown-mermaid="true"]')?.hidden).toBe(true);
    stop();
  });

  it('leaves the original code visible when static hydration fails', async () => {
    mermaidMock.parse.mockResolvedValueOnce(false);
    const root = document.createElement('div');
    root.innerHTML =
      '<pre data-markdown-mermaid="true"><code class="language-mermaid">bad graph</code></pre>';
    document.body.append(root);

    const stop = hydrateMarkdownMermaidBlocks(root);
    await waitFor(() => {
      expect(mermaidMock.parse).toHaveBeenCalled();
    });

    const pre = root.querySelector<HTMLElement>('pre[data-markdown-mermaid="true"]');
    expect(root.querySelector('.markdown-mermaid-diagram')).toBeNull();
    expect(pre?.hidden).toBe(false);
    expect(pre?.textContent).toContain('bad graph');
    stop();
  });
});
