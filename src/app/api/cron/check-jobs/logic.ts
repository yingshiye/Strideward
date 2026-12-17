import { createHash, timingSafeEqual } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "../../../../types/supabase";
import { normalizeUrl } from "../../../../lib/url";
import { safeFetchText, UnsafeUrlError, type SafeFetchResult } from "../../../../lib/net/safe-fetch";

type Supa = SupabaseClient<Database>;

/** How a page is fetched. Replaceable so tests never touch the network. */
export type PageFetcher = (url: string) => Promise<SafeFetchResult>;

const MAX_CONCURRENCY = 5;
const MIN_RECHECK_MS = 20 * 60 * 60 * 1000;

export function isAuthorized(
  authHeader: string | null,
  cronSecret: string | undefined
): boolean {
  if (!cronSecret || authHeader === null) return false;
  // Hash both sides so the comparison runs over equal-length buffers in constant time.
  const digest = (v: string) => createHash("sha256").update(v).digest();
  return timingSafeEqual(digest(authHeader), digest(`Bearer ${cronSecret}`));
}

async function hashContent(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text)
  );
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function checkUrl(rawUrl: string, supabase: Supa, fetchPage: PageFetcher): Promise<{ ok: boolean }> {
  let url: string;
  try {
    url = normalizeUrl(rawUrl);
  } catch (err) {
    console.error(`check-jobs: skipping unnormalizable url ${rawUrl}`, err);
    return { ok: true };
  }

  const { data: snapshot, error: selectError } = await supabase
    .from("url_snapshots")
    .select("*")
    .eq("url", url)
    .maybeSingle();

  if (selectError) {
    console.error(`check-jobs: failed to read snapshot for ${url}`, selectError);
    return { ok: false };
  }

  if (
    snapshot?.last_checked &&
    Date.now() - new Date(snapshot.last_checked).getTime() < MIN_RECHECK_MS
  ) {
    return { ok: true };
  }

  let text: string;
  try {
    const response = await fetchPage(url);
    if (response.status < 200 || response.status >= 300) {
      console.error(`check-jobs: ${url} returned ${response.status}`);
      return { ok: true };
    }
    text = response.text;
  } catch (err) {
    // A URL the server must not request (private address, odd port, too many redirects) is skipped, not retried.
    if (err instanceof UnsafeUrlError) console.error(`check-jobs: refused ${url}: ${err.message}`);
    else console.error(`check-jobs: failed to fetch ${url}`, err);
    return { ok: true };
  }

  const newHash = await hashContent(text);
  const previousHash = snapshot?.content_hash ?? null;

  const { error: upsertError } = await supabase.from("url_snapshots").upsert(
    { url, content_hash: newHash, last_checked: new Date().toISOString() },
    { onConflict: "url" }
  );

  if (upsertError) {
    console.error(`check-jobs: failed to upsert snapshot for ${url}`, upsertError);
    return { ok: false };
  }

  if (previousHash !== null && previousHash !== newHash) {
    const { error: updateError } = await supabase
      .from("user_watchlist")
      .update({ has_changes: true })
      .eq("url", url);

    if (updateError) {
      console.error(
        `check-jobs: failed to flag watchlist rows for ${url}`,
        updateError
      );
      return { ok: false };
    }
  }

  return { ok: true };
}

const PAGE = 1000;

/** Reads every row of a query in stable pages, so no table is silently cut off at the API's row limit. */
async function readAll<T>(page: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<{ rows: T[]; error: unknown }> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await page(from, from + PAGE - 1);
    if (error) return { rows: [], error };
    rows.push(...(data ?? []));
    if (!data || data.length < PAGE) return { rows, error: null };
  }
}

export type CheckJobsResult = { status: number; body: Record<string, unknown> };

export async function runCheckJobs(supabase: Supa, fetchPage: PageFetcher = (u) => safeFetchText(u)): Promise<CheckJobsResult> {
  const { rows, error: rowsError } = await readAll<{ url: string; user_id: string }>((from, to) =>
    supabase.from("user_watchlist").select("url,user_id").order("id").range(from, to),
  );

  if (rowsError) {
    console.error("check-jobs: failed to list watchlist urls", rowsError);
    return { status: 500, body: { ok: false, error: "Internal server error" } };
  }

  if (rows.length === 0) return { status: 200, body: { ok: true, checked: 0 } };

  // Only accounts that have redeemed an invite get their pages checked.
  const { rows: active, error: activeError } = await readAll<{ user_id: string }>((from, to) =>
    supabase.from("account_activation").select("user_id").order("user_id").range(from, to),
  );
  if (activeError) {
    console.error("check-jobs: failed to list activated accounts", activeError);
    return { status: 500, body: { ok: false, error: "Internal server error" } };
  }
  const activated = new Set(active.map((a) => a.user_id));
  const urls = Array.from(new Set(rows.filter((r) => activated.has(r.user_id)).map((r) => r.url)));

  let checked = 0;
  let failed = 0;
  for (let i = 0; i < urls.length; i += MAX_CONCURRENCY) {
    const batch = urls.slice(i, i + MAX_CONCURRENCY);
    const results = await Promise.all(batch.map((url) => checkUrl(url, supabase, fetchPage)));
    for (const result of results) {
      if (result.ok) checked += 1;
      else failed += 1;
    }
  }

  if (failed > 0) {
    console.error(`check-jobs: ${failed} of ${urls.length} url checks failed`);
    return {
      status: 500,
      body: { ok: false, error: "Internal server error", checked, failed },
    };
  }

  return { status: 200, body: { ok: true, checked } };
}
