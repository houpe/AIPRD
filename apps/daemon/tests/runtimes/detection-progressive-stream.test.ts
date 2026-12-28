import { test } from 'vitest';
import {
  AGENT_DEFS,
  assert,
  chmodSync,
  detectAgents,
  detectAgentsStream,
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
  withEnvSnapshot,
  writeFileSync,
} from './helpers/test-helpers.js';
import { getRememberedLiveModels, resetLiveModelsForTests } from '../../src/runtimes/models.js';
import type { DetectedAgent } from '../../src/runtimes/types.js';

const posixTest = process.platform === 'win32' ? test.skip : test;

// Only a completed `cursor-agent models` listing ever prints this id; the
// static fallback list does not carry it.
const LIVE_ONLY_MODEL_ID = 'fixture-live-only';

// A `cursor-agent` whose `models` listing blocks for as long as `hold` exists.
// Every other probe it is asked (`--version`, `status`) answers at once, so the
// listing is the only thing a scan can be waiting on.
function writeSlowListingCursorAgent(dir: string, hold: string): void {
  const bin = join(dir, 'cursor-agent');
  writeFileSync(
    bin,
    `#!/bin/sh\n` +
      `if [ "$1" = "--version" ]; then echo "2026.05.07-test"; exit 0; fi\n` +
      `if [ "$1" = "status" ]; then echo "Authenticated"; exit 0; fi\n` +
      `if [ "$1" = "models" ]; then\n` +
      `  while [ -f "${hold}" ]; do sleep 0.02; done\n` +
      `  echo "${LIVE_ONLY_MODEL_ID}"; exit 0\n` +
      `fi\n` +
      `exit 0\n`,
  );
  chmodSync(bin, 0o755);
}

// A scan's progress is driven by child processes starting and exiting, which
// a test clock cannot advance — so this waits for the observable instead. The
// bound only turns a hung scan into a failure.
async function until(condition: () => boolean, timeoutMs = 10_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('condition was not met before the deadline');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

function drain(
  stream: AsyncIterable<DetectedAgent>,
  into: DetectedAgent[],
): Promise<void> {
  return (async () => {
    for await (const agent of stream) {
      into.push(agent);
    }
  })();
}

function cursorRecords(published: DetectedAgent[]): DetectedAgent[] {
  return published.filter((agent) => agent.id === 'cursor-agent');
}

// The `index`-th cursor-agent record a scan published.
function cursorRecord(published: DetectedAgent[], index = 0): DetectedAgent {
  const record = cursorRecords(published)[index];
  assert.ok(record, `cursor-agent record ${index} was not published`);
  return record;
}

posixTest('a progressive scan publishes a slow-listing agent before its catalog, then the catalog', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-diag-progressive-first-'));
  try {
    resetLiveModelsForTests();
    await withEnvSnapshot(['PATH', 'OD_AGENT_HOME'], async () => {
      const hold = join(dir, 'hold');
      writeSlowListingCursorAgent(dir, hold);
      writeFileSync(hold, '');
      process.env.PATH = dir;
      process.env.OD_AGENT_HOME = dir;

      const published: DetectedAgent[] = [];
      let settled = false;
      const scan = drain(
        detectAgentsStream({}, {
          modelListingBudgetMs: 200,
          onSettled: () => {
            settled = true;
          },
        }),
        published,
      );

      await until(() => settled);
      const firstPass = cursorRecord(published);
      assert.equal(cursorRecords(published).length, 1, 'the first pass publishes the agent once');
      assert.equal(firstPass.available, true);
      assert.equal(
        firstPass.modelsSource,
        'fallback',
        'nothing was ever listed, so the built-in hints stand in',
      );
      assert.ok(!firstPass.models.some((model) => model.id === LIVE_ONLY_MODEL_ID));
      assert.deepEqual(
        getRememberedLiveModels('cursor-agent'),
        [],
        'a stand-in catalog must not become the remembered one',
      );

      rmSync(hold);
      await scan;

      const refreshed = cursorRecord(published, 1);
      assert.equal(cursorRecords(published).length, 2, 'the listed catalog is published as a follow-up');
      assert.equal(refreshed.modelsSource, 'live');
      assert.ok(refreshed.models.some((model) => model.id === LIVE_ONLY_MODEL_ID));
      assert.ok(
        getRememberedLiveModels('cursor-agent').some((model) => model.id === LIVE_ONLY_MODEL_ID),
        'only the completed listing replaces the remembered catalog',
      );
    });
  } finally {
    resetLiveModelsForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});

posixTest('a progressive scan republishes the last live catalog while the new listing is still running', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-diag-progressive-warm-'));
  try {
    resetLiveModelsForTests();
    await withEnvSnapshot(['PATH', 'OD_AGENT_HOME'], async () => {
      const hold = join(dir, 'hold');
      writeSlowListingCursorAgent(dir, hold);
      process.env.PATH = dir;
      process.env.OD_AGENT_HOME = dir;

      // An unheld listing completes and is remembered as the CLI's own catalog.
      await detectAgents();
      writeFileSync(hold, '');

      const published: DetectedAgent[] = [];
      let settled = false;
      const scan = drain(
        detectAgentsStream({}, {
          modelListingBudgetMs: 200,
          onSettled: () => {
            settled = true;
          },
        }),
        published,
      );
      await until(() => settled);

      const firstPass = cursorRecord(published);
      assert.equal(firstPass.modelsSource, 'live', 'the catalog last listed is what stands in');
      assert.ok(firstPass.models.some((model) => model.id === LIVE_ONLY_MODEL_ID));

      rmSync(hold);
      await scan;
    });
  } finally {
    resetLiveModelsForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});

posixTest('a progressive scan does not pass the built-in hints off as a live catalog', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-diag-progressive-fallback-'));
  try {
    resetLiveModelsForTests();
    await withEnvSnapshot(['PATH', 'OD_AGENT_HOME'], async () => {
      const hold = join(dir, 'hold');
      writeSlowListingCursorAgent(dir, hold);
      const bin = join(dir, 'cursor-agent');
      process.env.PATH = dir;
      process.env.OD_AGENT_HOME = dir;

      // The last completed listing failed, so what the UI last saw was the
      // built-in hints tagged as such.
      writeFileSync(
        bin,
        `#!/bin/sh\n` +
          `if [ "$1" = "--version" ]; then echo "2026.05.07-test"; exit 0; fi\n` +
          `if [ "$1" = "status" ]; then echo "Authenticated"; exit 0; fi\n` +
          `if [ "$1" = "models" ]; then echo "No models available for this account."; exit 0; fi\n` +
          `exit 0\n`,
      );
      chmodSync(bin, 0o755);
      const listed = cursorRecord(await detectAgents());
      assert.equal(listed.modelsSource, 'fallback');

      writeSlowListingCursorAgent(dir, hold);
      writeFileSync(hold, '');

      const published: DetectedAgent[] = [];
      let settled = false;
      const scan = drain(
        detectAgentsStream({}, {
          modelListingBudgetMs: 200,
          onSettled: () => {
            settled = true;
          },
        }),
        published,
      );
      await until(() => settled);

      const firstPass = cursorRecord(published);
      assert.equal(firstPass.modelsSource, 'fallback');
      assert.ok(!firstPass.models.some((model) => model.id === LIVE_ONLY_MODEL_ID));

      rmSync(hold);
      await scan;
    });
  } finally {
    resetLiveModelsForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});

posixTest('the default stream still waits for every listing and publishes each agent once', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'od-diag-stream-default-'));
  try {
    resetLiveModelsForTests();
    await withEnvSnapshot(['PATH', 'OD_AGENT_HOME'], async () => {
      const hold = join(dir, 'hold');
      writeSlowListingCursorAgent(dir, hold);
      writeFileSync(hold, '');
      process.env.PATH = dir;
      process.env.OD_AGENT_HOME = dir;

      const published: DetectedAgent[] = [];
      const scan = drain(detectAgentsStream(), published);

      await until(
        () => published.filter((agent) => agent.id !== 'cursor-agent').length
          === AGENT_DEFS.length - 1,
      );
      assert.deepEqual(
        cursorRecords(published),
        [],
        'an agent is not published before its listing has finished',
      );

      rmSync(hold);
      await scan;

      const only = cursorRecord(published);
      assert.equal(cursorRecords(published).length, 1);
      assert.equal(only.modelsSource, 'live');
    });
  } finally {
    resetLiveModelsForTests();
    rmSync(dir, { recursive: true, force: true });
  }
});
