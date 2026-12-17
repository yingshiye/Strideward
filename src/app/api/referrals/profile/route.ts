import { after } from "next/server";
import { reserveAiBudget } from "@/lib/ai/server/budget";
import { createServiceClient } from "@/lib/supabase/service";
import { recordAiCall } from "@/lib/ai/server/ai-calls";
import { tracedGenerator } from "@/lib/ai/traced-generate";
import { historyFrom, PROFILE_RESPONSE_SCHEMA } from "@/lib/referrals/profile";
import { handleProfile } from "@/lib/referrals/server/profile-handler";
import { getSupabaseServerClient } from "@/lib/supabase/server";

// Fill the Add person form from pasted profile text. All logic lives in profile-handler.ts.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  const supabase = await getSupabaseServerClient();
  let userId: string | null = null;
  return handleProfile(request, {
    apiKey: process.env.GEMINI_API_KEY,
    getUserId: async () => {
      const { data, error } = await supabase.auth.getUser();
      userId = error ? null : (data.user?.id ?? null);
      return userId;
    },
    loadHistory: async (userId) => {
      const [sections, entries, blocks] = await Promise.all([
        supabase.from("resume_sections").select("id,title,layout_kind").eq("user_id", userId),
        supabase.from("resume_entries").select("section_id,organization").eq("user_id", userId),
        supabase.from("resume_library_blocks").select("default_section_title,layout_kind,organization").eq("user_id", userId),
      ]);
      for (const r of [sections, entries, blocks]) if (r.error) throw r.error;
      const sectionById = new Map((sections.data ?? []).map((s) => [s.id, s]));
      return historyFrom([
        ...(blocks.data ?? []).map((b) => ({ organization: b.organization, layout_kind: b.layout_kind, section: b.default_section_title })),
        ...(entries.data ?? []).flatMap((e) => {
          const s = sectionById.get(e.section_id);
          return s ? [{ organization: e.organization, layout_kind: s.layout_kind, section: s.title }] : [];
        }),
      ]);
    },
    reserveBudget: (uid) => reserveAiBudget(uid, "referral_profile"),
    generate: tracedGenerator({
      apiKey: process.env.GEMINI_API_KEY ?? "",
      feature: "referral_profile",
      schema: PROFILE_RESPONSE_SCHEMA,
      requestId: crypto.randomUUID(),
      sink: (trace) => {
        if (userId) after(() => recordAiCall(createServiceClient(), userId!, trace));
      },
    }),
  });
}
