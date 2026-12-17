import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { AI_FEATURES, aiEnabled, readDecision, reserveAiBudget, retryHeaders } from "./budget";

type RpcResult = { data: unknown; error: { code?: string } | null };
function fake(result: RpcResult | (() => Promise<RpcResult>)) {
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const client = {
    rpc: async (fn: "reserve_ai_budget", args: { p_user_id: string; p_feature: string }) => {
      calls.push({ fn, args });
      return typeof result === "function" ? result() : result;
    },
  };
  return { client, calls };
}
const USER = "00000000-0000-4000-8000-000000000001";

test("the kill switch turns AI off only for explicit off values", () => {
  for (const v of ["false", "FALSE", "0", "off", "no", " false "]) assert.equal(aiEnabled({ AI_ENABLED: v }), false, v);
  for (const v of [undefined, "", "true", "1", "yes"]) assert.equal(aiEnabled({ AI_ENABLED: v }), true, String(v));
});

test("readDecision allows only an explicit true and maps each reason", () => {
  assert.deepEqual(readDecision({ allowed: true }), { ok: true });
  const cases: [string, number, string][] = [["rate_minute", 429, "rate_limited"], ["rate_day", 429, "rate_limited"], ["budget", 429, "budget_exceeded"], ["global", 503, "ai_paused"], ["inactive", 403, "not_activated"]];
  for (const [reason, status, code] of cases) {
    const d = readDecision({ allowed: false, reason, retry_after_sec: 60 });
    assert.equal(d.ok, false);
    if (!d.ok) assert.deepEqual([d.status, d.code, d.retryAfterSec], [status, code, 60]);
  }
});

test("readDecision refuses anything it doesn't understand", () => {
  for (const v of [null, undefined, {}, "yes", { allowed: "true" }, { allowed: 1 }, { allowed: false, reason: "new" }]) {
    const d = readDecision(v);
    assert.equal(d.ok, false, JSON.stringify(v));
    if (!d.ok) assert.equal(d.code, "unavailable");
  }
  const odd = readDecision({ allowed: false, reason: "rate_day", retry_after_sec: 9_999_999 });
  if (!odd.ok) assert.equal(odd.retryAfterSec, 86_400);
});

test("reserveAiBudget sends only the user and the feature; limits and costs are not the caller's to pass", async () => {
  const { client, calls } = fake({ data: { allowed: true }, error: null });
  assert.deepEqual(await reserveAiBudget(USER, "referral_draft", { client, env: {} }), { ok: true });
  assert.deepEqual(calls, [{ fn: "reserve_ai_budget", args: { p_user_id: USER, p_feature: "referral_draft" } }]);
});

test("with the kill switch on, nothing reaches the database", async () => {
  const { client, calls } = fake({ data: { allowed: true }, error: null });
  const d = await reserveAiBudget(USER, "extract_job", { client, env: { AI_ENABLED: "false" } });
  assert.equal(calls.length, 0);
  assert.equal(d.ok, false);
  if (!d.ok) assert.deepEqual([d.status, d.code], [503, "ai_paused"]);
});

test("a database error or a throw is a refusal, never a pass", async () => {
  const errored = await reserveAiBudget(USER, "referral_agent", { client: fake({ data: null, error: { code: "42883" } }).client, env: {} });
  assert.equal(errored.ok, false);
  const thrown = await reserveAiBudget(USER, "referral_agent", { client: fake(async () => Promise.reject(new Error("network"))).client, env: {} });
  assert.equal(thrown.ok, false);
  if (!thrown.ok) assert.equal(retryHeaders(thrown)["Retry-After"], "60");
});

test("the feature list matches the migration's policy rows", () => {
  const sql = readFileSync(join(process.cwd(), "supabase/migrations/20261216090000_create_ai_usage.sql"), "utf8");
  const seeded = [...sql.matchAll(/\('([a-z_]+)',\s*\d+,\s*\d+,\s*\d+\)/g)].map((m) => m[1]).sort();
  assert.deepEqual(seeded, [...AI_FEATURES].sort());
});

// Guard: any API route that can reach a paid model must reserve budget. A new AI route that forgets fails here.
function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    return statSync(p).isDirectory() ? routeFiles(p) : name === "route.ts" ? [p] : [];
  });
}

test("every API route that uses a model key reserves AI budget", () => {
  const offenders = routeFiles(join(process.cwd(), "src/app/api")).filter((f) => {
    const src = readFileSync(f, "utf8");
    return /(GEMINI_API_KEY|ANTHROPIC_API_KEY)/.test(src) && !src.includes("reserveAiBudget(");
  });
  assert.deepEqual(offenders, []);
});

test("only budget.ts talks to reserve_ai_budget, and it does so with the service client", () => {
  const files: string[] = [];
  const walk = (dir: string) =>
    readdirSync(dir).forEach((name) => {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name) && !/\.test\./.test(name)) files.push(p);
    });
  walk(join(process.cwd(), "src"));
  const users = files.filter((f) => readFileSync(f, "utf8").includes("reserve_ai_budget")).map((f) => f.replace(process.cwd() + "/", ""));
  assert.deepEqual(users.sort(), ["src/lib/ai/server/budget.ts", "src/types/supabase.ts"]);
  assert.match(readFileSync(join(process.cwd(), "src/lib/ai/server/budget.ts"), "utf8"), /createServiceClient\(\)/);
});
