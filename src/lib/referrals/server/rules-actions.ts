"use server";
// Writing-rule mutations: turn a rule on or off, edit it, add your own, delete it. A suggested rule does nothing until
// you turn it on. Each action authenticates, validates, writes through your own RLS client, and revalidates.
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { dbFail, fail, ok, withAction } from "@/lib/planner/server/context";
import * as S from "../schemas";
import { MAX_RULES_PER_USER } from "../style-rules";
import { loadActiveRuleTexts } from "./rules-queries";

const refresh = () => revalidatePath("/referrals");

export async function setStyleRuleStatus(raw: unknown) {
  return withAction(S.setRuleStatusInputSchema, raw, async (ctx, i) => {
    const { data, error } = await ctx.supabase.from("referral_style_rules").update({ status: i.status }).eq("id", i.ruleId).eq("user_id", ctx.userId).select("id");
    if (error) return dbFail("rules: status", error);
    if (!data.length) return fail("not_found");
    refresh();
    return ok({ ruleId: i.ruleId });
  });
}

export async function updateStyleRule(raw: unknown) {
  return withAction(S.updateRuleInputSchema, raw, async (ctx, i) => {
    const { data, error } = await ctx.supabase.from("referral_style_rules").update({ text: i.text, kind: i.kind }).eq("id", i.ruleId).eq("user_id", ctx.userId).select("id");
    if (error?.code === "23505") return fail("invalid_input", { message: "You already have that rule" });
    if (error) return dbFail("rules: update", error);
    if (!data.length) return fail("not_found");
    refresh();
    return ok({ ruleId: i.ruleId });
  });
}

export async function deleteStyleRule(raw: unknown) {
  return withAction(S.deleteRuleInputSchema, raw, async (ctx, i) => {
    const { data, error } = await ctx.supabase.from("referral_style_rules").delete().eq("id", i.ruleId).eq("user_id", ctx.userId).select("id");
    if (error) return dbFail("rules: delete", error);
    if (!data.length) return fail("not_found");
    refresh();
    return ok({ ruleId: i.ruleId });
  });
}

/** A rule you wrote yourself starts on: you wrote it, so there is nothing to approve. */
export async function addStyleRule(raw: unknown) {
  return withAction(S.addRuleInputSchema, raw, async (ctx, i) => {
    const { count, error: countError } = await ctx.supabase.from("referral_style_rules").select("id", { count: "exact", head: true }).eq("user_id", ctx.userId);
    if (countError) return dbFail("rules: count", countError);
    if ((count ?? 0) >= MAX_RULES_PER_USER) return fail("invalid_input", { message: "You have the most rules allowed. Delete one first." });
    const { data, error } = await ctx.supabase.from("referral_style_rules").insert({ user_id: ctx.userId, text: i.text, kind: i.kind, status: "on", evidence_count: 0 }).select("id").single();
    if (error?.code === "23505") return fail("invalid_input", { message: "You already have that rule" });
    if (error) return dbFail("rules: add", error);
    refresh();
    return ok({ ruleId: data.id });
  });
}

/** The rules the draft panel would apply: texts of rules that are on. */
export async function getActiveStyleRules(raw: unknown = {}) {
  return withAction(z.object({}), raw, async (ctx) => {
    try {
      return ok({ rules: await loadActiveRuleTexts(ctx.supabase, ctx.userId) });
    } catch (e) {
      return dbFail("rules: active", e as never);
    }
  });
}
