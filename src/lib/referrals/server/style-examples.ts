// Loads the messages you sent and turns them into redacted voice examples for AI drafts.
// Every read uses the signed-in user's own client (RLS) with an explicit user_id filter as a second check.
import type { Tables } from "@/types/supabase";
import type { Supabase } from "@/lib/planner/server/context";
import { selectExamples, type SentMessage, type StyleExample } from "../style";
import { selectEditPairs, type EditPair } from "../style-rules";
import { asSentence, firstNameOf, renderTemplate, templatesForKind } from "../templates";

/** How many recent sent messages to consider; most are filtered out as templates or lightly edited drafts. */
const SENT_LOOKBACK = 40;

type Sent = Pick<Tables<"referral_messages">, "ask_id" | "kind" | "body" | "source" | "sent_at">;
type Draft = Pick<Tables<"referral_messages">, "ask_id" | "kind" | "body">;
type Ask = Pick<Tables<"referral_asks">, "id" | "contact_id" | "application_id">;
type Contact = Pick<Tables<"referral_contacts">, "id" | "full_name" | "company" | "hook">;
type App = Pick<Tables<"applications">, "id" | "company" | "role" | "job_ref" | "job_url">;

/**
 * Join sent messages with their ask, person and role, and with the text each started from: the unsent AI
 * drafts for the same ask and kind, or the built-in templates of that kind filled in for the ask.
 */
export function assembleSentMessages(input: { sent: Sent[]; drafts: Draft[]; asks: Ask[]; contacts: Contact[]; apps: App[] }): SentMessage[] {
  const askById = new Map(input.asks.map((a) => [a.id, a]));
  const contactById = new Map(input.contacts.map((c) => [c.id, c]));
  const appById = new Map(input.apps.map((a) => [a.id, a]));
  const out: SentMessage[] = [];
  for (const m of input.sent) {
    if (m.source === "template" || !m.sent_at) continue;
    const ask = askById.get(m.ask_id);
    const contact = ask && contactById.get(ask.contact_id);
    const app = ask && appById.get(ask.application_id);
    if (!contact || !app) continue;
    const bases =
      m.source === "ai"
        ? input.drafts.filter((d) => d.ask_id === m.ask_id && d.kind === m.kind).map((d) => d.body)
        : templatesForKind(m.kind).map(
            (t) =>
              renderTemplate(t.body, {
                first_name: firstNameOf(contact.full_name),
                company: app.company,
                role: app.role,
                job_id: app.job_ref,
                job_url: app.job_url,
                hook: asSentence(contact.hook),
              }).text,
          );
    out.push({
      kind: m.kind,
      body: m.body,
      source: m.source,
      sentAt: m.sent_at,
      bases,
      context: { personName: contact.full_name, personCompany: contact.company, company: app.company, role: app.role, jobRef: app.job_ref },
    });
  }
  return out;
}

/** The messages you sent, joined with who they went to and what they started from. Newest first. */
export async function loadSentMessages(supabase: Supabase, userId: string): Promise<SentMessage[]> {
  const sent = await supabase
    .from("referral_messages")
    .select("ask_id,kind,body,source,sent_at")
    .eq("user_id", userId)
    .not("sent_at", "is", null)
    .in("source", ["ai", "manual"])
    .order("sent_at", { ascending: false })
    .limit(SENT_LOOKBACK);
  if (sent.error) throw sent.error;
  if (!sent.data.length) return [];

  const askIds = [...new Set(sent.data.map((m) => m.ask_id))];
  const [drafts, asks] = await Promise.all([
    supabase.from("referral_messages").select("ask_id,kind,body").eq("user_id", userId).eq("source", "ai").is("sent_at", null).in("ask_id", askIds),
    supabase.from("referral_asks").select("id,contact_id,application_id").eq("user_id", userId).in("id", askIds),
  ]);
  if (drafts.error) throw drafts.error;
  if (asks.error) throw asks.error;
  const [contacts, apps] = await Promise.all([
    supabase.from("referral_contacts").select("id,full_name,company,hook").eq("user_id", userId).in("id", [...new Set(asks.data.map((a) => a.contact_id))]),
    supabase.from("applications").select("id,company,role,job_ref,job_url").eq("user_id", userId).in("id", [...new Set(asks.data.map((a) => a.application_id))]),
  ]);
  if (contacts.error) throw contacts.error;
  if (apps.error) throw apps.error;

  return assembleSentMessages({ sent: sent.data, drafts: drafts.data, asks: asks.data, contacts: contacts.data, apps: apps.data });
}

export async function loadStyleExamples(supabase: Supabase, userId: string): Promise<StyleExample[]> {
  return selectExamples(await loadSentMessages(supabase, userId));
}

/** Redacted (AI draft, what you sent) pairs for the messages you edited before sending. */
export async function loadEditPairs(supabase: Supabase, userId: string): Promise<EditPair[]> {
  return selectEditPairs(await loadSentMessages(supabase, userId));
}
