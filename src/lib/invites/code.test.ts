import assert from "node:assert/strict";
import test from "node:test";
import { formatCode, inviteLink, looksLikeCode, normalizeCode, readCreate, readInviteList, readRedeem } from "./code";

test("typed and pasted codes are cleaned the same way", () => {
  for (const v of ["abcd-efgh", " ABCD EFGH ", "abcd_efgh\n", "ABCDEFGH"]) assert.equal(normalizeCode(v), "ABCDEFGH", v);
  assert.equal(formatCode("abcdefgh"), "ABCD-EFGH");
  assert.equal(formatCode("abc"), "ABC");
});

test("only the code alphabet counts as a code", () => {
  assert.equal(looksLikeCode("ABCD-EFGH"), true);
  assert.equal(looksLikeCode("2345-6789"), true);
  for (const v of ["", "ABCD", "ABCD-EFGHJ", "ABCD-EFG0", "ABCD-EFG1", "ABCD-EFGI", "ABCD-EFGL", "ABCD-EFGO"]) assert.equal(looksLikeCode(v), false, v);
});

test("the sign-up link carries only the cleaned code", () => {
  assert.equal(inviteLink("https://app.example", "abcd-efgh"), "https://app.example/signup?code=ABCDEFGH");
});

test("redeem answers are read strictly", () => {
  assert.deepEqual(readRedeem({ ok: true }), { ok: true });
  assert.deepEqual(readRedeem({ ok: true, already: true }), { ok: true });
  assert.deepEqual(readRedeem({ ok: false, reason: "invalid" }), { ok: false, reason: "invalid" });
  assert.deepEqual(readRedeem({ ok: false, reason: "too_many_attempts" }), { ok: false, reason: "too_many_attempts" });
  for (const v of [null, undefined, {}, { ok: "true" }, { ok: false, reason: "other" }]) assert.deepEqual(readRedeem(v), { ok: false, reason: "unavailable" });
});

test("create answers are read strictly", () => {
  assert.deepEqual(readCreate({ ok: true, code: "ABCDEFGH" }), { ok: true, code: "ABCDEFGH" });
  assert.deepEqual(readCreate({ ok: false, reason: "quota" }), { ok: false, reason: "quota" });
  for (const v of [null, {}, { ok: true }, { ok: false, reason: "x" }]) assert.deepEqual(readCreate(v), { ok: false, reason: "unavailable" });
});

test("the invite list tolerates bad rows", () => {
  const list = readInviteList({
    quota: 5,
    codes: [
      { id: "1", code: "AAAAAAAA", created_at: "2026-12-01T00:00:00Z", used_at: "2026-12-02T00:00:00Z", used_by_label: "alex" },
      { id: "2", code: "BBBBBBBB", created_at: "2026-12-03T00:00:00Z", used_at: null, used_by_label: null },
      { id: 3 },
      null,
    ],
  });
  assert.equal(list.quota, 5);
  assert.deepEqual(list.codes.map((c) => [c.id, c.usedAt !== null, c.usedByLabel]), [["1", true, "alex"], ["2", false, null]]);
  assert.deepEqual(readInviteList(null), { quota: 0, codes: [] });
  assert.deepEqual(readInviteList({ quota: -1, codes: "x" }), { quota: 0, codes: [] });
});
