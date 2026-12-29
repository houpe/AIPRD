// The committed share viewer is embedded whole into every shared "PRD 预览"
// page, so its size is the floor under every share's size. It is a generated
// file that changes only when someone rebuilds it, which is exactly when a
// library nobody meant to ship can slip in: the diagram engine once arrived
// that way and took the viewer from 2.4 MB to 5.9 MB.
import { readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

const viewerDir = fileURLToPath(new URL('../public/oneprd-share/', import.meta.url));
const viewerJs = readFileSync(viewerDir + 'viewer.js', 'utf8');
/** Comfortably above today's 2.5 MB, far below what a stray engine costs. */
const VIEWER_MAX_BYTES = 3_200_000;

it('keeps the embedded share viewer small enough to ship inside every shared page', () => {
  expect(statSync(viewerDir + 'viewer.js').size).toBeLessThanOrEqual(VIEWER_MAX_BYTES);
  expect(statSync(viewerDir + 'viewer.css').size).toBeGreaterThan(0);
});

it('does not carry the diagram engine, which a shared page renders as source instead', () => {
  // Mermaid drags in its own parser, cytoscape and KaTeX: about 3 MB that a
  // single-file bundle cannot load on demand and a shared page never shows.
  for (const engine of ['cytoscape', 'katex', 'mermaidAPI']) {
    expect(viewerJs).not.toContain(engine);
  }
});
