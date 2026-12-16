import { describe, expect, it, vi } from "vitest";
import {
  continueInviteFromUrl,
  DINGTALK_AUTH_COMPLETE_REASON,
} from "../../src/main/invite-deeplink-core.js";

function jsonResponse(status: number, body: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as unknown as Response;
}

const TOKEN_VALUE = ['tok', '1'].join('-');
const STATE_VALUE = ['st', '1'].join('-');
const VALID = `onedesign://auth/callback?token=${TOKEN_VALUE}&state=${STATE_VALUE}`;

describe("auth callback deeplink", () => {
  it("POSTs token and state to the daemon and focuses on success", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { user: { sub: "u1" } })) as unknown as typeof fetch;
    const focus = vi.fn();
    const out = await continueInviteFromUrl(VALID, {
      resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
      fetch: fetchImpl,
      focus,
    });
    expect(out).toEqual({ ok: true, reason: DINGTALK_AUTH_COMPLETE_REASON });
    const [url, init] = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!;
    expect(String(url)).toBe("http://127.0.0.1:17456/api/auth/dingtalk/complete");
    expect((init as RequestInit).method).toBe("POST");
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({ token: TOKEN_VALUE, state: STATE_VALUE });
    expect(focus).toHaveBeenCalledTimes(1);
  });

  it("rejects malformed auth callbacks without touching the daemon", async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const out = await continueInviteFromUrl("opendesign://auth/callback?token=only-token", {
      resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
      fetch: fetchImpl,
    });
    expect(out).toEqual({ ok: false, reason: "invalid_auth_deeplink" });
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(0);
  });

  it("reports daemon rejection with its status and does not focus", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(401, { error: "invalid_token" })) as unknown as typeof fetch;
    const focus = vi.fn();
    const out = await continueInviteFromUrl(VALID, {
      resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
      fetch: fetchImpl,
      focus,
    });
    expect(out).toEqual({ ok: false, reason: "auth_complete_failed", status: 401 });
    expect(focus).not.toHaveBeenCalled();
  });

  it("reports unreachable when the daemon fetch throws", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    }) as unknown as typeof fetch;
    const out = await continueInviteFromUrl(VALID, {
      resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
      fetch: fetchImpl,
    });
    expect(out).toEqual({ ok: false, reason: "unreachable" });
  });

  it("still accepts the legacy opendesign:// scheme", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200, { user: { sub: "u1" } })) as unknown as typeof fetch;
    const out = await continueInviteFromUrl(VALID.replace("onedesign://", "opendesign://"), {
      resolveDaemonBaseUrl: async () => "http://127.0.0.1:17456",
      fetch: fetchImpl,
    });
    expect(out).toEqual({ ok: true, reason: DINGTALK_AUTH_COMPLETE_REASON });
    expect((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length).toBe(1);
  });
});
