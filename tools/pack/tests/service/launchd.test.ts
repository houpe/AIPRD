import { describe, expect, it } from "vitest";

import {
  reregisterLaunchAgent,
  TEARDOWN_TIMEOUT_MS,
  type QuietRun,
} from "@/mac/service/runtime/launchd.js";

const TARGET = "gui/502/com.onedesign.service";
const DOMAIN = "gui/502";
const PLIST = "/Users/example/Library/LaunchAgents/com.onedesign.service.plist";
const OLD_PID = 4242;

/**
 * launchd as far as this handoff can observe it, measured on a real one
 * (2026-12-29): `bootout` drops the job from launchd at once, but the loaded
 * instance keeps shutting down for a little longer, and `bootstrap` is refused
 * with "Input/output error" until it has exited. `bootout --wait` returns only
 * once the instance is gone.
 */
function fakeLaunchd(
  options: {
    loaded?: boolean;
    teardownMs?: number;
    bootoutWaitSupported?: boolean;
    refusalsAfterTeardown?: number;
    launchctlError?: string;
  } = {},
) {
  let clock = 0;
  let loaded = options.loaded ?? false;
  let instancePid: number | null = loaded ? OLD_PID : null;
  let goneAt: number | null = null;
  let refusalsLeft = options.refusalsAfterTeardown ?? 0;
  const calls: Array<{ at: number; command: string }> = [];
  const ok = (stdout = "") => ({ ok: true, stdout, stderr: "" });
  const refused = () => ({ ok: false, stdout: "", stderr: "Bootstrap failed: 5: Input/output error" });
  const startTeardown = () => {
    // The job leaves launchd immediately; the instance takes longer.
    loaded = false;
    if (instancePid != null && goneAt == null) goneAt = clock + (options.teardownMs ?? 0);
  };
  const settle = () => {
    if (goneAt != null && clock >= goneAt) {
      instancePid = null;
      goneAt = null;
    }
  };
  const run: QuietRun = (command, args) => {
    calls.push({ at: clock, command: [command, ...args].join(" ") });
    if (options.launchctlError) {
      return { ok: false, stdout: "", stderr: options.launchctlError };
    }
    const verb = args[0];
    if (verb === "print") {
      return loaded ? ok(instancePid != null ? `\tpid = ${instancePid}\n` : "") : { ok: false, stdout: "", stderr: "Could not find service" };
    }
    if (verb === "bootout") {
      if (!loaded) return { ok: false, stdout: "", stderr: "Boot-out failed: 3: No such process" };
      if (args.includes("--wait")) {
        if (options.bootoutWaitSupported === false) {
          return { ok: false, stdout: "", stderr: "Usage: launchctl bootout <domain-target> [service-path…]" };
        }
        startTeardown();
        // `--wait` returns only once the instance has exited.
        if (goneAt != null) clock = Math.max(clock, goneAt);
        settle();
        return ok();
      }
      startTeardown();
      return ok();
    }
    if (verb === "bootstrap" || verb === "load") {
      if (instancePid != null) return refused();
      if (refusalsLeft > 0) {
        refusalsLeft -= 1;
        return refused();
      }
      loaded = true;
      instancePid = OLD_PID + 1;
      return ok();
    }
    return { ok: false, stdout: "", stderr: `unexpected: ${verb}` };
  };
  const sleep = async (ms: number): Promise<void> => {
    clock += ms;
    settle();
  };
  const firstBootstrapAt = () => calls.find((call) => call.command.startsWith("launchctl bootstrap"))?.at ?? null;
  return {
    run,
    sleep,
    now: () => clock,
    clock: () => clock,
    firstBootstrapAt,
    isAlive: (pid: number) => pid === instancePid,
    isRegistered: () => loaded,
  };
}

const input = (launchd: ReturnType<typeof fakeLaunchd>) => ({
  target: TARGET,
  domain: DOMAIN,
  plistPath: PLIST,
  run: launchd.run,
  isAlive: launchd.isAlive,
  sleep: launchd.sleep,
  now: launchd.now,
});

describe("re-registering the service LaunchAgent", () => {
  it("waits for the old instance to finish shutting down before registering the new one", async () => {
    // An upgrade over the running service.
    const launchd = fakeLaunchd({ loaded: true, teardownMs: 2_300 });

    const result = await reregisterLaunchAgent(input(launchd));

    expect(result).toEqual({ ok: true, waitedForTeardownMs: 2_300, bootstrapAttempts: 1 });
    expect(launchd.firstBootstrapAt(), "bootstrap was issued while the old instance was still shutting down").toBe(2_300);
    expect(launchd.isRegistered(), "nothing was left registered to run the service").toBe(true);
  });

  it("still waits when launchd has no `bootout --wait`, by watching the old supervisor exit", async () => {
    const launchd = fakeLaunchd({ loaded: true, teardownMs: 1_700, bootoutWaitSupported: false });

    const result = await reregisterLaunchAgent(input(launchd));

    expect(result).toEqual({ ok: true, waitedForTeardownMs: 1_700, bootstrapAttempts: 1 });
    expect(launchd.firstBootstrapAt()).toBe(1_700);
    expect(launchd.isRegistered()).toBe(true);
  });

  it("has nothing to wait for on a fresh install", async () => {
    const launchd = fakeLaunchd({ loaded: false });

    const result = await reregisterLaunchAgent(input(launchd));

    expect(result).toEqual({ ok: true, waitedForTeardownMs: 0, bootstrapAttempts: 1 });
    expect(launchd.clock()).toBe(0);
    expect(launchd.isRegistered()).toBe(true);
  });

  it("retries a bootstrap that launchd refuses right after the removal", async () => {
    const launchd = fakeLaunchd({ loaded: true, teardownMs: 300, refusalsAfterTeardown: 2 });

    const result = await reregisterLaunchAgent(input(launchd));

    expect(result).toEqual({ ok: true, waitedForTeardownMs: 300, bootstrapAttempts: 3 });
    expect(launchd.isRegistered()).toBe(true);
  });

  it("gives up on an instance that never exits, and says why nothing is registered", async () => {
    // No `--wait` and a supervisor that stays alive: the pid watch must not hang.
    const launchd = fakeLaunchd({ loaded: true, teardownMs: Number.POSITIVE_INFINITY, bootoutWaitSupported: false });

    const result = await reregisterLaunchAgent(input(launchd));

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.detail).toContain("Input/output error");
    // Bounded: one teardown window, then the spaced bootstrap attempts and the legacy fallback.
    expect(launchd.clock()).toBe(TEARDOWN_TIMEOUT_MS + 5 * 400);
  });

  it("reports launchctl's own failure instead of swallowing it", async () => {
    // e.g. a sandbox that cannot reach the user's launchd domain.
    const launchd = fakeLaunchd({ launchctlError: "Could not connect to launchd: 2" });

    const result = await reregisterLaunchAgent(input(launchd));

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(result.detail).toContain("Could not connect to launchd: 2");
    expect(launchd.isRegistered()).toBe(false);
  });
});
