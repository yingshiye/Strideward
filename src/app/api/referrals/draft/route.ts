import { after } from "next/server";
import { reserveAiBudget } from "@/lib/ai/server/budget";
import { createServiceClient } from "@/lib/supabase/service";
import { recordAiCall } from "@/lib/ai/server/ai-calls";
import { tracedGenerator } from "@/lib/ai/traced-generate";
import { DRAFT_RESPONSE_SCHEMA } from "@/lib/referrals/ai";
import { resumeFacts } from "@/lib/referrals/facts";
import { handleDraft } from "@/lib/referrals/server/draft-handler";
import { loadActiveRuleTexts } from "@/lib/referrals/server/rules-queries";
import { loadStyleExamples } from "@/lib/referrals/server/style-examples";
import { loadResumeDraft } from "@/lib/resume/draft";
import { getSupabaseServerClient } from "@/lib/supabase/server";

// AI drafts for one referral ask. All logic and the rules live in draft-handler.ts. Every read and write
// uses the signed-in user's own client, so RLS scopes it; the explicit user_id filters are a second check.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const supabase = await getSupabaseServerClient();
  let userId: string | null = null;
  return handleDraft(request, {
    apiKey: process.env.GEMINI_API_KEY,
    now: () => new Date(),
    getUserId: async () => {
      const { data, error } = await supabase.auth.getUser();
      userId = error ? null : (data.user?.id ?? null);
      return userId;
    },
    countDraftRowsSince: async (userId, sinceIso) => {
      const { count, error } = await supabase
        .from("referral_messages")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .eq("source", "ai")
        .is("sent_at", null)
        .gte("created_at", sinceIso);
      if (error) throw error;
      return count ?? 0;
    },
    loadAsk: async (userId, askId) => {
      const { data: ask, error } = await supabase
        .from("referral_asks")
        .select("contact_id,application_id")
        .eq("id", askId)
        .eq("user_id", userId)
        .maybeSingle();
      if (error) throw error;
      if (!ask) return null;
      const [contact, app] = await Promise.all([
        supabase.from("referral_contacts").select("full_name,title,company,relationship,hook").eq("id", ask.contact_id).eq("user_id", userId).maybeSingle(),
        supabase.from("applications").select("company,role,job_ref,job_description").eq("id", ask.application_id).eq("user_id", userId).maybeSingle(),
      ]);
      if (contact.error) throw contact.error;
      if (app.error) throw app.error;
      if (!contact.data || !app.data) return null;
      const c = contact.data;
      return {
        jd: app.data.job_description,
        role: { company: app.data.company, role: app.data.role, jobRef: app.data.job_ref },
        person: { fullName: c.full_name, title: c.title, company: c.company, relationship: c.relationship, hook: c.hook },
      };
    },
    loadResume: async (_userId, resumeId) => {
      const draft = await loadResumeDraft(supabase, resumeId);
      return draft ? resumeFacts(draft) : null;
    },
    loadStyleExamples: (userId) => loadStyleExamples(supabase, userId),
    loadRules: (userId) => loadActiveRuleTexts(supabase, userId),
    reserveBudget: (uid) => reserveAiBudget(uid, "referral_draft"),
    generate: tracedGenerator({
      apiKey: process.env.GEMINI_API_KEY ?? "",
      feature: "referral_draft",
      schema: DRAFT_RESPONSE_SCHEMA,
      requestId: crypto.randomUUID(),
      // Written after the response is sent, so tracing never slows a draft down.
      sink: (trace) => {
        if (userId) after(() => recordAiCall(createServiceClient(), userId!, trace));
      },
    }),
    saveDrafts: async (userId, askId, drafts) => {
      const rows = (
        [
          ["connection_note", "connection_note"],
          ["ask", "message"],
          ["follow_up", "message"],
          ["thank_you", "message"],
        ] as const
      ).map(([kind, channel]) => ({ user_id: userId, ask_id: askId, kind, channel, body: drafts[kind].slice(0, 2000), source: "ai" as const }));
      const { error } = await supabase.from("referral_messages").insert(rows);
      if (error) throw error;
    },
  });
}
