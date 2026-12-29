/**
 * Re-registering the service's LaunchAgent.
 *
 * Pure aside from the injected command runner, process probe and clock, so
 * the launchd semantics it depends on can be simulated in a unit test.
 */

export type QuietRunResult = { ok: boolean; stdout: string; stderr: string };

export type QuietRun = (command: string, args: string[], timeoutMs?: number) => QuietRunResult;

export type ReregisterLaunchAgentInput = {
  /** Loaded instance to replace: `gui/<uid>/<label>`. */
  target: string;
  /** Domain to register in: `gui/<uid>`. */
  domain: string;
  plistPath: string;
  run: QuietRun;
  /** Whether a process id still exists. Defaults to a zero-signal `kill`. */
  isAlive?: (pid: number) => boolean;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

export type ReregisterLaunchAgentResult =
  | { ok: true; waitedForTeardownMs: number; bootstrapAttempts: number }
  | { ok: false; detail: string };

/**
 * The plist gives the supervisor an exit timeout of 5 seconds, after which
 * launchd kills it. Waiting several times that covers a slow shutdown
 * without letting a stuck one hold the installer forever.
 */
export const TEARDOWN_TIMEOUT_MS = 15_000;
const TEARDOWN_POLL_MS = 100;

/**
 * `bootstrap` can still be refused just after launchd has let go of the old
 * instance. A few spaced attempts cover that; the common case succeeds on
 * the first.
 */
const BOOTSTRAP_ATTEMPTS = 5;
const BOOTSTRAP_RETRY_MS = 400;

/**
 * Replace whatever instance of `target` launchd has loaded with a fresh
 * registration of `plistPath`.
 *
 * `bootout` only asks launchd to remove the job. Until the loaded instance
 * has actually exited, `bootstrap` is refused with "Input/output error", and
 * the job is already gone from launchd by then, so a refused `bootstrap`
 * leaves nothing at all registered. Issuing the two back to back is how an
 * upgrade over a running service ended with the service down (2026-12-29).
 *
 * A fresh install has nothing to remove: `bootout` fails there and nothing
 * is waited for. Every failure after that point is reported, because at that
 * moment the previous instance is gone and nothing else will start the
 * service.
 */
export async function reregisterLaunchAgent(input: ReregisterLaunchAgentInput): Promise<ReregisterLaunchAgentResult> {
  const run = input.run;
  const sleep = input.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  const now = input.now ?? Date.now;
  const isAlive = input.isAlive ?? ((pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  });

  // Read the running supervisor's pid before removing the job: afterwards
  // launchd no longer reports it, and it is the only remaining sign of the
  // instance still shutting down.
  const supervisorPid = parsePid(run('launchctl', ['print', input.target]).stdout);

  const teardownStartedAt = now();
  const waitedRemoval = run('launchctl', ['bootout', '--wait', input.target], TEARDOWN_TIMEOUT_MS);
  if (!waitedRemoval.ok) {
    // A launchd without `--wait` only prints its usage and removes nothing,
    // and one that stopped waiting has not reported how far it got. Ask for
    // the removal without the flag.
    run('launchctl', ['bootout', input.target]);
  }
  // A fresh install has no supervisor to watch. Otherwise `bootout` having
  // returned says nothing about the instance, so wait until it is gone.
  if (supervisorPid != null) {
    while (isAlive(supervisorPid) && now() - teardownStartedAt < TEARDOWN_TIMEOUT_MS) {
      await sleep(TEARDOWN_POLL_MS);
    }
  }
  const waitedForTeardownMs = now() - teardownStartedAt;

  const failures: string[] = [];
  let bootstrapAttempts = 0;
  for (; bootstrapAttempts < BOOTSTRAP_ATTEMPTS; bootstrapAttempts += 1) {
    const boot = run('launchctl', ['bootstrap', input.domain, input.plistPath]);
    if (boot.ok) {
      return { ok: true, waitedForTeardownMs, bootstrapAttempts: bootstrapAttempts + 1 };
    }
    failures.push(describe(boot));
    await sleep(BOOTSTRAP_RETRY_MS);
  }
  // Legacy launchctl semantics: `load` registers the plist where `bootstrap`
  // is not accepted.
  const load = run('launchctl', ['load', '-w', input.plistPath]);
  if (load.ok) {
    return { ok: true, waitedForTeardownMs, bootstrapAttempts };
  }
  failures.push(describe(load));
  return { ok: false, detail: failures.filter(Boolean).join('; ') || 'launchctl failed without output' };
}

function parsePid(printOutput: string): number | null {
  const match = /^\s*pid = (\d+)\s*$/m.exec(printOutput);
  return match ? Number(match[1]) : null;
}

function describe(result: QuietRunResult): string {
  return (result.stderr.trim() || result.stdout.trim()).split('\n')[0] ?? '';
}
