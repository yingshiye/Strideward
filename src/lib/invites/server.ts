// Server-side activation checks for code paths that are not behind the (dashboard) layout: API routes, server
// actions and anything that reads with the service role on a user's behalf. The database enforces the same rule
// (restrictive policies and guarded functions); this turns it into a clear answer instead of an empty result.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/supabase";

/** True when the account has redeemed an invite. Any error counts as not activated. */
export async function isActivated(supabase: SupabaseClient<Database>, userId: string): Promise<boolean> {
  try {
    const { data, error } = await supabase.from("account_activation").select("user_id").eq("user_id", userId).maybeSingle();
    return !error && !!data;
  } catch {
    return false;
  }
}
