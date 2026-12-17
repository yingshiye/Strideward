// Read side of the Referrals page. Plain joins in code (the generated types carry no relationships).
import type { ApplicationStatus, Tables } from "@/types/supabase";
import type { Supabase } from "@/lib/planner/server/context";
import { resumeSchool } from "../facts";
import { dueToday, funnel, type Funnel } from "../stats";

export type ReferralRoleOption = Pick<Tables<"applications">, "id" | "company" | "role" | "status" | "job_ref" | "job_url"> & {
  /** Whether a JD is saved; the JD itself stays on the server. */
  has_jd: boolean;
};

export type AiDrafts = Partial<Record<Tables<"referral_messages">["kind"], string>>;

export type ReferralResume = {
  id: string;
  name: string;
  /** Your name and school as this resume states them, for {{my_name}} and {{school}}. */
  fullName: string | null;
  school: string | null;
};

export type ReferralRow = {
  ask: Tables<"referral_asks">;
  contact: Tables<"referral_contacts">;
  role: ReferralRoleOption;
  /** The latest message sent on this ask, if any. */
  lastSent: { kind: Tables<"referral_messages">["kind"]; sent_at: string } | null;
};

export type ReferralsData = {
  rows: ReferralRow[];
  /** People with no ask yet. */
  unlinkedContacts: Tables<"referral_contacts">[];
  roles: ReferralRoleOption[];
  funnel: Funnel;
  dueAskIds: string[];
  overdueAskIds: string[];
  timeZone: string;
  /** The latest unsent AI draft of each kind, per ask. */
  aiDrafts: Record<string, AiDrafts>;
  /** Resumes you can draft from (not archived), most recently edited first. */
  resumes: ReferralResume[];
};

const ROLE_ORDER: Record<ApplicationStatus, number> = { wishlist: 0, applied: 1, oa: 2, interview: 3, offer: 4, rejected: 5 };

export async function loadReferrals(supabase: Supabase, userId: string, now: Date, timeZone: string): Promise<ReferralsData> {
  const [contacts, asks, roles, sent, drafts, resumes] = await Promise.all([
    supabase.from("referral_contacts").select("*").eq("user_id", userId).order("created_at", { ascending: false }),
    supabase.from("referral_asks").select("*").eq("user_id", userId).order("updated_at", { ascending: false }),
    supabase
      .from("applications")
      .select("id,company,role,status,job_ref,job_url,job_description")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
    supabase
      .from("referral_messages")
      .select("ask_id,kind,sent_at")
      .eq("user_id", userId)
      .not("sent_at", "is", null)
      .order("sent_at", { ascending: false })
      .limit(500),
    supabase
      .from("referral_messages")
      .select("ask_id,kind,body")
      .eq("user_id", userId)
      .eq("source", "ai")
      .is("sent_at", null)
      .order("created_at", { ascending: false })
      .limit(200),
    supabase.from("resumes").select("id,name").eq("user_id", userId).is("archived_at", null).order("updated_at", { ascending: false }),
  ]);
  for (const r of [contacts, asks, roles, sent, drafts, resumes]) if (r.error) throw r.error;

  const resumeIds = (resumes.data ?? []).map((r) => r.id);
  const [headers, sections] = await Promise.all([
    supabase.from("resume_headers").select("resume_id,full_name").eq("user_id", userId).in("resume_id", resumeIds),
    supabase.from("resume_sections").select("*").eq("user_id", userId).eq("layout_kind", "education").in("resume_id", resumeIds),
  ]);
  if (headers.error) throw headers.error;
  if (sections.error) throw sections.error;
  const education = await supabase
    .from("resume_entries")
    .select("*")
    .eq("user_id", userId)
    .in("section_id", sections.data.map((s) => s.id));
  if (education.error) throw education.error;
  const nameByResume = new Map(headers.data.map((h) => [h.resume_id, h.full_name?.trim() || null]));

  const aiDrafts: Record<string, AiDrafts> = {};
  for (const m of drafts.data ?? []) {
    const forAsk = (aiDrafts[m.ask_id] ??= {});
    forAsk[m.kind] ??= m.body;
  }
  const roleOptions: ReferralRoleOption[] = (roles.data ?? []).map(({ job_description, ...r }) => ({
    ...r,
    has_jd: !!job_description?.trim(),
  }));

  const contactById = new Map((contacts.data ?? []).map((c) => [c.id, c]));
  const roleById = new Map(roleOptions.map((a) => [a.id, a]));
  const lastSentByAsk = new Map<string, ReferralRow["lastSent"]>();
  for (const m of sent.data ?? []) {
    if (m.sent_at && !lastSentByAsk.has(m.ask_id)) lastSentByAsk.set(m.ask_id, { kind: m.kind, sent_at: m.sent_at });
  }

  const rows: ReferralRow[] = [];
  for (const ask of asks.data ?? []) {
    const contact = contactById.get(ask.contact_id);
    const role = roleById.get(ask.application_id);
    if (contact && role) rows.push({ ask, contact, role, lastSent: lastSentByAsk.get(ask.id) ?? null });
  }
  const linked = new Set(rows.map((r) => r.contact.id));
  const due = dueToday(rows.map((r) => r.ask), now, timeZone);

  return {
    rows,
    unlinkedContacts: (contacts.data ?? []).filter((c) => !linked.has(c.id)),
    roles: [...roleOptions].sort((a, b) => ROLE_ORDER[a.status] - ROLE_ORDER[b.status]),
    funnel: funnel(rows.map((r) => r.ask)),
    dueAskIds: due.map((d) => d.id),
    overdueAskIds: due.filter((d) => d.overdue).map((d) => d.id),
    timeZone,
    aiDrafts,
    resumes: (resumes.data ?? []).map((r) => ({
      ...r,
      fullName: nameByResume.get(r.id) ?? null,
      school: resumeSchool({ sections: sections.data.filter((s) => s.resume_id === r.id), entries: education.data }),
    })),
  };
}
