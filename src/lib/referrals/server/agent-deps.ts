// Binds the agent's tools to the database. Every read and write goes through the signed-in user's own
// RLS-scoped client, with an explicit user_id filter as a second check. The only write is one unsent AI draft.
import type { Supabase } from "@/lib/planner/server/context";
import { resumeFacts } from "../facts";
import { loadResumeDraft } from "@/lib/resume/draft";
import type { AgentDeps } from "../agent/tools";
import { dueToday } from "../stats";
import type { Channel, MessageKind } from "../types";
import { searchExperience } from "./search-experience";
import { loadActiveRuleTexts } from "./rules-queries";
import { loadStyleExamples } from "./style-examples";
import type { EmbedInput } from "@/lib/ai/embed";

const CHANNEL_FOR: Record<MessageKind, Channel> = { connection_note: "connection_note", ask: "message", follow_up: "message", thank_you: "message" };

export function agentDeps(supabase: Supabase, userId: string, o: { now: Date; timeZone: string; useStyle: boolean; /** Set to give the agent the writing-rules tool (only rules you turned on). */ useRules?: boolean; /** Set to give the agent the search tool. Left out unless the user opted in. */ search?: Pick<EmbedInput, "apiKey" | "fetchImpl" | "requestId" | "onTrace"> }): AgentDeps {
  return {
    listDueAsks: async () => {
      const asks = await supabase.from("referral_asks").select("*").eq("user_id", userId).not("next_action_at", "is", null);
      if (asks.error) throw asks.error;
      const due = dueToday(asks.data ?? [], o.now, o.timeZone);
      if (due.length === 0) return [];
      const [contacts, apps] = await Promise.all([
        supabase.from("referral_contacts").select("id,full_name,title,company").eq("user_id", userId).in("id", due.map((d) => d.contact_id)),
        supabase.from("applications").select("id,company,role,job_ref,job_description").eq("user_id", userId).in("id", due.map((d) => d.application_id)),
      ]);
      if (contacts.error) throw contacts.error;
      if (apps.error) throw apps.error;
      const contactById = new Map(contacts.data.map((c) => [c.id, c]));
      const appById = new Map(apps.data.map((a) => [a.id, a]));
      return due.flatMap((d) => {
        const c = contactById.get(d.contact_id);
        const a = appById.get(d.application_id);
        if (!c || !a || !d.next_action_kind) return [];
        return [
          {
            askId: d.id,
            personName: c.full_name,
            personTitle: c.title,
            personCompany: c.company,
            company: a.company,
            role: a.role,
            jobRef: a.job_ref,
            stage: d.stage,
            nextAction: d.next_action_kind,
            overdue: d.overdue,
            hasJd: !!a.job_description?.trim(),
          },
        ];
      });
    },

    loadAsk: async (askId) => {
      const { data: ask, error } = await supabase.from("referral_asks").select("*").eq("id", askId).eq("user_id", userId).maybeSingle();
      if (error) throw error;
      if (!ask) return null;
      const [contact, app, sent] = await Promise.all([
        supabase.from("referral_contacts").select("full_name,title,company,relationship,hook").eq("id", ask.contact_id).eq("user_id", userId).maybeSingle(),
        supabase.from("applications").select("company,role,job_ref,job_description").eq("id", ask.application_id).eq("user_id", userId).maybeSingle(),
        supabase.from("referral_messages").select("kind").eq("ask_id", askId).eq("user_id", userId).not("sent_at", "is", null),
      ]);
      if (contact.error) throw contact.error;
      if (app.error) throw app.error;
      if (sent.error) throw sent.error;
      if (!contact.data || !app.data) return null;
      const c = contact.data;
      return {
        jd: app.data.job_description,
        role: { company: app.data.company, role: app.data.role, jobRef: app.data.job_ref },
        person: { fullName: c.full_name, title: c.title, company: c.company, relationship: c.relationship, hook: c.hook },
        stage: ask.stage,
        sentKinds: [...new Set(sent.data.map((m) => m.kind))],
      };
    },

    listResumes: async () => {
      const { data, error } = await supabase.from("resumes").select("id,name").eq("user_id", userId).is("archived_at", null).order("updated_at", { ascending: false });
      if (error) throw error;
      return data;
    },

    loadResume: async (resumeId) => {
      // RLS scopes this to the user's own resumes; an id that isn't theirs comes back empty.
      const draft = await loadResumeDraft(supabase, resumeId);
      return draft ? resumeFacts(draft) : null;
    },

    // Left out entirely unless the user opted in, so the model can't even see the tool.
    ...(o.useStyle ? { loadStyleExamples: () => loadStyleExamples(supabase, userId) } : {}),

    ...(o.useRules ? { loadWritingRules: () => loadActiveRuleTexts(supabase, userId) } : {}),

    ...(o.search ? { searchExperience: searchExperience(supabase, userId, o.search) } : {}),

    saveDraft: async (askId, kind, body) => {
      // An unsent AI draft of this kind is already waiting (from an earlier run): leave it alone.
      const existing = await supabase
        .from("referral_messages")
        .select("id")
        .eq("user_id", userId)
        .eq("ask_id", askId)
        .eq("kind", kind)
        .eq("source", "ai")
        .is("sent_at", null)
        .limit(1);
      if (existing.error) throw existing.error;
      if (existing.data.length > 0) return false;
      const { error } = await supabase
        .from("referral_messages")
        .insert({ user_id: userId, ask_id: askId, kind, channel: CHANNEL_FOR[kind], body: body.slice(0, 2000), source: "ai" });
      if (error) throw error;
      return true;
    },
  };
}
