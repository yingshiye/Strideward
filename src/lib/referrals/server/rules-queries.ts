// Reads of your writing rules. Every read uses the signed-in user's own client with an explicit user_id filter.
import type { Supabase } from "@/lib/planner/server/context";
import type { MessageKind } from "../types";
import type { StyleRuleStatus } from "@/types/supabase";

export type StyleRuleRow = { id: string; text: string; kind: MessageKind | null; status: StyleRuleStatus; evidenceCount: number; createdAt: string };

export async function loadStyleRules(supabase: Supabase, userId: string): Promise<StyleRuleRow[]> {
  const { data, error } = await supabase
    .from("referral_style_rules")
    .select("id,text,kind,status,evidence_count,created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(100);
  if (error) throw error;
  return data.map((r) => ({ id: r.id, text: r.text, kind: r.kind, status: r.status, evidenceCount: r.evidence_count, createdAt: r.created_at }));
}

/** Texts of the rules you turned on. */
export async function loadActiveRuleTexts(supabase: Supabase, userId: string): Promise<{ text: string; kind: MessageKind | null }[]> {
  const { data, error } = await supabase.from("referral_style_rules").select("text,kind").eq("user_id", userId).eq("status", "on").order("created_at", { ascending: true }).limit(30);
  if (error) throw error;
  return data;
}
