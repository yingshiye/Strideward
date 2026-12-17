import { after } from "next/server";
import { reserveAiBudget } from "@/lib/ai/server/budget";
import { recordAiCall } from "@/lib/ai/server/ai-calls";
import { getPreferences } from "@/lib/planner/server/queries";
import { AGENT_FEATURE, claudeAgentModel } from "@/lib/referrals/agent/prompt";
import { agentDeps } from "@/lib/referrals/server/agent-deps";
import { countRunsSince, failRun, finishRun, getRun, startRun } from "@/lib/referrals/server/agent-runs";
import { handleAgent, handleAgentStatus, runReferralAgent } from "@/lib/referrals/server/agent-handler";
import { getSupabaseServerClient } from "@/lib/supabase/server";
import { createServiceClient } from "@/lib/supabase/service";

// The referral agent: prepares unsent drafts for today's follow-ups. All logic and the rules live in agent-handler.ts.
// A run is ~5-12 model calls (about 5-11 s on Haiku); the loop stops itself at 45 s, so 60 leaves room on every Vercel plan.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(request: Request) {
  const supabase = await getSupabaseServerClient();
  // Run rows and call traces feed the agent's limits, so only the server writes them (users can read their own).
  const ledger = createServiceClient();
  return handleAgent(request, {
    apiKey: process.env.ANTHROPIC_API_KEY,
    now: () => new Date(),
    getUserId: async () => {
      const { data, error } = await supabase.auth.getUser();
      return error ? null : (data.user?.id ?? null);
    },
    reserveBudget: (uid) => reserveAiBudget(uid, "referral_agent"),
    countRunsSince: (uid, sinceIso) => countRunsSince(ledger, uid, sinceIso),
    tokensSince: async (uid, sinceIso) => {
      const { data, error } = await ledger.from("ai_calls").select("total_tokens").eq("user_id", uid).eq("feature", AGENT_FEATURE).gte("created_at", sinceIso).limit(2000);
      if (error) throw error;
      return data.reduce((n, r) => n + (r.total_tokens ?? 0), 0);
    },
    startRun: (uid, opts) => startRun(ledger, uid, opts, new Date()),
    finishRun: (uid, runId, view) => finishRun(ledger, uid, runId, view, new Date()),
    failRun: (uid, runId, code) => failRun(ledger, uid, runId, code, new Date()),
    getRun: (uid, runId) => getRun(supabase, uid, runId, new Date()),
    // The run keeps going after the response is sent, so closing the tab doesn't lose it.
    schedule: (work) => after(work),
    run: async (uid, runId, { useStyle, useSearch, useRules }) => {
      const now = new Date();
      const prefs = await getPreferences(supabase, uid);
      // Traces are grouped under the run id, so a run's model calls can be found from its row.
      const requestId = runId;
      return runReferralAgent(
        agentDeps(supabase, uid, {
          now,
          timeZone: prefs.timezone,
          useStyle,
          useRules,
          // Only with the opt-in AND a key; otherwise the model never sees the tool.
          search: useSearch && process.env.GEMINI_API_KEY ? { apiKey: process.env.GEMINI_API_KEY, requestId, onTrace: (trace) => void recordAiCall(ledger, uid, trace) } : undefined,
        }),
        (tools) =>
          claudeAgentModel({
            apiKey: process.env.ANTHROPIC_API_KEY ?? "",
            tools: tools.map((t) => t.declaration),
            requestId,
            // Already inside background work, so write the trace right away.
            sink: (trace) => recordAiCall(ledger, uid, trace),
          }),
      );
    },
  });
}

/** GET ?run=<id>: how a run is going, and its result when done. */
export async function GET(request: Request) {
  const supabase = await getSupabaseServerClient();
  return handleAgentStatus(request, {
    getUserId: async () => {
      const { data, error } = await supabase.auth.getUser();
      return error ? null : (data.user?.id ?? null);
    },
    getRun: async (uid, runId) => {
      // Reading a run also sweeps stale ones, which is a write, so it goes through the server-only client (scoped to uid).
      const r = await getRun(createServiceClient(), uid, runId, new Date());
      return r && { id: r.id, status: r.status, result: r.result, errorCode: r.errorCode };
    },
  });
}
