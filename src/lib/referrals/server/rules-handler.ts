// POST /api/referrals/rules/suggest: reads the redacted pairs of (AI draft, what you sent) and proposes writing rules.
// All behaviour lives here with injected dependencies so it can be tested without a network or database.
//
// Rules:
//   - Signed-in users only; reads go through the user's own RLS-scoped client.
//   - Needs at least MIN_PAIRS edited messages; the model sees only redacted pairs, never names, companies or roles.
//   - New rules are saved as 'suggested'. Nothing is applied until the user turns a rule on.
//   - Rate-limited from the database (calls in ai_calls). Prompts, messages and raw model errors are never logged.
import { retryHeaders, type BudgetDecision } from "@/lib/ai/server/budget";
import { checkCaptureLimit, type CaptureLimits } from "@/lib/planner/capture-auth";
import { generateWithToolsClaude } from "@/lib/ai/claude";
import type { AiTrace } from "@/lib/ai/trace";
import { buildRulesPrompt, MAX_RULES_PER_USER, MIN_PAIRS, SUBMIT_RULES_TOOL, validateProposedRules, type EditPair, type ProposedRule, type StoredRule } from "../style-rules";

export const MAX_RULES_BODY_BYTES = 1024;
export const RULES_FEATURE = "referral_rules";
export const RULES_LIMITS: CaptureLimits = { perMinute: 2, perDay: 10 };

export type RulesDeps = {
  apiKey: string | undefined;
  getUserId: () => Promise<string | null>;
  now: () => Date;
  /** Model calls this user made for this feature since the given ISO time. */
  countCallsSince: (userId: string, sinceIso: string) => Promise<number>;
  loadPairs: (userId: string) => Promise<EditPair[]>;
  /** All the user's rules, whatever their status. */
  loadRules: (userId: string) => Promise<StoredRule[]>;
  /** The arguments of the model's submit_rules call. Throws when it didn't answer usably. */
  generate: (prompt: string) => Promise<unknown>;
  saveSuggested: (userId: string, rules: ProposedRule[]) => Promise<number>;
  /** Reserves this call against the AI spend limits (see lib/ai/server/budget.ts). Routes must set it. */
  reserveBudget: (userId: string) => Promise<BudgetDecision>;
  limits?: CaptureLimits;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
const err = (status: number, error: string, message: string, extra: Record<string, unknown> = {}, headers?: Record<string, string>) => json(status, { error, message, ...extra }, headers);

export async function handleSuggestRules(request: Request, deps: RulesDeps): Promise<Response> {
  const userId = await deps.getUserId();
  if (!userId) return err(401, "unauthenticated", "Your session expired. Sign in again.");
  if (!deps.apiKey) return err(503, "not_configured", "The assistant isn't set up on this server.");

  try {
    if (new TextEncoder().encode(await request.text()).length > MAX_RULES_BODY_BYTES) return err(413, "too_large", "Request is too large.");
  } catch {
    return err(400, "invalid_input", "Couldn't read the request.");
  }

  const limits = deps.limits ?? RULES_LIMITS;
  const now = deps.now();
  try {
    const [minute, day] = await Promise.all([
      deps.countCallsSince(userId, new Date(now.getTime() - 60_000).toISOString()),
      deps.countCallsSince(userId, new Date(now.getTime() - 86_400_000).toISOString()),
    ]);
    const limit = checkCaptureLimit({ lastMinute: minute, lastDay: day }, limits);
    if (!limit.ok) {
      const message = limit.retryAfterSec <= 60 ? "That just ran. Try again in a minute." : "You've used today's rule updates. Try again tomorrow.";
      return err(429, "rate_limited", message, {}, { "Retry-After": String(limit.retryAfterSec) });
    }

    const [pairs, existing] = await Promise.all([deps.loadPairs(userId), deps.loadRules(userId)]);
    if (pairs.length < MIN_PAIRS) {
      return err(422, "not_enough_edits", `Send at least ${MIN_PAIRS} AI drafts after editing them, then try again. You have ${pairs.length}.`, { have: pairs.length, need: MIN_PAIRS });
    }
    const room = MAX_RULES_PER_USER - existing.length;
    if (room <= 0) return err(422, "too_many_rules", "You have the most rules allowed. Delete one first.");

    const budget = await deps.reserveBudget(userId);
    if (!budget.ok) return err(budget.status, budget.code, budget.message, {}, retryHeaders(budget));

    let output: unknown;
    try {
      output = await deps.generate(buildRulesPrompt(pairs, existing));
    } catch (e) {
      console.error("referrals rules: model call failed:", e instanceof Error ? e.name : "unknown error");
      return err(502, "ai_failed", "The assistant didn't answer. Try again in a minute.");
    }

    const rules = validateProposedRules(output, { pairCount: pairs.length, existing, room });
    const added = rules.length > 0 ? await deps.saveSuggested(userId, rules) : 0;
    return json(200, { added, pairsUsed: pairs.length });
  } catch (e) {
    console.error("referrals rules failed:", e instanceof Error ? e.name : "unknown error");
    return err(500, "server_error", "Something went wrong. Try again.");
  }
}

type ToolCaller = typeof generateWithToolsClaude;

/** Ask Claude for rules. It answers by calling submit_rules; anything else is an unusable answer. */
export async function generateRulesWithClaude(
  prompt: string,
  o: { apiKey: string; requestId?: string; sink?: (trace: AiTrace) => void; call?: ToolCaller },
): Promise<unknown> {
  const call = o.call ?? generateWithToolsClaude;
  try {
    const turn = await call({
      apiKey: o.apiKey,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      tools: [SUBMIT_RULES_TOOL],
      feature: RULES_FEATURE,
      requestId: o.requestId,
    });
    o.sink?.(turn.trace);
    const answer = turn.calls.find((c) => c.name === SUBMIT_RULES_TOOL.name);
    if (!answer) throw new Error("no submit_rules call");
    return answer.args;
  } catch (e) {
    const trace = (e as { trace?: AiTrace | null }).trace;
    if (trace) o.sink?.(trace);
    throw e;
  }
}
