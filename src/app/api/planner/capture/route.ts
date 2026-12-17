import { handleCapture } from "@/lib/planner/server/capture-handler";
import { isActivated } from "@/lib/invites/server";
import { createServiceClient } from "@/lib/supabase/service";

// External capture endpoint (Apple Shortcuts, Raycast). All logic and the threat model live in
// capture-handler.ts. The service-role client is created lazily, only after the request is authenticated,
// and it can only do the two things below.
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request) {
  return handleCapture(request, {
    env: { token: process.env.PLANNER_CAPTURE_TOKEN, userId: process.env.PLANNER_CAPTURE_USER_ID },
    now: () => new Date(),
    countSince: async (userId, sinceIso) => {
      const { count, error } = await createServiceClient()
        .from("planner_inbox_items").select("id", { count: "exact", head: true }).eq("user_id", userId).gte("created_at", sinceIso);
      if (error) throw error;
      return count ?? 0;
    },
    insert: async (userId, text) => {
      // The configured account must be an activated one, like every other account.
      if (!(await isActivated(createServiceClient(), userId))) throw new Error("capture account is not activated");
      const { error } = await createServiceClient().from("planner_inbox_items").insert({ user_id: userId, raw_text: text });
      if (error) throw error;
    },
  });
}
