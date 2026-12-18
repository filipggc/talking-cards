import { test } from "node:test";
import assert from "node:assert/strict";
import { configureOnline, joinTable } from "../../src/transport/online.ts";

test("online join sends RPC arguments through the Supabase client", async (t) => {
  const requests: { url: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = String(input);
    requests.push({ url, body: JSON.parse(String(init?.body)) });
    const data = url.includes("/auth/v1/signup")
      ? {
          access_token: "test-access-token",
          refresh_token: "test-refresh-token",
          token_type: "bearer",
          expires_in: 3600,
          user: { id: "test-user", aud: "authenticated", app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" },
        }
      : { ok: false, code: "invite_invalid" };
    return new Response(JSON.stringify(data), { status: 200, headers: { "Content-Type": "application/json" } });
  });

  configureOnline("https://example.supabase.co", "test-publishable-key");
  assert.deepEqual(await joinTable({ token: "invite", name: "Alex", tone: 2 }), { ok: false, code: "invite_invalid" });
  assert.equal(requests.length, 2);
  assert.ok(requests[1].url.endsWith("/rest/v1/rpc/tc_join_room"));
  assert.deepEqual(requests[1].body, { p_token: "invite", p_name: "Alex", p_tone: 2 });
});
