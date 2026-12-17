import test from "node:test";
import assert from "node:assert/strict";
import { resumeFacts, resumeSchool } from "./facts";
import type { ResumeDraft } from "../resume/draft";

type D = Pick<ResumeDraft, "header" | "sections" | "entries" | "bullets">;
const base = { user_id: "u", resume_id: "r", created_at: "", updated_at: "" };
const section = (id: string, layout_kind: "entry" | "education" | "skills", sort_order: number) =>
  ({ ...base, id, title: id, layout_kind, sort_order }) as D["sections"][number];
const entry = (id: string, section_id: string, sort_order: number, over: Partial<D["entries"][number]> = {}) =>
  ({
    ...base,
    id,
    section_id,
    sort_order,
    source_block_id: null,
    source_block_updated_at: null,
    title: null,
    subtitle: null,
    organization: null,
    location: null,
    start_date: null,
    end_date: null,
    education_data: null,
    skills_data: null,
    ...over,
  }) as D["entries"][number];
const bullet = (id: string, entry_id: string, sort_order: number, content: string) =>
  ({ ...base, id, entry_id, sort_order, content, source_bullet_id: null }) as D["bullets"][number];

const draft: D = {
  header: { full_name: "  Alex   Rivera " } as D["header"],
  // Section order is skills (0) → experience (1) → education (2); entries follow it.
  sections: [section("edu", "education", 2), section("exp", "entry", 1), section("sk", "skills", 0)],
  entries: [
    entry("e-edu", "edu", 0, { organization: "State U", end_date: "2027-05-01", education_data: { degree: "BS", field_of_study: "Computer Science", coursework: ["Databases", " Algorithms "] } }),
    entry("e2", "exp", 1, { title: "TA", organization: "State U" }),
    entry("e1", "exp", 0, { title: "Data Intern", organization: "Northwind", subtitle: "Summer 2026" }),
    entry("e-sk", "sk", 0, { skills_data: { categories: [{ label: "Languages", items: ["Python", "SQL"] }, { label: "Empty", items: [" "] }] } }),
  ],
  bullets: [bullet("b2", "e1", 1, "Second"), bullet("b1", "e1", 0, "Built a pipeline"), bullet("b3", "e1", 2, "   ")],
};

test("facts follow section and entry order, with numbered ids", () => {
  const r = resumeFacts(draft);
  assert.equal(r.name, "Alex Rivera");
  assert.equal(r.school, "State U");
  assert.deepEqual(
    r.facts.map((f) => `${f.id} ${f.text}`),
    [
      "f1 Languages: Python, SQL",
      "f2 Data Intern at Northwind, Summer 2026",
      "f3 Data Intern at Northwind: Built a pipeline",
      "f4 Data Intern at Northwind: Second",
      "f5 TA at State U",
      "f6 Education: BS in Computer Science, State U, ending 2027-05",
      "f7 Coursework: Databases, Algorithms",
    ],
  );
});

test("an empty resume gives no facts and no name", () => {
  assert.deepEqual(resumeFacts({ header: null, sections: [], entries: [], bullets: [] }), { name: null, school: null, facts: [] });
});

test("facts are capped to the prompt budget", () => {
  const many: D = {
    header: null,
    sections: [section("exp", "entry", 0)],
    entries: [entry("e", "exp", 0, { title: "Role" })],
    bullets: Array.from({ length: 200 }, (_, i) => bullet(`b${i}`, "e", i, "y".repeat(100))),
  };
  const total = resumeFacts(many).facts.reduce((n, f) => n + f.text.length, 0);
  assert.ok(total <= 6000);
});

test("the school is the first education organization, or nothing", () => {
  assert.equal(resumeSchool(draft), "State U");
  assert.equal(resumeSchool({ sections: draft.sections, entries: [] }), null);
});
