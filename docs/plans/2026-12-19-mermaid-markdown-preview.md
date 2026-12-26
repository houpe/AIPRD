# Mermaid Markdown Preview Implementation Plan

> **For Claude:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Render fenced `mermaid` blocks as safe SVG diagrams in Markdown previews while preserving the original Markdown source and falling back to code when rendering fails.

**Architecture:** Add one shared React Mermaid block renderer for the React Markdown path, and one shared HTML placeholder/rendering path for the static `FileViewer` renderer. Both paths recognize only fenced `mermaid` blocks and keep existing code-block behavior for all other languages. Mermaid is initialized in secure mode; invalid or incomplete input remains visible as the original code block.

**Tech Stack:** React 18, TypeScript, Mermaid, micromark, Vitest, existing Markdown renderers in `apps/web/src/runtime/markdown.tsx` and `apps/web/src/artifacts/markdown.ts`.

---

### Task 1: Add Mermaid dependency and shared rendering contract

**Files:**
- Modify: `apps/web/package.json`
- Modify: `pnpm-lock.yaml`
- Create: `apps/web/src/runtime/mermaid.tsx`
- Test: `apps/web/tests/runtime/mermaid.test.tsx`

**Step 1: Write the failing test**

Cover the observable contract: valid Mermaid input renders an SVG after the Mermaid call resolves; invalid input renders the original fenced block or an equivalent readable code fallback; Mermaid is configured with a restrictive security level.

**Step 2: Run the focused test**

Run: `pnpm --filter @open-design/web exec vitest run tests/runtime/mermaid.test.tsx`

Expected: FAIL because the shared renderer and dependency do not exist.

**Step 3: Implement the smallest renderer**

Add `mermaid` using the repository's pinned package-management convention. Configure it once with `startOnLoad: false` and a safe security level. Export a React component that renders the source as a fallback until async rendering succeeds or when Mermaid rejects the source. Use a stable unique DOM id per component instance and cancel stale async results on unmount/source changes.

**Step 4: Run the focused test**

Run: `pnpm --filter @open-design/web exec vitest run tests/runtime/mermaid.test.tsx`

Expected: PASS.

### Task 2: Integrate Mermaid blocks into the React Markdown renderer

**Files:**
- Modify: `apps/web/src/runtime/markdown.tsx:54-63,299-308`
- Modify: `apps/web/src/oneprd/ProjectPreviewPage.tsx:675`
- Test: `apps/web/tests/runtime/markdown.test.tsx` or the existing Markdown renderer test file

**Step 1: Write the failing test**

Add a Markdown rendering test asserting that a ` ```mermaid ` block produces the Mermaid block component, while a normal fenced code block remains a normal code block.

**Step 2: Run the focused test**

Run: `pnpm --filter @open-design/web exec vitest run tests/runtime/markdown.test.tsx`

Expected: FAIL because `lang === 'mermaid'` currently goes through `MarkdownCodeBlock`.

**Step 3: Implement the integration**

Map the existing parsed `lang`/`body` block directly to the shared Mermaid component. Keep the existing `syntaxHighlight` behavior for non-Mermaid code blocks. Ensure onePRD’s Markdown preview continues to call the same `renderMarkdown` path.

**Step 4: Run the focused test**

Run: `pnpm --filter @open-design/web exec vitest run tests/runtime/markdown.test.tsx`

Expected: PASS.

### Task 3: Integrate Mermaid into the static Markdown preview used by FileViewer

**Files:**
- Modify: `apps/web/src/artifacts/markdown.ts`
- Modify: `apps/web/src/components/FileViewer.tsx` only if the preview mount needs a narrow post-render hook
- Test: `apps/web/tests/components/FileViewer.markdown.test.tsx` or the nearest existing FileViewer Markdown test

**Step 1: Write the failing test**

Assert that `renderMarkdownToSafeHtml` marks Mermaid blocks for client-side hydration without altering ordinary fenced code blocks or the source text.

**Step 2: Run the focused test**

Run: `pnpm --filter @open-design/web exec vitest run tests/components/FileViewer.markdown.test.tsx`

Expected: FAIL because the static renderer currently emits every fenced block as `<pre><code>`.

**Step 3: Implement the integration**

Use a narrow placeholder element for Mermaid blocks in the static HTML renderer. After the preview is mounted, hydrate only those placeholders with the same safe Mermaid renderer, preserving the existing `baseHtml`/highlighting pipeline and returning to the original code block when rendering fails. Do not alter the editor content or scroll-sync source line mapping.

**Step 4: Run the focused test**

Run: `pnpm --filter @open-design/web exec vitest run tests/components/FileViewer.markdown.test.tsx`

Expected: PASS.

### Task 4: Validate the settled change

**Files:**
- No new files.

**Step 1: Run focused tests**

Run: `pnpm --filter @open-design/web test -- tests/runtime/mermaid.test.tsx tests/runtime/markdown.test.tsx tests/components/FileViewer.markdown.test.tsx`

Expected: PASS.

**Step 2: Run web typecheck and guard**

Run: `pnpm --filter @open-design/web typecheck && pnpm guard`

Expected: PASS. If `pnpm guard` reports unrelated pre-existing changes, record them and do not modify them.

**Step 3: Run a real browser check**

Open the Markdown preview in the existing local web runtime with one valid `flowchart LR` block and one invalid Mermaid block. Verify the valid block is an SVG diagram, the invalid block remains readable source, ordinary code blocks are unchanged, and split-view editing still works.

**Step 4: Inspect the final diff**

Run: `git diff --check && git diff -- apps/web/package.json pnpm-lock.yaml apps/web/src apps/web/tests docs/superpowers/specs docs/plans`

Expected: only the Mermaid design, dependency, renderer, integration, and focused tests are present; existing user changes remain untouched.
