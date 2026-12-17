// The one place that decides whether a model call may happen. Every route that calls a paid model reserves
// budget here first (a test enforces it). The reservation is written by reserve_ai_budget() into ai_usage, a
// table users cannot edit, so a user cannot reset their own limit the way they could with ai_calls.
//
// What each call costs and how often it may run is decided in the database (ai_budget_policy and
// ai_budget_settings), not here and not by the caller, so nobody can pass their own limits. The costs are fixed
// estimates, not measured tokens: a flat charge can't be gamed and needs no settle step.
import { createServiceClient } from "@/lib/supabase/service";

/** Must match the rows in ai_budget_policy; a real-database test checks that each of these can be reserved. */
export const AI_FEATURES = ["referral_agent", "referral_draft", "referral_rules", "extract_job", "referral_profile"] as const;
export type AiFeature = (typeof AI_FEATURES)[number];

type Env = Record<string, string | undefined>;

/** `AI_ENABLED=false` (or 0, off, no) is the kill switch. Anything else, or nothing, means on. */
export function aiEnabled(env: Env = process.env): boolean {
  return !["false", "0", "off", "no"].includes((env.AI_ENABLED ?? "").trim().toLowerCase());
}

export type BudgetDecision =
  | { ok: true }
  | { ok: false; status: 403 | 429 | 503; code: "rate_limited" | "budget_exceeded" | "ai_paused" | "not_activated" | "unavailable"; message: string; retryAfterSec: number };

const DENIED: Record<string, { status: 403 | 429 | 503; code: "rate_limited" | "budget_exceeded" | "ai_paused" | "not_activated"; message: string }> = {
  inactive: { status: 403, code: "not_activated", message: "Enter an invite code to use AI features." },
  rate_minute: { status: 429, code: "rate_limited", message: "That's a lot at once. Try again in a minute." },
  rate_day: { status: 429, code: "rate_limited", message: "You've used today's AI allowance for this. Everything else still works." },
  budget: { status: 429, code: "budget_exceeded", message: "You've used today's AI allowance. Everything else still works." },
  global: { status: 503, code: "ai_paused", message: "AI features are paused for now. Everything else still works." },
};

/** Turns the database's answer into a decision. Anything it doesn't recognise is a refusal, never a pass. */
export function readDecision(data: unknown): BudgetDecision {
  const d = (data ?? {}) as { allowed?: unknown; reason?: unknown; retry_after_sec?: unknown };
  if (d.allowed === true) return { ok: true };
  const hit = typeof d.reason === "string" ? DENIED[d.reason] : undefined;
  const retry = typeof d.retry_after_sec === "number" && d.retry_after_sec > 0 ? Math.min(d.retry_after_sec, 86_400) : 3600;
  if (hit) return { ok: false, ...hit, retryAfterSec: retry };
  return { ok: false, status: 503, code: "unavailable", message: "AI isn't available right now. Try again later.", retryAfterSec: 60 };
}

const PAUSED: BudgetDecision = { ok: false, status: 503, code: "ai_paused", message: DENIED.global.message, retryAfterSec: 3600 };

/** The one method reserveAiBudget needs, so tests can pass a fake. */
type RpcClient = { rpc: (fn: "reserve_ai_budget", args: { p_user_id: string; p_feature: string }) => PromiseLike<{ data: unknown; error: { code?: string } | null }> };

/**
 * Reserve one model call for a user the route has already authenticated. The database function is callable by
 * the service role only, so a signed-in user cannot write to the ledger themselves. Fails closed: an error
 * (including a missing service key) is a refusal.
 */
export async function reserveAiBudget(userId: string, feature: AiFeature, opts: { env?: Env; client?: RpcClient } = {}): Promise<BudgetDecision> {
  if (!aiEnabled(opts.env)) return PAUSED;
  try {
    const client = opts.client ?? (createServiceClient() as unknown as RpcClient);
    const { data, error } = await client.rpc("reserve_ai_budget", { p_user_id: userId, p_feature: feature });
    if (error) {
      console.error("ai budget: reserve failed:", error.code ?? "unknown");
      return readDecision(null);
    }
    return readDecision(data);
  } catch (e) {
    console.error("ai budget: reserve failed:", e instanceof Error ? e.name : "unknown error");
    return readDecision(null);
  }
}

/** For handlers: the headers of a refusal. */
export function retryHeaders(d: Extract<BudgetDecision, { ok: false }>): Record<string, string> {
  return { "Retry-After": String(d.retryAfterSec) };
}
