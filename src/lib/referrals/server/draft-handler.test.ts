import test from "node:test";
import assert from "node:assert/strict";
import { handleDraft, MAX_DRAFT_BODY_BYTES, type DraftDeps, type DraftInputs } from "./draft-handler";
import type { ResumeFacts } from "../facts";

const USER = "00000000-0000-4000-8000-000000000001";
const ASK = "00000000-0000-4000-8000-00000000000a";
const RESUME = "00000000-0000-4000-8000-00000000000b";
const NOW = new Date("2026-12-05T18:00:00Z");

const ASK_INPUTS: DraftInputs = {
  jd: "Lumen Labs is hiring a Software Engineer Intern to build data pipelines in Python.",
  role: { company: "Lumen Labs", role: "Software Engineer Intern", jobRef: "R-24817" },
  person: { fullName: "Maya Chen", title: "Senior Software Engineer", company: "Lumen Labs", relationship: "alumni", hook: "We both went to State U" },
};
const RESUME_FACTS: ResumeFacts = {
  name: "Alex Rivera",
  school: "State U",
  facts: [
    { id: "f1", text: "Education: BS in Computer Science, State U" },
    { id: "f2", text: "Data Intern at Northwind: Built a Python pipeline that cut report time by 40%" },
  ],
};
const GOOD = {
  connection_note: "Hi Maya, fellow State U alum here. I'm applying to the Software Engineer Intern role at Lumen Labs and would love to connect.",
  ask: "Hi Maya, I'm applying for the Software Engineer Intern role (R-24817) at Lumen Labs. At Northwind I built a Python pipeline that cut report time by 40%. Would you be open to referring me? Happy to send my resume.",
  follow_up: "Hi Maya, just following up on my note about the Lumen Labs role. No worries if you're busy.",
  thank_you: "Thank you so much for the referral, Maya. I really appreciate it.",
  used_fact_ids: ["f2", "f9"],
};

function deps(over: Partial<DraftDeps> & { rows?: [number, number] } = {}) {
  const saved: { userId: string; askId: string; kinds: string[] }[] = [];
  const prompts: string[] = [];
  const d: DraftDeps = {
    apiKey: "test-key",
    getUserId: async () => USER,
    now: () => NOW,
    countDraftRowsSince: async (_u, since) => (over.rows ?? [0, 0])[Date.parse(since) === NOW.getTime() - 60_000 ? 0 : 1],
    loadAsk: async (_u, id) => (id === ASK ? ASK_INPUTS : null),
    loadResume: async (_u, id) => (id === RESUME ? RESUME_FACTS : null),
    reserveBudget: async () => ({ ok: true }),
    generate: async (p) => {
      prompts.push(p);
      return GOOD;
    },
    saveDrafts: async (userId, askId, drafts) => {
      saved.push({ userId, askId, kinds: Object.keys(drafts) });
    },
    ...over,
  };
  return { d, saved, prompts };
}
const post = (body: unknown, headers: Record<string, string> = {}) =>
  new Request("https://example.test/api/referrals/draft", {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
const valid = { askId: ASK, resumeId: RESUME };

test("drafts all four messages, saves them, and reports which resume facts were used", async () => {
  const { d, saved, prompts } = deps();
  const res = await handleDraft(post(valid), d);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.deepEqual(Object.keys(body.drafts), ["connection_note", "ask", "follow_up", "thank_you"]);
  // Unknown fact ids from the model are dropped.
  assert.deepEqual(body.basedOn, [{ id: "f2", text: RESUME_FACTS.facts[1].text }]);
  assert.deepEqual(body.warnings, []);
  assert.deepEqual(saved, [{ userId: USER, askId: ASK, kinds: ["connection_note", "ask", "follow_up", "thank_you"] }]);
  assert.match(prompts[0], /R-24817/);
  assert.match(prompts[0], /\[f2\] Data Intern at Northwind/);
  assert.equal(res.headers.get("cache-control"), "no-store");
});

test("signed-out users get 401 and nothing runs", async () => {
  const { d, saved, prompts } = deps({ getUserId: async () => null });
  assert.equal((await handleDraft(post(valid), d)).status, 401);
  assert.equal(prompts.length + saved.length, 0);
});

test("without an API key the feature says it isn't set up", async () => {
  const { d } = deps({ apiKey: undefined });
  const res = await handleDraft(post(valid), d);
  assert.equal(res.status, 503);
  assert.equal((await res.json()).error, "not_configured");
});

test("bad requests: wrong content type, oversized, bad JSON, bad ids", async () => {
  const { d, prompts } = deps();
  assert.equal((await handleDraft(post("askId=1", { "content-type": "text/plain" }), d)).status, 415);
  assert.equal((await handleDraft(post({ ...valid, pad: "x".repeat(MAX_DRAFT_BODY_BYTES) }), d)).status, 413);
  for (const body of ["{nope", "null", {}, { askId: "x", resumeId: RESUME }, { askId: ASK }, { ...valid, premium: "yes" }]) {
    assert.equal((await handleDraft(post(body), d)).status, 400, JSON.stringify(body));
  }
  assert.equal(prompts.length, 0);
});

test("rate limit counts generations (4 rows each) per minute and per day", async () => {
  const minute = deps({ rows: [20, 20] });
  const r1 = await handleDraft(post(valid), minute.d);
  assert.equal(r1.status, 429);
  assert.equal(r1.headers.get("retry-after"), "60");
  const day = deps({ rows: [0, 160] });
  const r2 = await handleDraft(post(valid), day.d);
  assert.equal(r2.status, 429);
  assert.equal(r2.headers.get("retry-after"), "3600");
  assert.equal(minute.prompts.length + day.prompts.length, 0);
  // Just under the limit is fine.
  assert.equal((await handleDraft(post(valid), deps({ rows: [16, 156] }).d)).status, 200);
});

test("someone else's ask or resume is a 404", async () => {
  const { d, prompts } = deps();
  assert.equal((await handleDraft(post({ ...valid, askId: RESUME }), d)).status, 404);
  assert.equal((await handleDraft(post({ ...valid, resumeId: ASK }), d)).status, 404);
  assert.equal(prompts.length, 0);
});

test("no saved JD is a 422 asking for it; an empty resume is a 422 too", async () => {
  const noJd = deps({ loadAsk: async () => ({ ...ASK_INPUTS, jd: "   " }) });
  const r = await handleDraft(post(valid), noJd.d);
  assert.equal(r.status, 422);
  assert.equal((await r.json()).error, "no_jd");
  const empty = deps({ loadResume: async () => ({ name: null, school: null, facts: [] }) });
  assert.equal((await handleDraft(post(valid), empty.d)).status, 422);
});

test("model failures and unusable output are 502s and save nothing", async () => {
  for (const generate of [
    async () => {
      throw new Error("boom");
    },
    async () => ({ ask: "only one field" }),
    async () => ({ ...GOOD, thank_you: "  " }),
  ]) {
    const { d, saved } = deps({ generate });
    const res = await handleDraft(post(valid), d);
    assert.equal(res.status, 502);
    assert.equal(saved.length, 0);
  }
});

test("made-up facts and an over-long note come back as warnings, not silently", async () => {
  const { d } = deps({
    generate: async () => ({ ...GOOD, ask: GOOD.ask + " I also led a team of 12 at Initech.", connection_note: "x".repeat(240) }),
  });
  const body = await (await handleDraft(post(valid), d)).json();
  const kinds = body.warnings.map((w: { field: string; kind: string }) => `${w.field}:${w.kind}`);
  assert.ok(kinds.includes("connection_note:too_long"));
  assert.ok(kinds.includes("ask:unsupported"));
  // Premium raises the note limit to 300.
  const premium = await (await handleDraft(post({ ...valid, premium: true }), d)).json();
  assert.ok(!premium.warnings.some((w: { field: string; kind: string }) => w.field === "connection_note" && w.kind === "too_long"));
});

test("a database failure is a generic 500", async () => {
  const { d } = deps({
    saveDrafts: async () => {
      throw new Error("db down");
    },
  });
  const res = await handleDraft(post(valid), d);
  assert.equal(res.status, 500);
  assert.equal((await res.json()).error, "server_error");
});

test("style examples are loaded only when asked for, shape the prompt, and are counted in the reply", async () => {
  const calls: string[] = [];
  const { d, prompts } = deps({
    loadStyleExamples: async (u) => {
      calls.push(u);
      return [{ kind: "ask", text: "Hey <name>, any chance you could refer me?" }];
    },
  });
  const off = await (await handleDraft(post(valid), d)).json();
  assert.equal(off.styledBy, 0);
  assert.equal(calls.length, 0);
  assert.doesNotMatch(prompts[0], /MY PAST MESSAGES/);

  const on = await (await handleDraft(post({ ...valid, useStyle: true }), d)).json();
  assert.deepEqual(calls, [USER]);
  assert.equal(on.styledBy, 1);
  assert.match(prompts[1], /Hey <name>, any chance/);
});

test("if loading style examples fails, drafting still works without them", async () => {
  const { d } = deps({
    loadStyleExamples: async () => {
      throw new Error("db down");
    },
  });
  const res = await handleDraft(post({ ...valid, useStyle: true }), d);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).styledBy, 0);
});

test("writing rules are loaded only when asked for, go in the prompt, and are counted in the reply", async () => {
  const calls: string[] = [];
  const { d, prompts } = deps({
    loadRules: async (u) => {
      calls.push(u);
      return [{ text: "Keep follow-ups to two short sentences.", kind: "follow_up" }];
    },
  });
  const off = await (await handleDraft(post(valid), d)).json();
  assert.equal(off.rulesUsed, 0);
  assert.equal(calls.length, 0);
  assert.doesNotMatch(prompts[0], /MY WRITING RULES/);

  const on = await (await handleDraft(post({ ...valid, useRules: true }), d)).json();
  assert.deepEqual(calls, [USER]);
  assert.equal(on.rulesUsed, 1);
  assert.match(prompts[1], /MY WRITING RULES\n- \(follow-up\) Keep follow-ups to two short sentences\./);
  assert.equal((await handleDraft(post({ ...valid, useRules: "yes" }), d)).status, 400);
});

test("if loading writing rules fails, drafting still works without them", async () => {
  const orig = console.error;
  console.error = () => {};
  const { d } = deps({ loadRules: async () => { throw new Error("db down"); } });
  const res = await handleDraft(post({ ...valid, useRules: true }), d);
  console.error = orig;
  assert.equal(res.status, 200);
  assert.equal((await res.json()).rulesUsed, 0);
});

test("a refused AI budget stops the draft before the model and saves nothing", async () => {
  const { d, saved, prompts } = deps({ reserveBudget: async () => ({ ok: false, status: 503, code: "ai_paused", message: "Paused.", retryAfterSec: 3600 }) });
  const res = await handleDraft(post(valid), d);
  assert.equal(res.status, 503);
  assert.equal(res.headers.get("retry-after"), "3600");
  assert.equal(prompts.length + saved.length, 0);
});

test("clampRole and clampPerson bound the free-text fields that go into the prompt", async () => {
  const { clampRole, clampPerson } = await import("./draft-handler");
  const long = "x".repeat(5000);
  const r = clampRole({ company: long, role: long, jobRef: long });
  assert.deepEqual([r.company.length, r.role.length, r.jobRef?.length], [200, 200, 200]);
  assert.equal(clampRole({ company: "Acme", role: "Intern", jobRef: null }).jobRef, null);
  const p = clampPerson({ fullName: long, title: long, company: long, relationship: "alumni" as never, hook: long });
  assert.deepEqual([p.fullName.length, p.title?.length, p.company?.length, p.hook?.length], [200, 200, 200, 500]);
  assert.equal(clampPerson({ fullName: "A", title: null, company: null, relationship: "alumni" as never, hook: null }).hook, null);
});
