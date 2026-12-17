// Turn a resume draft into short numbered facts for the AI prompt. Pure.
// Ids are positional ("f1", "f2", …) so the model can cite them and the composer can show "Based on: …".
import type { ResumeDraft } from "../resume/draft";
import { capFacts, type ResumeFact } from "./ai";

export type ResumeFacts = { name: string | null; school: string | null; facts: ResumeFact[] };

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const join = (parts: (string | null | undefined)[], sep: string) => parts.map(clean).filter(Boolean).join(sep);

/** The organization of the first education entry, in resume order: the {{school}} templates use. */
export function resumeSchool(draft: Pick<ResumeDraft, "sections" | "entries">): string | null {
  const education = draft.sections.filter((s) => s.layout_kind === "education").sort((a, b) => a.sort_order - b.sort_order);
  for (const s of education) {
    const entries = draft.entries.filter((e) => e.section_id === s.id).sort((a, b) => a.sort_order - b.sort_order);
    const school = entries.map((e) => clean(e.organization)).find(Boolean);
    if (school) return school;
  }
  return null;
}

export function resumeFacts(draft: Pick<ResumeDraft, "header" | "sections" | "entries" | "bullets">): ResumeFacts {
  const sectionById = new Map(draft.sections.map((s) => [s.id, s]));
  const sectionOrder = new Map(draft.sections.map((s) => [s.id, s.sort_order]));
  const entries = [...draft.entries].sort(
    (a, b) => (sectionOrder.get(a.section_id) ?? 0) - (sectionOrder.get(b.section_id) ?? 0) || a.sort_order - b.sort_order,
  );
  const bulletsByEntry = new Map<string, string[]>();
  for (const b of [...draft.bullets].sort((x, y) => x.sort_order - y.sort_order)) {
    const text = clean(b.content);
    if (!text) continue;
    bulletsByEntry.set(b.entry_id, [...(bulletsByEntry.get(b.entry_id) ?? []), text]);
  }

  const texts: string[] = [];
  for (const e of entries) {
    const kind = sectionById.get(e.section_id)?.layout_kind;
    if (kind === "education") {
      const ed = e.education_data;
      const line = join([join([ed?.degree, ed?.field_of_study], " in "), e.organization, e.end_date ? `ending ${e.end_date.slice(0, 7)}` : null], ", ");
      if (line) texts.push(`Education: ${line}`);
      if (ed?.coursework?.length) texts.push(`Coursework: ${ed.coursework.map(clean).filter(Boolean).join(", ")}`);
    } else if (kind === "skills") {
      for (const c of e.skills_data?.categories ?? []) {
        const items = c.items.map(clean).filter(Boolean);
        if (items.length) texts.push(`${clean(c.label) || "Skills"}: ${items.join(", ")}`);
      }
    } else {
      const head = join([e.title, e.organization], " at ");
      if (head) texts.push(join([head, e.subtitle], ", "));
      for (const b of bulletsByEntry.get(e.id) ?? []) texts.push(head ? `${head}: ${b}` : b);
    }
  }

  return {
    name: clean(draft.header?.full_name) || null,
    school: resumeSchool(draft),
    facts: capFacts(texts.map((text, i) => ({ id: `f${i + 1}`, text }))),
  };
}
