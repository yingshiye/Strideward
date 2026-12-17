/**
 * Real-database verification for agent_runs and the run store (src/lib/referrals/server/agent-runs.ts):
 * RLS per user, one running run per user, the state constraint, finishing and failing, the stale sweep, the
 * rate-limit count, and deleting a user.
 *
 * Fictional data only. NOT part of `npm test`: it needs a running local Supabase stack. Run:
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<local anon key> \
 *   SUPABASE_SERVICE_ROLE_KEY=<local service role key, used ONLY to provision test users> \
 *   npx tsx supabase/tests/agent-runs-database.test.ts
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { countRunsSince, failRun, finishRun, getRun, startRun, STALE_AFTER_MS } from "../../src/lib/referrals/server/agent-runs";
import type { AgentRunView } from "../../src/lib/referrals/server/agent-handler";

const URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
// Fail closed: never run against a hosted project.
if (!/(127\.0\.0\.1|localhost)/.test(URL)) {
  console.error("Refusing to run against a non-local Supabase URL");
  process.exit(1);
}

const VIEW: AgentRunView = { reason: "done", summary: "Saved one draft.", drafts: [], steps: [{ index: 1, calls: [{ name: "list_due_asks", outcome: "ok" }] }], toolCalls: 1, tokens: 100, elapsedMs: 10 };

let failures = 0;
function check(name: string, pass: boolean, detail?: string) {
  if (!pass) failures++;
  console.log(`${pass ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
}

async function makeUser(admin: SupabaseClient, email: string) {
  const password = `pw-${Math.random().toString(36).slice(2)}-Aa1!`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true });
  if (error) throw new Error(`createUser failed: ${error.message}`);
  // Accounts must be activated (invite redeemed) to touch user data; these tests are about something else.
  await admin.from("account_activation").insert({ user_id: data.user!.id });
  const client = createClient(URL!, ANON_KEY!);
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`signIn failed: ${signIn.error.message}`);
  return { id: data.user!.id, client };
}

async function main() {
  const admin = createClient(URL!, SERVICE_ROLE_KEY!);
  const stamp = Date.now();
  const a = await makeUser(admin, `run-a-${stamp}@example.test`);
  const b = await makeUser(admin, `run-b-${stamp}@example.test`);
  const cleanup = [a.id, b.id];
  const now = new Date();

  try {
    // 1. Start: the first run starts; a second while it is running is refused and points at the first.
    const first = await startRun(admin as never, a.id, { useStyle: true, useSearch: false }, now);
    check("A can start a run", first.ok);
    const second = await startRun(admin as never, a.id, { useStyle: false, useSearch: false }, now);
    check("a second start while one runs is refused, with the running id", !second.ok && first.ok && second.id === first.id);
    const other = await startRun(admin as never, b.id, { useStyle: false, useSearch: false }, now);
    check("B can start their own run at the same time", other.ok);
    if (!first.ok || !other.ok) throw new Error("setup failed");

    // 2. RLS.
    const seenByA = await a.client.from("agent_runs").select("id");
    check("A sees only their own run", seenByA.data?.length === 1 && seenByA.data[0].id === first.id);
    check("A cannot read B's run through the store", (await getRun(admin as never, a.id, other.id, now)) === null);
    check("A cannot insert a run for B", !!(await a.client.from("agent_runs").insert({ user_id: b.id })).error);
    check("A cannot insert an already-finished run", !!(await a.client.from("agent_runs").insert({ user_id: a.id, status: "done", result: {}, finished_at: now.toISOString() })).error);
    const stolen = await a.client.from("agent_runs").update({ status: "failed", error_code: "x", finished_at: now.toISOString() }).eq("id", other.id).select();
    check("A cannot change B's run", (stolen.data ?? []).length === 0);

    // 2b. Users can read their runs but cannot write, finish or delete them (the server does that).
    check("A cannot start a run themselves", !!(await a.client.from("agent_runs").insert({ user_id: a.id })).error);
    const ownEdit = await a.client.from("agent_runs").update({ status: "failed", error_code: "x", finished_at: now.toISOString() }).eq("id", first.id).select();
    check("A cannot finish or change their own run", !!ownEdit.error || (ownEdit.data ?? []).length === 0);
    const ownDelete = await a.client.from("agent_runs").delete().eq("id", first.id).select();
    check("A cannot delete their own run", !!ownDelete.error || (ownDelete.data ?? []).length === 0);
    check("…and the run is still there", ((await admin.from("agent_runs").select("id").eq("id", first.id)).data ?? []).length === 1);

    // 3. State constraint: a finished row needs a time and a result or error.
    check("done without a result is refused", !!(await admin.from("agent_runs").update({ status: "done", finished_at: now.toISOString() }).eq("id", first.id)).error);
    check("failed without an error code is refused", !!(await admin.from("agent_runs").update({ status: "failed", finished_at: now.toISOString() }).eq("id", first.id)).error);
    check("an over-long error code is refused", !!(await admin.from("agent_runs").update({ status: "failed", error_code: "x".repeat(41), finished_at: now.toISOString() }).eq("id", first.id)).error);

    // 4. Finish, read back, and start again.
    await finishRun(admin as never, a.id, first.id, VIEW, now);
    const done = await getRun(admin as never, a.id, first.id, now);
    check("a finished run reads back with its result", done?.status === "done" && done.result?.summary === "Saved one draft." && done.errorCode === null);
    await finishRun(admin as never, a.id, first.id, { ...VIEW, summary: "overwritten" }, now);
    check("finishing twice does not overwrite", (await getRun(admin as never, a.id, first.id, now))?.result?.summary === "Saved one draft.");
    const third = await startRun(admin as never, a.id, { useStyle: false, useSearch: true }, now);
    check("after a run finishes, A can start another", third.ok);
    if (!third.ok) throw new Error("setup failed");
    await failRun(admin as never, a.id, third.id, "ai_failed", now);
    const failed = await getRun(admin as never, a.id, third.id, now);
    check("a failed run keeps only a short code", failed?.status === "failed" && failed.errorCode === "ai_failed" && failed.result === null);

    // 5. Stale sweep: a run that has been running too long stops blocking.
    const fourth = await startRun(admin as never, a.id, { useStyle: false, useSearch: false }, now);
    check("A can start a fourth run", fourth.ok);
    if (!fourth.ok) throw new Error("setup failed");
    const later = new Date(now.getTime() + STALE_AFTER_MS + 5_000);
    // The row is only a few ms old on the database clock, so move its start back to make it genuinely old.
    await admin.from("agent_runs").update({ created_at: new Date(now.getTime() - STALE_AFTER_MS - 5_000).toISOString() }).eq("id", fourth.id);
    const fifth = await startRun(admin as never, a.id, { useStyle: false, useSearch: false }, now);
    check("a stale running run is swept and a new run can start", fifth.ok);
    const swept = await getRun(admin as never, a.id, fourth.id, later);
    check("the swept run is failed with code 'stale'", swept?.status === "failed" && swept.errorCode === "stale");

    // 6. Rate-limit count: counts runs in the window, failed ones included, and only your own.
    const since = new Date(now.getTime() - 3_600_000).toISOString();
    check("the count covers all of A's runs this hour", (await countRunsSince(admin as never, a.id, since)) === 4);
    check("the count is scoped to the user", (await countRunsSince(admin as never, b.id, since)) === 1);
    check("nothing counts from the future", (await countRunsSince(admin as never, a.id, new Date(now.getTime() + 3_600_000).toISOString())) === 0);

    // 7. Deleting a user deletes their runs.
    const gone = await admin.auth.admin.deleteUser(b.id);
    const left = await admin.from("agent_runs").select("id").eq("user_id", b.id);
    check("deleting a user deletes their runs", !gone.error && (left.data ?? []).length === 0, gone.error?.message);
  } finally {
    for (const id of cleanup) await admin.auth.admin.deleteUser(id).catch(() => {});
  }
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
