import type { SupabaseClient } from "@supabase/supabase-js";

/** Sets access_settings.invite_required (service role) and returns the previous value so a test can put it back. */
export async function setInviteRequired(admin: SupabaseClient, value: boolean): Promise<boolean> {
  const { data } = await admin.from("access_settings").select("invite_required").eq("id", true).single();
  const { error } = await admin.from("access_settings").update({ invite_required: value }).eq("id", true);
  if (error) throw new Error(`could not set invite_required: ${error.message}`);
  return !!data?.invite_required;
}
