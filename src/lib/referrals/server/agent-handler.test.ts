import assert from "node:assert/strict";
import test from "node:test";
import type { ToolTurn } from "@/lib/ai/gemini";
import type { AiTrace } from "@/lib/ai/trace";
import type { Model } from "../agent/loop";
import type { AgentDeps } from "../agent/tools";
import { AGENT_LIMITS, handleAgent, handleAgentStatus, MAX_AGENT_BODY_BYTES, runReferralAgent, type AgentHandlerDeps, type AgentRunView, type RunState } from "./agent-handler";

const USER = "00000000-0000-4000-8000-000000000001";
const RUN = "11111111-1111-4111-8111-111111111111";
const NOW = new Date("2026-12-07T18:00:00Z");
const VIEW: AgentRunView = { reason: "done", summary: "ok", drafts: [], steps: [{ index: 1, calls: [{ name: "list_due_asks", outcome: "ok" }] }], toolCalls: 1, tokens: 100, elapsedMs: 10 };

// An in-memory run store plus a `schedule` that keeps the background work so a test can wait for it.
function deps(over: Partial<AgentHandlerDeps> & { runs?: [number, number]; running?: boolean } = {}) {
  const ran: { userId: string; runId: string; useStyle: boolean; useSearch: boolean; useRules: boolean }[] = [];
  const store = new Map<string, RunState>();
  const pending: Promise<void>[] = [];
  const d: AgentHandlerDeps = {
    apiKey: "k",
    getUserId: async () => USER,
    now: () => NOW,
    countRunsSince: async (_u, since) => (over.runs ?? [0, 0])[Date.parse(since) === NOW.getTime() - 60_000 ? 0 : 1],
    tokensSince: async () => 0,
    reserveBudget: async () => ({ ok: true }),
    startRun: async () => {
      if (over.running) return { ok: false, id: RUN };
      store.set(RUN, { id: RUN, status: "running", result: null, errorCode: null });
      return { ok: true, id: RUN };
    },
    finishRun: async (_u, id, view) => void store.set(id, { id, status: "done", result: view, errorCode: null }),
    failRun: async (_u, id, errorCode) => void store.set(id, { id, status: "failed", result: null, errorCode }),
    getRun: async (_u, id) => store.get(id) ?? null,
    // Like Next's `after`: the work starts only once the response has gone out.
    schedule: (work) => void pending.push(new Promise<void>((r) => setTimeout(r, 5)).then(work)),
    run: async (userId, runId, opts) => {
      ran.push({ userId, runId, ...opts });
      return VIEW;
    },
    ...over,
  };
  const settle = () => Promise.all(pending);
  return { d, ran, store, settle };
}
const post = (body?: unknown, headers: Record<string, string> = {}) =>
  new Request("https://example.test/api/referrals/agent", {
    method: "POST",
    headers: body === undefined ? headers : { "content-type": "application/json", ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
const get = (id: string) => new Request(`https://example.test/api/referrals/agent?run=${id}`);
const code = async (r: Response) => ((await r.json()) as { error: string }).error;

test("signed-out users get 401 and nothing runs", async () => {
  const { d, ran, settle } = deps({ getUserId: async () => null });
  const r = await handleAgent(post(), d);
  assert.equal(r.status, 401);
  await settle();
  assert.equal(ran.length, 0);
});

test("a missing API key is a 503, not a crash", async () => {
  const r = await handleAgent(post(), deps({ apiKey: undefined }).d);
  assert.equal(r.status, 503);
  assert.equal(await code(r), "not_configured");
});

test("a POST answers 202 with the run id at once; the run finishes in the background", async () => {
  const { d, ran, store, settle } = deps();
  const r = await handleAgent(post(), d);
  assert.equal(r.status, 202);
  assert.deepEqual(await r.json(), { runId: RUN, status: "running" });
  assert.equal(store.get(RUN)?.status, "running");
  await settle();
  assert.deepEqual(ran, [{ userId: USER, runId: RUN, useStyle: false, useSearch: false, useRules: false }]);
  assert.equal(store.get(RUN)?.status, "done");
});

test("while a run is already running, a second start is a 409 with the existing id and nothing new runs", async () => {
  const { d, ran, settle } = deps({ running: true });
  const r = await handleAgent(post(), d);
  assert.equal(r.status, 409);
  assert.deepEqual(await r.json(), { error: "already_running", message: "The assistant is already preparing drafts.", runId: RUN });
  await settle();
  assert.equal(ran.length, 0);
});

test("useStyle and useSearch pass through only when true; bad bodies are refused", async () => {
  const on = deps();
  await handleAgent(post({ useStyle: true, useSearch: true, useRules: true }), on.d);
  await on.settle();
  assert.equal(on.ran[0].useStyle, true);
  assert.equal(on.ran[0].useSearch, true);
  assert.equal(on.ran[0].useRules, true);
  assert.equal((await handleAgent(post({ useRules: "yes" }), deps().d)).status, 400);
  assert.equal((await handleAgent(post({ useStyle: "yes" }), deps().d)).status, 400);
  assert.equal((await handleAgent(post({ useSearch: "yes" }), deps().d)).status, 400);
  assert.equal((await handleAgent(post("{nope"), deps().d)).status, 400);
  assert.equal((await handleAgent(post({}, { "content-type": "text/plain" }), deps().d)).status, 415);
  assert.equal((await handleAgent(post({ useStyle: false, pad: "x".repeat(MAX_AGENT_BODY_BYTES) }), deps().d)).status, 413);
});

test("rate limits: per minute and per day, with Retry-After, and nothing starts", async () => {
  const minute = deps({ runs: [AGENT_LIMITS.perMinute, AGENT_LIMITS.perMinute] });
  const r = await handleAgent(post(), minute.d);
  assert.equal(r.status, 429);
  assert.ok(Number(r.headers.get("Retry-After")) > 0);
  await minute.settle();
  assert.equal(minute.ran.length, 0);
  assert.equal(minute.store.size, 0);
  const day = deps({ runs: [0, AGENT_LIMITS.perDay] });
  assert.equal((await handleAgent(post(), day.d)).status, 429);
});

test("over the daily token budget: 429 with a plain message, and no run is recorded or started", async () => {
  const over = deps({ tokensSince: async () => 300_000 });
  const r = await handleAgent(post(), over.d);
  assert.equal(r.status, 429);
  assert.equal(await code(r), "budget_exceeded");
  assert.equal(r.headers.get("Retry-After"), "3600");
  await over.settle();
  assert.equal(over.store.size, 0);
  assert.equal(over.ran.length, 0);
  // Just under the budget still runs; the window asked about is the last 24 hours.
  let since = "";
  const under = deps({ tokensSince: async (_u, s) => ((since = s), 299_999) });
  assert.equal((await handleAgent(post(), under.d)).status, 202);
  assert.equal(Date.parse(since), NOW.getTime() - 86_400_000);
  assert.equal((await handleAgent(post(), deps({ tokensSince: async () => 5, tokenBudget: 5 }).d)).status, 429);
});

test("a model that failed before doing anything marks the run failed; one stopped partway keeps what it did", async () => {
  const dead = deps({ run: async () => ({ ...VIEW, reason: "model_error", steps: [], summary: "" }) });
  assert.equal((await handleAgent(post(), dead.d)).status, 202);
  await dead.settle();
  assert.equal(dead.store.get(RUN)?.status, "failed");
  assert.equal(dead.store.get(RUN)?.errorCode, "ai_failed");
  const partial = deps({ run: async () => ({ ...VIEW, reason: "model_error" }) });
  await handleAgent(post(), partial.d);
  await partial.settle();
  assert.equal(partial.store.get(RUN)?.status, "done");
});

test("an unexpected error in the run marks it failed with a generic code and leaks no detail", async () => {
  const boom = deps({ run: async () => { throw new Error("secret detail"); } });
  const orig = console.error;
  console.error = () => {};
  await handleAgent(post(), boom.d);
  await boom.settle();
  console.error = orig;
  assert.deepEqual([boom.store.get(RUN)?.status, boom.store.get(RUN)?.errorCode], ["failed", "server_error"]);
  assert.ok(!JSON.stringify(boom.store.get(RUN)).includes("secret"));
});

test("a failure to even record the run is a generic 500", async () => {
  const orig = console.error;
  console.error = () => {};
  const r = await handleAgent(post(), deps({ startRun: async () => { throw new Error("secret detail"); } }).d);
  console.error = orig;
  assert.equal(r.status, 500);
  assert.ok(!JSON.stringify(await r.json()).includes("secret"));
});

test("status: running, then done with the result, then failed with a plain message", async () => {
  const { d, settle } = deps();
  await handleAgent(post(), d);
  assert.deepEqual(await (await handleAgentStatus(get(RUN), d)).json(), { status: "running" });
  await settle();
  const done = (await (await handleAgentStatus(get(RUN), d)).json()) as { status: string; run: AgentRunView };
  assert.equal(done.status, "done");
  assert.equal(done.run.summary, "ok");
  const dead = deps({ run: async () => ({ ...VIEW, reason: "model_error", steps: [] }) });
  await handleAgent(post(), dead.d);
  await dead.settle();
  const failed = (await (await handleAgentStatus(get(RUN), dead.d)).json()) as { status: string; error: string; message: string };
  assert.deepEqual([failed.status, failed.error], ["failed", "ai_failed"]);
  assert.match(failed.message, /template/);
});

test("status: signed-out, a bad id and an unknown run are refused", async () => {
  const { d } = deps();
  assert.equal((await handleAgentStatus(get(RUN), { ...d, getUserId: async () => null })).status, 401);
  assert.equal((await handleAgentStatus(get("not-an-id"), d)).status, 400);
  assert.equal((await handleAgentStatus(get(RUN), d)).status, 404);
});

// ---- runReferralAgent: the real tools and loop, a scripted model, in-memory deps ----
const trace = (): AiTrace => ({ feature: "t", model: "m", outcome: "ok", httpStatus: 200, latencyMs: 5, promptTokens: 50, outputTokens: 5, thinkingTokens: null, totalTokens: 55, promptChars: 1, finishReason: "STOP", requestId: null });
const callTurn = (name: string, args: Record<string, unknown> = {}): ToolTurn => ({ content: { role: "model", parts: [{ functionCall: { name, args } }] }, calls: [{ name, args }], text: "", trace: trace() });
const sayTurn = (text: string): ToolTurn => ({ content: { role: "model", parts: [{ text }] }, calls: [], text, trace: trace() });

test("the run view lists tool names and outcomes, never arguments, and shows saved drafts", async () => {
  const saves: string[] = [];
  const world: AgentDeps = {
    listDueAsks: async () => [{ askId: "a1", personName: "Sam Lee", personTitle: null, personCompany: null, company: "Acme", role: "Intern", jobRef: null, stage: "asked", nextAction: "follow_up", overdue: false, hasJd: false }],
    loadAsk: async () => null,
    listResumes: async () => [],
    loadResume: async () => null,
    saveDraft: async (a, k) => void saves.push(`${a}:${k}`),
  };
  const turns = [callTurn("list_due_asks"), callTurn("get_ask", { ask_id: "a1" }), sayTurn("Nothing to draft.")];
  let i = 0;
  const model: Model = async () => turns[i++];
  const view = await runReferralAgent(world, () => model);
  assert.equal(view.reason, "done");
  assert.deepEqual(view.steps.map((s) => s.calls.map((c) => c.name)), [["list_due_asks"], ["get_ask"], []]);
  assert.equal(view.steps[1].calls[0].outcome, "error"); // loadAsk returned null
  assert.ok(!JSON.stringify(view).includes("ask_id"));
  assert.deepEqual(view.drafts, []);
  assert.deepEqual(saves, []);
});

test("a refused AI budget stops the run before it starts", async () => {
  const { d, ran, store } = deps({ reserveBudget: async () => ({ ok: false, status: 429, code: "budget_exceeded", message: "Used up.", retryAfterSec: 3600 }) });
  const res = await handleAgent(post(), d);
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "3600");
  assert.equal(ran.length, 0);
  assert.equal([...store.values()].every((r) => r.status === "failed" && r.errorCode === "budget"), true);
});

test("a duplicate request while a run is going is not charged", async () => {
  let reserved = 0;
  const { d } = deps({ running: true, reserveBudget: async () => ((reserved += 1), { ok: true }) });
  assert.equal((await handleAgent(post(), d)).status, 409);
  assert.equal(reserved, 0);
});
