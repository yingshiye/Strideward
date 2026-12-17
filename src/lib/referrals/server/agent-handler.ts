// POST /api/referrals/agent: the agent prepares drafts for today's referral follow-ups. All behaviour lives here with
// injected dependencies so it can be tested without a network or database.
//
// A run is background work: POST records it (agent_runs), answers 202 with its id, and the run continues after the
// response, so closing the tab doesn't lose it. GET ?run=<id> reports how it is going.
//
// Rules:
//   - Signed-in users only. Tools read through the user's own RLS-scoped client (see agent-deps.ts).
//   - The agent can only save unsent drafts. Nothing is sent, deleted, or moved to another stage.
//   - One run at a time per user (the database enforces it), and rate-limited by counting agent_runs rows.
//   - The response carries what happened (stop reason, steps, tool names and outcomes) but never prompts, tool
//     arguments, or raw model errors. Those are never logged either.
import { retryHeaders, type BudgetDecision } from "@/lib/ai/server/budget";
import { z } from "zod";
import { checkCaptureLimit, type CaptureLimits } from "@/lib/planner/capture-auth";
import { runAgent, type Model, type RunResult, type StopReason } from "../agent/loop";
import { AGENT_TASK } from "../agent/prompt";
import { buildTools, type AgentDeps, type SavedDraft } from "../agent/tools";

export const MAX_AGENT_BODY_BYTES = 1024;
export const AGENT_LIMITS: CaptureLimits = { perMinute: 2, perDay: 10 };
/** Model tokens the agent may use per user in a rolling 24 hours. About 15 typical runs; a run itself stops at 40,000. */
export const AGENT_DAILY_TOKEN_BUDGET = 300_000;

export const agentRequestSchema = z.object({
  /** Let the agent see examples of messages you sent, to match your voice. Off unless asked. */
  useStyle: z.boolean().default(false),
  /** Let the agent search your whole experience library by meaning. Sends short search phrases to the embedding model. Off unless asked. */
  useSearch: z.boolean().default(false),
  /** Let the agent read the writing rules you turned on. Only those rule sentences are sent. Off unless asked. */
  useRules: z.boolean().default(false),
});

export type AgentStepView = { index: number; calls: { name: string; outcome: "ok" | "error" | "not_run"; error?: string }[] };

export type AgentRunView = {
  reason: StopReason;
  /** The model's answer, or a one-line account written in code when a limit stopped the run. */
  summary: string;
  drafts: SavedDraft[];
  steps: AgentStepView[];
  toolCalls: number;
  tokens: number;
  elapsedMs: number;
};

/** What the run keeps for the response. Tool arguments are dropped on purpose. */
export function viewOf(result: RunResult, saved: readonly SavedDraft[]): AgentRunView {
  return {
    reason: result.reason,
    summary: result.finalText,
    drafts: [...saved],
    steps: result.steps.map((s) => ({ index: s.index, calls: s.calls.map((c) => ({ name: c.name, outcome: c.outcome, ...(c.error ? { error: c.error } : {}) })) })),
    toolCalls: result.toolCalls,
    tokens: result.tokens,
    elapsedMs: result.elapsedMs,
  };
}

/** One agent run: the tools bound to `deps`, the loop driven by `model`. */
export async function runReferralAgent(deps: AgentDeps, model: (tools: ReturnType<typeof buildTools>["tools"]) => Model): Promise<AgentRunView> {
  const { tools, saved } = buildTools(deps);
  const result = await runAgent({ model: model(tools), tools, task: AGENT_TASK });
  return viewOf(result, saved);
}

export type RunState = { id: string; status: "running" | "done" | "failed"; result: AgentRunView | null; errorCode: string | null };

export type StartOutcome = { ok: true; id: string } | { ok: false; id: string | null };

export type AgentHandlerDeps = {
  apiKey: string | undefined;
  getUserId: () => Promise<string | null>;
  now: () => Date;
  /** How many runs this user started since the given ISO time. */
  countRunsSince: (userId: string, sinceIso: string) => Promise<number>;
  /** Model tokens the agent's calls used for this user since the given ISO time (from ai_calls). */
  tokensSince: (userId: string, sinceIso: string) => Promise<number>;
  /** Records a new running run, or says one is already running. */
  startRun: (userId: string, opts: { useStyle: boolean; useSearch: boolean }) => Promise<StartOutcome>;
  finishRun: (userId: string, runId: string, view: AgentRunView) => Promise<void>;
  failRun: (userId: string, runId: string, errorCode: string) => Promise<void>;
  getRun: (userId: string, runId: string) => Promise<RunState | null>;
  /** Keeps `work` going after the response has been sent (Next's `after`). */
  schedule: (work: () => Promise<void>) => void;
  run: (userId: string, runId: string, opts: { useStyle: boolean; useSearch: boolean; useRules: boolean }) => Promise<AgentRunView>;
  /** Reserves this run against the AI spend limits (see lib/ai/server/budget.ts). Routes must set it. */
  reserveBudget: (userId: string) => Promise<BudgetDecision>;
  limits?: CaptureLimits;
  tokenBudget?: number;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
const err = (status: number, error: string, message: string, headers?: Record<string, string>) => json(status, { error, message }, headers);

const FAILURE_MESSAGE: Record<string, string> = {
  ai_failed: "The assistant didn't answer. Try again, or start from a template.",
  stale: "That run was interrupted. Try again.",
};

export async function handleAgent(request: Request, deps: AgentHandlerDeps): Promise<Response> {
  const userId = await deps.getUserId();
  if (!userId) return err(401, "unauthenticated", "Your session expired. Sign in again.");
  if (!deps.apiKey) return err(503, "not_configured", "The assistant isn't set up on this server.");

  // The body is optional: an empty POST means defaults.
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return err(400, "invalid_input", "Couldn't read the request.");
  }
  if (new TextEncoder().encode(raw).length > MAX_AGENT_BODY_BYTES) return err(413, "too_large", "Request is too large.");
  let body: unknown = {};
  if (raw.trim()) {
    if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return err(415, "unsupported_media_type", "Send JSON.");
    try {
      body = JSON.parse(raw);
    } catch {
      return err(400, "invalid_input", "Couldn't read the request.");
    }
  }
  const parsed = agentRequestSchema.safeParse(body);
  if (!parsed.success) return err(400, "invalid_input", "Couldn't read the request.");
  const opts = { useStyle: parsed.data.useStyle, useSearch: parsed.data.useSearch, useRules: parsed.data.useRules };

  const limits = deps.limits ?? AGENT_LIMITS;
  const now = deps.now();
  try {
    const [minute, day] = await Promise.all([
      deps.countRunsSince(userId, new Date(now.getTime() - 60_000).toISOString()),
      deps.countRunsSince(userId, new Date(now.getTime() - 86_400_000).toISOString()),
    ]);
    const limit = checkCaptureLimit({ lastMinute: minute, lastDay: day }, limits);
    if (!limit.ok) {
      const message = limit.retryAfterSec <= 60 ? "The assistant just ran. Try again in a minute." : "You've used today's assistant runs. Templates still work.";
      return err(429, "rate_limited", message, { "Retry-After": String(limit.retryAfterSec) });
    }

    // A run is cut off at 40,000 tokens, so the most a user can go past the budget is one run.
    const used = await deps.tokensSince(userId, new Date(now.getTime() - 86_400_000).toISOString());
    if (used >= (deps.tokenBudget ?? AGENT_DAILY_TOKEN_BUDGET)) {
      return err(429, "budget_exceeded", "You've used today's assistant allowance. Templates still work.", { "Retry-After": "3600" });
    }

    const started = await deps.startRun(userId, opts);
    if (!started.ok) return json(409, { error: "already_running", message: "The assistant is already preparing drafts.", runId: started.id });

    const runId = started.id;
    // Reserve only once this request owns the run, so a duplicate request (409 above) is never charged.
    const budget = await deps.reserveBudget(userId);
    if (!budget.ok) {
      await deps.failRun(userId, runId, "budget").catch(() => undefined);
      return err(budget.status, budget.code, budget.message, retryHeaders(budget));
    }
    deps.schedule(async () => {
      try {
        const view = await deps.run(userId, runId, opts);
        // A model that failed before doing anything is a failed run; one that stopped partway still keeps what it did.
        if (view.reason === "model_error" && view.steps.length === 0) await deps.failRun(userId, runId, "ai_failed");
        else await deps.finishRun(userId, runId, view);
      } catch (e) {
        console.error("referrals agent failed:", e instanceof Error ? e.name : "unknown error");
        await deps.failRun(userId, runId, "server_error").catch(() => undefined);
      }
    });
    return json(202, { runId, status: "running" });
  } catch (e) {
    console.error("referrals agent failed:", e instanceof Error ? e.name : "unknown error");
    return err(500, "server_error", "Something went wrong. Try again.");
  }
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** GET /api/referrals/agent?run=<id>: how a run is going, and its result once it is done. */
export async function handleAgentStatus(request: Request, deps: Pick<AgentHandlerDeps, "getUserId" | "getRun">): Promise<Response> {
  const userId = await deps.getUserId();
  if (!userId) return err(401, "unauthenticated", "Your session expired. Sign in again.");
  const id = new URL(request.url).searchParams.get("run") ?? "";
  if (!RUN_ID.test(id)) return err(400, "invalid_input", "Couldn't read the request.");
  try {
    const run = await deps.getRun(userId, id);
    if (!run) return err(404, "not_found", "That run doesn't exist.");
    if (run.status === "running") return json(200, { status: "running" });
    if (run.status === "done" && run.result) return json(200, { status: "done", run: run.result });
    return json(200, { status: "failed", error: run.errorCode ?? "server_error", message: FAILURE_MESSAGE[run.errorCode ?? ""] ?? "Something went wrong. Try again." });
  } catch (e) {
    console.error("referrals agent status failed:", e instanceof Error ? e.name : "unknown error");
    return err(500, "server_error", "Something went wrong. Try again.");
  }
}
