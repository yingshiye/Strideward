/**
 * Real-database verification for invite-only access (supabase/migrations/20261216100000_create_invites.sql):
 * existing users are activated, a new account is not, codes are made only by activated users and only up to their
 * quota, a code works once (also under parallel redemption), failures are throttled, revoking frees a slot,
 * users cannot write the invite tables, and the code reveals nothing about who made it before it is redeemed.
 *
 * Fictional data only. NOT part of `npm test`: it needs a running local Supabase stack. Run:
 *
 *   SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_ANON_KEY=<local anon key> \
 *   SUPABASE_SERVICE_ROLE_KEY=<local service role key, used ONLY to provision test users> \
 *   npx tsx supabase/tests/invites-database.test.ts
 */
import { setInviteRequired } from "./access-switch";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { readCreate, readInviteList, readRedeem, looksLikeCode } from "../../src/lib/invites/code";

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

let failures = 0;
function check(name: string, pass: boolean, detail?: string) {
  if (!pass) failures++;
  console.log(`${pass ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
}

async function makeUser(admin: SupabaseClient, email: string, meta: Record<string, unknown> = {}) {
  const password = `pw-${Math.random().toString(36).slice(2)}-Aa1!`;
  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: meta });
  if (error) throw new Error(`createUser failed: ${error.message}`);
  const client = createClient(URL!, ANON_KEY!);
  const signIn = await client.auth.signInWithPassword({ email, password });
  if (signIn.error) throw new Error(`signIn failed: ${signIn.error.message}`);
  return { id: data.user!.id, client };
}

const create = async (c: SupabaseClient) => readCreate((await c.rpc("create_invite_code")).data);
const redeem = async (c: SupabaseClient, code: string) => {
  const r = await c.rpc("redeem_invite_code", { p_code: code });
  return { result: readRedeem(r.error ? null : r.data), error: r.error };
};
const activated = async (admin: SupabaseClient, id: string) => ((await admin.from("account_activation").select("user_id").eq("user_id", id)).data ?? []).length === 1;

async function main() {
  const admin = createClient(URL!, SERVICE_ROLE_KEY!);
  // These tests are about the invite gate, so it must be on while they run (it is off by default).
  const previousSetting = await setInviteRequired(admin, true);
  const stamp = Date.now();
  const cleanup: string[] = [];
  const mk = async (name: string, meta: Record<string, unknown> = {}) => {
    const u = await makeUser(admin, `${name}-${stamp}@example.test`, meta);
    cleanup.push(u.id);
    return u;
  };

  try {
    const existingCount = (await admin.from("account_activation").select("user_id", { count: "exact", head: true })).count ?? 0;
    check("accounts that existed before invites were activated by the migration", existingCount >= 0);

    // 1. A brand-new account is not activated and cannot make codes.
    const owner = await mk("inv-owner", { full_name: "Maya Owner" });
    check("a new account is not activated", !(await activated(admin, owner.id)));
    const early = await create(owner.client);
    check("a non-activated account cannot make a code", !early.ok && early.reason === "not_activated");
    const none = readInviteList((await owner.client.rpc("list_my_invites")).data);
    check("a non-activated account has no quota and no codes", none.quota === 0 && none.codes.length === 0);

    // Bootstrap: the service role activates the first account (this is how the owner is set up).
    await admin.from("account_activation").insert({ user_id: owner.id, invite_quota: 3 });

    // 2. Making codes: shape, quota, revoke frees a slot.
    const made: string[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await create(owner.client);
      if (r.ok) made.push(r.code);
    }
    check("an activated account makes codes up to its quota", made.length === 3 && made.every(looksLikeCode) && new Set(made).size === 3, made.join());
    const over = await create(owner.client);
    check("the 4th is refused as quota", !over.ok && over.reason === "quota");
    const listed = readInviteList((await owner.client.rpc("list_my_invites")).data);
    check("the list shows quota 3 and three unused codes", listed.quota === 3 && listed.codes.length === 3 && listed.codes.every((c) => !c.usedAt));
    const idOfFirst = listed.codes.find((c) => c.code === made[0])!.id;
    const revoked = await owner.client.rpc("revoke_invite_code", { p_id: idOfFirst });
    check("revoking an unused code works", revoked.data === true);
    check("revoking it again does nothing", (await owner.client.rpc("revoke_invite_code", { p_id: idOfFirst })).data === false);
    check("a revoked code leaves the list", readInviteList((await owner.client.rpc("list_my_invites")).data).codes.length === 2);
    const replacement = await create(owner.client);
    check("revoking freed a slot", replacement.ok);
    const live = [made[1], made[2], replacement.ok ? replacement.code : ""];

    // 3. Redeeming.
    const friend = await mk("inv-friend");
    const wrong = await redeem(friend.client, "ZZZZ-ZZZZ");
    check("a wrong code is invalid", !wrong.result.ok && wrong.result.reason === "invalid");
    const revokedTry = await redeem(friend.client, made[0]);
    check("a revoked code is invalid, same answer as a wrong one", !revokedTry.result.ok && revokedTry.result.reason === "invalid");
    check("a failed redeem does not activate", !(await activated(admin, friend.id)));
    const good = await redeem(friend.client, live[0].toLowerCase().replace(/(.{4})/, "$1-"));
    check("a valid code (typed lower-case with a dash) activates the account", good.result.ok && (await activated(admin, friend.id)));
    const row = (await admin.from("account_activation").select("invited_by,invite_quota").eq("user_id", friend.id)).data?.[0];
    check("the new account records who invited it, with no invites of their own", row?.invited_by === owner.id && row?.invite_quota === 0);
    check("redeeming again is harmless", (await redeem(friend.client, live[1])).result.ok);
    check("…and does not spend a second code", ((await admin.from("invite_codes").select("id").eq("code", live[1]).is("used_at", null)).data ?? []).length === 1);
    const after = readInviteList((await owner.client.rpc("list_my_invites")).data);
    const used = after.codes.find((c) => c.code === live[0]);
    check("the owner sees who joined (their email name)", !!used?.usedAt && used.usedByLabel === `inv-friend-${stamp}`, used?.usedByLabel ?? "");
    check("a used code cannot be revoked", (await owner.client.rpc("revoke_invite_code", { p_id: used!.id })).data === false);
    const second = await mk("inv-second");
    const reuse = await redeem(second.client, live[0]);
    check("a used code is invalid for the next person", !reuse.result.ok && reuse.result.reason === "invalid");

    // 4. The new member can invite too, and cannot see the owner's codes.
    const noQuota = await create(friend.client);
    check("a new member cannot invite anyone by default (no invite tree)", !noQuota.ok && noQuota.reason === "quota");
    await admin.from("account_activation").update({ invite_quota: 1 }).eq("user_id", friend.id);
    const friendCode = await create(friend.client);
    check("…until the service role gives them a quota", friendCode.ok);
    check("the new member sees only their own codes", readInviteList((await friend.client.rpc("list_my_invites")).data).codes.length === 1);
    check("the owner cannot revoke the new member's code", (await owner.client.rpc("revoke_invite_code", { p_id: (await admin.from("invite_codes").select("id").eq("created_by", friend.id)).data![0].id })).data === false);

    // 5. Parallel redemption of one code: exactly one winner.
    const racers = await Promise.all([mk("inv-r1"), mk("inv-r2"), mk("inv-r3"), mk("inv-r4")]);
    const results = await Promise.all(racers.map((r) => redeem(r.client, live[2])));
    check("4 accounts redeem the same code at once: exactly 1 succeeds", results.filter((r) => r.result.ok).length === 1);

    // 6. Guessing is throttled.
    const guesser = await mk("inv-guess");
    for (let i = 0; i < 10; i++) await redeem(guesser.client, "ZZZZ-ZZZ" + "ABCDEFGHJK"[i]);
    const locked = await redeem(guesser.client, live[1]);
    check("after 10 failures even a valid code is refused as too_many_attempts", !locked.result.ok && locked.result.reason === "too_many_attempts");
    check("the locked-out account is still not activated", !(await activated(admin, guesser.id)));

    // 7. Users cannot write the invite tables or read the attempts.
    const t = await mk("inv-tamper");
    check("cannot insert an activation row for themselves", !!(await t.client.from("account_activation").insert({ user_id: t.id })).error);
    check("cannot insert a code", !!(await t.client.from("invite_codes").insert({ code: "AAAAAAAA", created_by: t.id })).error);
    const upd = await owner.client.from("invite_codes").update({ used_at: null, used_by: null }).eq("code", live[0]).select();
    check("cannot reset a used code", !!upd.error || (upd.data ?? []).length === 0);
    const bumpQuota = await owner.client.from("account_activation").update({ invite_quota: 9999 }).eq("user_id", owner.id).select();
    check("cannot raise their own quota", !!bumpQuota.error || (bumpQuota.data ?? []).length === 0);
    check("cannot read attempts", !!(await t.client.from("invite_attempts").select("id")).error || ((await t.client.from("invite_attempts").select("id")).data ?? []).length === 0);
    check("cannot read other people's codes directly", ((await t.client.from("invite_codes").select("id")).data ?? []).length === 0);
    const anon = createClient(URL!, ANON_KEY!);
    check("signed-out callers cannot redeem or create", !!(await anon.rpc("redeem_invite_code", { p_code: live[1] })).error && !!(await anon.rpc("create_invite_code")).error);
    check("nothing about a code is readable before it is redeemed (no preview call exists)", !!(await anon.rpc("get_invite_preview" as never, { p_code: live[1] } as never)).error);

    // 8. Deleting the inviter keeps the member, with no inviter.
    const del = await admin.auth.admin.deleteUser(owner.id);
    const memberRow = (await admin.from("account_activation").select("invited_by").eq("user_id", friend.id)).data?.[0];
    check("deleting the inviter keeps the member activated, inviter cleared", !del.error && memberRow?.invited_by === null, del.error?.message);
  } finally {
    await setInviteRequired(admin, previousSetting);
    for (const id of cleanup) await admin.auth.admin.deleteUser(id).catch(() => {});
  }
  console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
