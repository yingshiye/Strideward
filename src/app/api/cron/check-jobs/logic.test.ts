import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../types/supabase";
import { isAuthorized, runCheckJobs } from "./logic";

// Minimal stand-in for the one query shape runCheckJobs issues before
// fanning out per-URL (that fan-out is exercised by the live curl checks
// documented in the PR, not here — this covers the route's top-level
// auth/error contract).
// Stands in for `.select(...).order(...).range(from, to)`: serves the rows (or the error) in pages like the real API.
function pages(result: { data: unknown; error: unknown }) {
  return {
    order: () => ({
      range: (from: number, to: number) =>
        Promise.resolve(result.error ? result : { data: Array.isArray(result.data) ? result.data.slice(from, to + 1) : result.data, error: null }),
    }),
  };
}

function fakeSupabase(result: { data: unknown; error: unknown }) {
  return {
    from(table: string) {
      assert.equal(table, "user_watchlist");
      return {
        select(_cols: string) {
          return pages(result);
        },
      };
    },
  } as unknown as SupabaseClient<Database>;
}

test("isAuthorized: missing header is rejected", () => {
  assert.equal(isAuthorized(null, "test-secret"), false);
});

test("isAuthorized: wrong secret is rejected", () => {
  assert.equal(isAuthorized("Bearer wrong", "test-secret"), false);
});

test("isAuthorized: correct secret is accepted", () => {
  assert.equal(isAuthorized("Bearer test-secret", "test-secret"), true);
});

test("isAuthorized: near-misses are rejected (prefix, longer, wrong scheme, no space, empty secret)", () => {
  assert.equal(isAuthorized("Bearer test-secre", "test-secret"), false);
  assert.equal(isAuthorized("Bearer test-secret-extra", "test-secret"), false);
  assert.equal(isAuthorized("Basic test-secret", "test-secret"), false);
  assert.equal(isAuthorized("Bearertest-secret", "test-secret"), false);
  assert.equal(isAuthorized("Bearer ", ""), false);
  assert.equal(isAuthorized("", ""), false);
});

test("isAuthorized: unset CRON_SECRET rejects everything, even a literal 'Bearer undefined' header", () => {
  assert.equal(isAuthorized("Bearer undefined", undefined), false);
  assert.equal(isAuthorized(null, undefined), false);
});

test("runCheckJobs: a failed watchlist query returns 500 without leaking internal error details", async () => {
  const supabase = fakeSupabase({
    data: null,
    error: { message: "relation user_watchlist does not exist", code: "42P01" },
  });

  const { status, body } = await runCheckJobs(supabase);

  assert.equal(status, 500);
  assert.equal(body.ok, false);
  assert.equal(JSON.stringify(body).includes("relation"), false);
  assert.equal(JSON.stringify(body).includes("42P01"), false);
});

test("runCheckJobs: an empty watchlist is a successful run with checked: 0", async () => {
  const supabase = fakeSupabase({ data: [], error: null });

  const { status, body } = await runCheckJobs(supabase);

  assert.equal(status, 200);
  assert.deepEqual(body, { ok: true, checked: 0 });
});

// A fuller stand-in: three watchlist rows from two accounts, only one of which is activated.
function watchlistDb(rows: { url: string; user_id: string }[], activated: string[]) {
  const upserts: string[] = [];
  const flagged: string[] = [];
  const db = {
    from(table: string) {
      if (table === "user_watchlist") {
        return {
          select: () => pages({ data: rows, error: null }),
          update: () => ({ eq: (_c: string, url: string) => (flagged.push(url), Promise.resolve({ error: null })) }),
        };
      }
      if (table === "account_activation") return { select: () => pages({ data: activated.map((user_id) => ({ user_id })), error: null }) };
      if (table === "url_snapshots") {
        return {
          select: () => ({ eq: () => ({ maybeSingle: () => Promise.resolve({ data: null, error: null }) }) }),
          upsert: (row: { url: string }) => (upserts.push(row.url), Promise.resolve({ error: null })),
        };
      }
      throw new Error(`unexpected table ${table}`);
    },
  } as unknown as SupabaseClient<Database>;
  return { db, upserts, flagged };
}

test("runCheckJobs only fetches pages for activated accounts", async () => {
  const { db, upserts } = watchlistDb(
    [
      { url: "https://jobs.example.com/a", user_id: "u-active" },
      { url: "https://jobs.example.com/b", user_id: "u-stranger" },
      { url: "https://jobs.example.com/a", user_id: "u-stranger" },
    ],
    ["u-active"],
  );
  const fetched: string[] = [];
  const { status, body } = await runCheckJobs(db, async (u) => (fetched.push(u), { status: 200, text: "page", finalUrl: u }));
  assert.equal(status, 200);
  assert.deepEqual(fetched, ["https://jobs.example.com/a"]);
  assert.deepEqual(upserts, ["https://jobs.example.com/a"]);
  assert.equal(body.checked, 1);
});

test("runCheckJobs skips a refused address without failing the run or saving a snapshot", async () => {
  const { db, upserts } = watchlistDb([{ url: "https://169.254.169.254/latest", user_id: "u1" }, { url: "https://jobs.example.com/ok", user_id: "u1" }], ["u1"]);
  const { UnsafeUrlError } = await import("../../../../lib/net/safe-fetch");
  const { status } = await runCheckJobs(db, async (u) => {
    if (u.includes("169.254")) throw new UnsafeUrlError("address is not public");
    return { status: 200, text: "page", finalUrl: u };
  });
  assert.equal(status, 200);
  assert.deepEqual(upserts, ["https://jobs.example.com/ok"]);
});

test("runCheckJobs treats a non-2xx page as unchanged, and a failed activation lookup as a server error", async () => {
  const { db, upserts } = watchlistDb([{ url: "https://jobs.example.com/gone", user_id: "u1" }], ["u1"]);
  assert.equal((await runCheckJobs(db, async (u) => ({ status: 404, text: "", finalUrl: u }))).status, 200);
  assert.deepEqual(upserts, []);
  const broken = {
    from: (t: string) => (t === "user_watchlist" ? { select: () => pages({ data: [{ url: "https://jobs.example.com/x", user_id: "u1" }], error: null }) } : { select: () => pages({ data: null, error: { message: "boom" } }) }),
  } as unknown as SupabaseClient<Database>;
  const r = await runCheckJobs(broken, async (u) => ({ status: 200, text: "", finalUrl: u }));
  assert.equal(r.status, 500);
  assert.equal(JSON.stringify(r.body).includes("boom"), false);
});

test("runCheckJobs reads past the 1000-row page limit, for both the watchlist and the activated accounts", async () => {
  const rows = Array.from({ length: 2500 }, (_, i) => ({ url: `https://jobs.example.com/p${i}`, user_id: `u${i}` }));
  const { db } = watchlistDb(rows, rows.map((r) => r.user_id));
  const fetched = new Set<string>();
  const { status, body } = await runCheckJobs(db, async (u) => (fetched.add(u), { status: 200, text: "page", finalUrl: u }));
  assert.equal(status, 200);
  assert.equal(fetched.size, 2500);
  assert.equal(body.checked, 2500);
});
