/**
 * Real-database verification for the embeddings table and match_embeddings():
 * RLS per user, constraints, the unique key, nearest-first ordering, filtering by model and type, the result cap,
 * cleanup triggers, the index being usable, and the execute grants.
 *
 * Fictional data only. NOT part of `npm test`: it needs a running local Supabase stack. Run:
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<local anon key> \
 *   SUPABASE_SERVICE_ROLE_KEY=<local service role key, used ONLY to provision test users and fixtures> \
 *   npx tsx supabase/tests/embeddings-database.test.ts
 */
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { Client as PgClient } from "pg";

const URL = process.env.SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY;
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DB_URL = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
if (!URL || !ANON_KEY || !SERVICE_ROLE_KEY) {
  console.error("Missing SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY");
  process.exit(1);
}
// Fail closed: never run against a hosted project.
if (!/(127\.0\.0\.1|localhost)/.test(URL) || !/(127\.0\.0\.1|localhost)/.test(DB_URL)) {
  console.error("Refusing to run against a non-local Supabase or database URL");
  process.exit(1);
}

const DIMS = 768;
/** A unit-ish vector that points mostly along axis `i`, so two vectors on the same axis are close and others are far. */
const vec = (i: number, wobble = 0): string => {
  const v = Array.from({ length: DIMS }, (_, j) => (j === i ? 1 : j === (i + 1) % DIMS ? wobble : 0));
  return `[${v.join(",")}]`;
};
const HASH = "a".repeat(64);
const MODEL = "test-model-768";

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
  const pg = new PgClient({ connectionString: DB_URL });
  await pg.connect();
  const stamp = Date.now();
  const cleanup: string[] = [];
  const a = await makeUser(admin, `emb-a-${stamp}@example.test`);
  const b = await makeUser(admin, `emb-b-${stamp}@example.test`);

  try {
    // Fixtures: a library block with three bullets for A, and one bullet for B, each created as that user (the
    // service role has no grants on the library tables, on purpose).
    const block = async (c: SupabaseClient, userId: string) => {
      const { data, error } = await c.from("resume_library_blocks").insert({ user_id: userId, name: "Fixture", default_section_title: "Experience", layout_kind: "entry" }).select("id").single();
      if (error) throw new Error(error.message);
      return data.id as string;
    };
    const bullet = async (c: SupabaseClient, userId: string, blockId: string, content: string) => {
      const { data, error } = await c.from("resume_library_bullets").insert({ user_id: userId, block_id: blockId, content }).select("id").single();
      if (error) throw new Error(error.message);
      return data.id as string;
    };
    const blockA = await block(a.client, a.id);
    const [a1, a2, a3] = [await bullet(a.client, a.id, blockA, "Built a pipeline"), await bullet(a.client, a.id, blockA, "Ran labs"), await bullet(a.client, a.id, blockA, "Shipped an app")];
    const b1 = await bullet(b.client, b.id, await block(b.client, b.id), "B's bullet");

    const put = (c: SupabaseClient, userId: string, sourceId: string, v: string, over: Record<string, unknown> = {}) =>
      c.from("embeddings").insert({ user_id: userId, source_type: "resume_bullet", source_id: sourceId, model: MODEL, content_hash: HASH, embedding: v, ...over });

    // 1. Insert as yourself works; inserting for someone else is refused by RLS.
    check("A can insert own embedding", !(await put(a.client, a.id, a1, vec(0))).error);
    check("A cannot insert for B", !!(await put(a.client, b.id, b1, vec(1))).error);
    check("A can add two more", !(await put(a.client, a.id, a2, vec(1))).error && !(await put(a.client, a.id, a3, vec(2))).error);
    check("B can insert own (same direction as A's first)", !(await put(b.client, b.id, b1, vec(0))).error);

    // 2. Reads are scoped to the owner.
    const seenByA = await a.client.from("embeddings").select("source_id");
    const seenByB = await b.client.from("embeddings").select("source_id");
    check("A sees only their 3 rows", seenByA.data?.length === 3 && seenByA.data.every((r) => [a1, a2, a3].includes(r.source_id)));
    check("B sees only their 1 row", seenByB.data?.length === 1 && seenByB.data[0].source_id === b1);
    check("A cannot update or delete B's row", ((await a.client.from("embeddings").update({ model: "x" }).eq("source_id", b1).select()).data ?? []).length === 0 && ((await a.client.from("embeddings").delete().eq("source_id", b1).select()).data ?? []).length === 0);

    // 3. Constraints.
    const dup = await put(a.client, a.id, a1, vec(0));
    check("one vector per source and model", dup.error?.code === "23505", dup.error?.message);
    check("same source, another model is allowed", !(await put(a.client, a.id, a1, vec(0), { model: "other-model" })).error);
    check("bad source type is refused", !!(await put(a.client, a.id, a1, vec(0), { source_type: "diary", model: "m2" })).error);
    check("short content hash is refused", !!(await put(a.client, a.id, a1, vec(0), { content_hash: "abc", model: "m3" })).error);
    const wrongDims = await put(a.client, a.id, a1, `[${Array(10).fill(0.1).join(",")}]`, { model: "m4" });
    check("wrong vector size is refused", !!wrongDims.error, wrongDims.error?.message);

    // 4. match_embeddings: nearest first, own rows only, filtered by model and type, capped.
    const call = (c: SupabaseClient, q: string, over: Record<string, unknown> = {}) => c.rpc("match_embeddings", { query_embedding: q, in_model: MODEL, in_source_types: ["resume_bullet"], match_count: 5, ...over });
    const near = await call(a.client, vec(1, 0.1));
    const rows = (near.data ?? []) as { source_id: string; similarity: number }[];
    check("nearest first (axis 1 beats 0 and 2)", rows[0]?.source_id === a2 && rows.length === 3, JSON.stringify(rows.map((r) => [r.source_id === a2 ? "a2" : r.source_id === a1 ? "a1" : "a3", Math.round(r.similarity * 100) / 100])));
    check("similarity is about 1 for the same direction", Math.abs(rows[0].similarity - 1) < 0.1);
    check("never returns B's rows, even for an identical vector", !((await call(a.client, vec(0))).data as { source_id: string }[]).some((r) => r.source_id === b1));
    check("B gets only B's row", ((await call(b.client, vec(0))).data as { source_id: string }[]).map((r) => r.source_id).join() === b1);
    check("other model is a separate space", ((await call(a.client, vec(0), { in_model: "other-model" })).data as unknown[]).length === 1);
    check("source type filter works", ((await call(a.client, vec(0), { in_source_types: ["sent_message"] })).data as unknown[]).length === 0);
    check("match_count is honoured and floored at 1", ((await call(a.client, vec(0), { match_count: 2 })).data as unknown[]).length === 2 && ((await call(a.client, vec(0), { match_count: 0 })).data as unknown[]).length === 1);

    // 5. Grants: signed-out callers cannot run it.
    const anon = createClient(URL!, ANON_KEY!);
    const anonCall = await anon.rpc("match_embeddings", { query_embedding: vec(0), in_model: MODEL, in_source_types: ["resume_bullet"], match_count: 5 });
    check("anon cannot call match_embeddings", !!anonCall.error, anonCall.error?.message);

    // 6. Cleanup trigger: deleting the bullet removes its vectors; the message trigger exists too.
    const del = await a.client.from("resume_library_bullets").delete().eq("id", a3);
    const left = await admin.from("embeddings").select("id").eq("source_id", a3);
    check("deleting a bullet deletes its embedding", !del.error && (left.data ?? []).length === 0, del.error?.message);
    const triggers = await pg.query("select tgname from pg_trigger where tgname in ('referral_messages_delete_embeddings','resume_library_bullets_delete_embeddings')");
    check("both cleanup triggers exist", triggers.rowCount === 2);

    // 7. The vector index can be used (forced, since a table this small would use a plain scan).
    await pg.query("begin");
    await pg.query("set local enable_seqscan = off");
    const plan = await pg.query(`explain select source_id from public.embeddings order by embedding operator(extensions.<=>) '${vec(0)}'::extensions.vector limit 3`);
    await pg.query("rollback");
    check("hnsw index is used for nearest-neighbour queries", plan.rows.map((r) => r["QUERY PLAN"]).join("\n").includes("embeddings_vector_idx"));

    // 8. Deleting a user removes their vectors. A third user with only an embedding, because deleting a user who owns
    //    resume library rows is blocked by those tables' own foreign keys, which this migration does not touch.
    const c = await makeUser(admin, `emb-c-${stamp}@example.test`);
    cleanup.push(c.id);
    check("C can store a message embedding", !(await put(c.client, c.id, crypto.randomUUID(), vec(3), { source_type: "sent_message" })).error);
    const deleted = await admin.auth.admin.deleteUser(c.id);
    const gone = await pg.query("select count(*)::int as n from public.embeddings where user_id = $1", [c.id]);
    check("deleting a user deletes their embeddings", !deleted.error && gone.rows[0].n === 0, deleted.error?.message);
  } finally {
    // A and B own library rows, so clear those first; the users then delete cleanly.
    for (const u of [a, b]) {
      await u.client.from("resume_library_bullets").delete().eq("user_id", u.id);
      await u.client.from("resume_library_blocks").delete().eq("user_id", u.id);
      await admin.auth.admin.deleteUser(u.id).catch(() => {});
    }
    for (const id of cleanup) await admin.auth.admin.deleteUser(id).catch(() => {});
    await pg.end();
  }
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
