import { after } from "next/server";
import { reserveAiBudget } from "@/lib/ai/server/budget";
import { createServiceClient } from "@/lib/supabase/service";
import { recordAiCall } from "@/lib/ai/server/ai-calls";
import { generateRulesWithClaude, handleSuggestRules, RULES_FEATURE } from "@/lib/referrals/server/rules-handler";
import { loadStyleRules } from "@/lib/referrals/server/rules-queries";
import { loadEditPairs } from "@/lib/referrals/server/style-examples";
import { getSupabaseServerClient } from "@/lib/supabase/server";

// Suggests writing rules from how you edit AI drafts. All logic and the rules live in rules-handler.ts.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 30;

export async function POST(request: Request) {
  const supabase = await getSupabaseServerClient();
  let userId: string | null = null;
  return handleSuggestRules(request, {
    apiKey: process.env.ANTHROPIC_API_KEY,
    now: () => new Date(),
    getUserId: async () => {
      const { data, error } = await supabase.auth.getUser();
      userId = error ? null : (data.user?.id ?? null);
      return userId;
    },
    countCallsSince: async (uid, sinceIso) => {
      const { count, error } = await supabase.from("ai_calls").select("id", { count: "exact", head: true }).eq("user_id", uid).eq("feature", RULES_FEATURE).gte("created_at", sinceIso);
      if (error) throw error;
      return count ?? 0;
    },
    reserveBudget: (uid) => reserveAiBudget(uid, "referral_rules"),
    loadPairs: (uid) => loadEditPairs(supabase, uid),
    loadRules: async (uid) => (await loadStyleRules(supabase, uid)).map((r) => ({ text: r.text, kind: r.kind, status: r.status })),
    generate: (prompt) =>
      generateRulesWithClaude(prompt, {
        apiKey: process.env.ANTHROPIC_API_KEY ?? "",
        requestId: crypto.randomUUID(),
        // Written after the response is sent, so tracing never slows this down.
        sink: (trace) => after(() => recordAiCall(createServiceClient(), userId ?? "", trace)),
      }),
    // The unique index is on lower(btrim(text)), which upsert can't name, so insert one by one and skip duplicates (23505).
    saveSuggested: async (uid, rules) => {
      let added = 0;
      for (const r of rules) {
        const { error } = await supabase.from("referral_style_rules").insert({ user_id: uid, text: r.text, kind: r.kind, status: "suggested", evidence_count: r.evidence });
        if (!error) added++;
        else if (error.code !== "23505") throw error;
      }
      return added;
    },
  });
}
