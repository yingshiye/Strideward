import { test } from "node:test";
import assert from "node:assert/strict";
import { GeminiError } from "../../ai/gemini";
import { handleProfile, type ProfileDeps } from "./profile-handler";

const deps = (over: Partial<ProfileDeps> = {}): ProfileDeps => ({
  apiKey: "test-key",
  getUserId: async () => "user-1",
  loadHistory: async () => ({ schools: ["State U"], employers: [] }),
  reserveBudget: async () => ({ ok: true }),
  generate: async () => ({ full_name: "Nadia Okafor", title: "Software Engineer II", company: "Lumen Labs" }),
  ...over,
});
const post = (body: unknown) =>
  new Request("http://localhost/api/referrals/profile", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const TEXT = "Nadia Okafor\nSoftware Engineer II at Lumen Labs\nState U";

test("returns fields and the shared school", async () => {
  const res = await handleProfile(post({ text: TEXT }), deps());
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    fullName: "Nadia Okafor",
    title: "Software Engineer II",
    company: "Lumen Labs",
    relationship: "alumni",
    hook: "We both went to State U",
  });
});

test("rejects signed-out, empty and oversized requests without calling the model", async () => {
  const never = async () => assert.fail("model called");
  assert.equal((await handleProfile(post({ text: TEXT }), deps({ getUserId: async () => null, generate: never }))).status, 401);
  assert.equal((await handleProfile(post({ text: "  " }), deps({ generate: never }))).status, 400);
  assert.equal((await handleProfile(post({ text: "a".repeat(6001) }), deps({ generate: never }))).status, 400);
});

test("reports a model failure and an empty read, and survives a missing resume", async () => {
  assert.equal((await handleProfile(post({ text: TEXT }), deps({ generate: async () => Promise.reject(new Error("x")) }))).status, 502);
  assert.equal((await handleProfile(post({ text: "hello" }), deps())).status, 422);
  const res = await handleProfile(post({ text: TEXT }), deps({ loadHistory: async () => Promise.reject(new Error("db")) }));
  assert.equal((await res.json()).hook, null);
});

test("says so when the Gemini quota is used up", async () => {
  const res = await handleProfile(post({ text: TEXT }), deps({ generate: async () => Promise.reject(new GeminiError("limit", 429)) }));
  assert.equal(res.status, 429);
  assert.equal((await res.json()).error, "quota_reached");
});

test("a refused AI budget stops the call before the model, with a retry hint", async () => {
  const never = async () => assert.fail("model called");
  const refuse = async () => ({ ok: false as const, status: 429 as const, code: "budget_exceeded" as const, message: "Used up.", retryAfterSec: 3600 });
  const res = await handleProfile(post({ text: TEXT }), deps({ generate: never, reserveBudget: refuse }));
  assert.equal(res.status, 429);
  assert.equal(res.headers.get("retry-after"), "3600");
  assert.equal((await res.json()).error, "budget_exceeded");
  const down = await handleProfile(post({ text: TEXT }), deps({ generate: never, reserveBudget: async () => Promise.reject(new Error("db")) }));
  assert.equal(down.status, 503);
});
