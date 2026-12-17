"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import { ActionMenu } from "./ActionMenu";
import { useEditor } from "./useEditorController";
import { useEntrySelection } from "./EntrySelection";
import { SortableChip, SortableItem } from "./dnd/SortableItem";
import { SortableList } from "./dnd/SortableList";
import { BulletList } from "./BulletList";
import { EducationExtraLines } from "./EducationExtras";
import { isProjectSection } from "./PrintDocument";
import { DatePicker } from "@/components/ui/date-picker";
import { Tooltip } from "@/components/ui/tooltip";
import { formatDateRange, formatMonth } from "@/lib/resume/dates";
import type { ResumeEntry, ResumeSection, EducationData, SkillsData } from "@/lib/resume/types";

const inputStyle: React.CSSProperties = {
  border: "none",
  outline: "none",
  background: "transparent",
  fontFamily: "inherit",
  fontSize: "inherit",
};

export function EntryCard({
  entry,
  section,
}: {
  entry: ResumeEntry;
  section: ResumeSection;
}) {
  const { style, updateEntry } = useEditor();
  const { selectedEntryId, selectEntry } = useEntrySelection();
  const selected = selectedEntryId === entry.id;
  const select = () => selectEntry(entry.id);

  return (
    <SortableItem id={entry.id} handleLabel="Reorder entry">
      {/* Click and key-up rather than focus: selecting can reopen the right
          panel, and that reflow must not land between mouse-down and click. */}
      <div
        data-entry-id={entry.id}
        data-selected={selected || undefined}
        onClickCapture={select}
        onKeyUpCapture={select}
        className={`group/entry relative rounded-sm ${selected ? "outline outline-1 outline-offset-2 outline-primary/50 print:outline-0" : ""}`}
      >
        {section.layout_kind === "entry" && <EntryLayout entry={entry} onUpdate={(p) => updateEntry(entry.id, p)} dateFormat={style.date_format} projectHeading={isProjectSection(section.title) && !entry.location} />}
        {section.layout_kind === "education" && <EducationLayout entry={entry} onUpdate={(p) => updateEntry(entry.id, p)} dateFormat={style.date_format} />}
        {section.layout_kind === "skills" && <SkillsLayout entry={entry} onUpdate={(p) => updateEntry(entry.id, p)} />}

        {(section.layout_kind === "entry" || section.layout_kind === "education") && (
          <BulletList
            entryId={entry.id}
            hasSourceBlock={entry.source_block_id !== null}
            addLabel={section.layout_kind === "education" ? "Add bullet (e.g. GPA, honors, relevant coursework)" : undefined}
          />
        )}
      </div>
    </SortableItem>
  );
}

type UpdateFn = (patch: Partial<Pick<ResumeEntry, "title" | "subtitle" | "organization" | "location" | "start_date" | "end_date" | "education_data" | "skills_data">>) => void;

function DateRangeEditor({ entry, onUpdate, dateFormat, italic }: { entry: ResumeEntry; onUpdate: UpdateFn; dateFormat: import("@/lib/resume/types").StyleSettings["date_format"]; italic?: boolean }) {
  const preview = formatDateRange(entry.start_date, entry.end_date, dateFormat);
  const entryLabel = entry.title || entry.organization || "Untitled entry";
  return (
    <span className="inline-flex items-center gap-1 whitespace-nowrap text-right" style={italic ? { fontStyle: "italic" } : undefined}>
      <DatePicker
        aria-label={`${entryLabel} start month`}
        value={entry.start_date}
        displayValue={formatMonth(entry.start_date, dateFormat)}
        placeholder="Start"
        onChange={(value) => onUpdate({ start_date: value || null })}
        className="max-w-none text-xs print:hidden"
        inline
      />
      {entry.start_date && <span className="print:hidden">–</span>}
      {entry.start_date && (
      <DatePicker
        aria-label={`${entryLabel} end month (blank for Present)`}
        value={entry.end_date}
        displayValue={entry.end_date ? formatMonth(entry.end_date, dateFormat) : entry.start_date ? "Present" : ""}
        placeholder="End"
        onChange={(value) => onUpdate({ end_date: value || null })}
        className="max-w-none text-xs print:hidden"
        inline
      />
      )}
      <span className="hidden print:inline">{preview}</span>
    </span>
  );
}

function EntryLayout({ entry, onUpdate, dateFormat, projectHeading }: { entry: ResumeEntry; onUpdate: UpdateFn; dateFormat: import("@/lib/resume/types").StyleSettings["date_format"]; projectHeading: boolean }) {
  if (projectHeading) {
    return (
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <span style={{ display: "flex", flex: 1, minWidth: 0, alignItems: "baseline", gap: 6 }}>
          <input value={entry.title ?? ""} onChange={(e) => onUpdate({ title: e.target.value })} placeholder="Project name" aria-label="Entry title" style={{ ...inputStyle, fontWeight: 700, width: `${Math.max(12, (entry.title ?? "").length + 1)}ch` }} />
          <span aria-hidden="true">|</span>
          <input value={entry.organization ?? ""} onChange={(e) => onUpdate({ organization: e.target.value })} placeholder="Tech stack" aria-label="Organization" style={{ ...inputStyle, fontStyle: "italic", flex: 1, minWidth: 0 }} />
        </span>
        <DateRangeEditor entry={entry} onUpdate={onUpdate} dateFormat={dateFormat} />
      </div>
    );
  }
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <input value={entry.title ?? ""} onChange={(e) => onUpdate({ title: e.target.value })} placeholder="Title / Role" aria-label="Entry title" style={{ ...inputStyle, fontWeight: 700, flex: 1, minWidth: 0 }} />
        <DateRangeEditor entry={entry} onUpdate={onUpdate} dateFormat={dateFormat} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <input value={entry.organization ?? ""} onChange={(e) => onUpdate({ organization: e.target.value })} placeholder="Organization" aria-label="Organization" style={{ ...inputStyle, fontStyle: "italic", flex: 1, minWidth: 0 }} />
        <input value={entry.location ?? ""} onChange={(e) => onUpdate({ location: e.target.value })} placeholder="Location" aria-label="Location" style={{ ...inputStyle, fontStyle: "italic", textAlign: "right", width: "20ch" }} />
      </div>
    </div>
  );
}

function EducationLayout({ entry, onUpdate, dateFormat }: { entry: ResumeEntry; onUpdate: UpdateFn; dateFormat: import("@/lib/resume/types").StyleSettings["date_format"] }) {
  const edu = (entry.education_data ?? {}) as EducationData;
  const setEdu = (patch: Partial<EducationData>) => onUpdate({ education_data: { ...edu, ...patch } });
  return (
    <div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <input value={entry.title ?? ""} onChange={(e) => onUpdate({ title: e.target.value })} placeholder="School / University" aria-label="School" style={{ ...inputStyle, fontWeight: 700, flex: 1, minWidth: 0 }} />
        <input value={entry.location ?? ""} onChange={(e) => onUpdate({ location: e.target.value })} placeholder="Location" aria-label="Location" style={{ ...inputStyle, textAlign: "right", width: "18ch" }} />
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
        <span style={{ display: "flex", flex: 1, alignItems: "baseline", fontStyle: "italic" }}>
          <input
            value={edu.degree ?? ""}
            onChange={(e) => setEdu({ degree: e.target.value })}
            placeholder="Degree (e.g. B.S. in Computer Science)"
            aria-label="Degree"
            style={{ ...inputStyle, flex: edu.field_of_study ? "0 0 auto" : 1, minWidth: "12ch" }}
          />
          {/* field_of_study has no editor input any more (see EducationData
              comment below) — shown read-only so the on-screen entry matches
              what PrintDocument actually renders, instead of silently hiding it. */}
          {edu.field_of_study && <span>{edu.degree ? ", " : ""}{edu.field_of_study}</span>}
        </span>
        <DateRangeEditor entry={entry} onUpdate={onUpdate} dateFormat={dateFormat} italic />
      </div>

      <EducationExtraLines edu={edu} onChange={setEdu} />
    </div>
  );
}

/**
 * Structured skills editing. Categories and the items inside them are both
 * ordered lists, and order is what the printed resume shows, so both levels
 * get explicit move up/down controls rather than relying on drag alone.
 *
 * Items are edited individually rather than as one comma-joined string: a
 * single field cannot express "move this one skill left" and would silently
 * mangle any skill containing a comma.
 */
function SkillsLayout({ entry, onUpdate }: { entry: ResumeEntry; onUpdate: UpdateFn }) {
  const skills = (entry.skills_data ?? { categories: [] }) as SkillsData;
  const categories = skills.categories ?? [];
  const labelWidth = Math.min(
    26,
    Math.max(10, ...categories.map((category) => category.label.length + 1)),
  );
  const [menuCat, setMenuCat] = useState<number | null>(null);
  const setCategories = (next: SkillsData["categories"]) => onUpdate({ skills_data: { categories: next } });

  const patchCategory = (i: number, patch: Partial<SkillsData["categories"][number]>) =>
    setCategories(categories.map((c, j) => (j === i ? { ...c, ...patch } : c)));

  // Categories and skills have no database ids, so drag ids are positional
  // ("cat:2", "item:2:5") and mapped straight back to indices on drop.
  const categoryIds = categories.map((_, i) => `cat:${i}`);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <SortableList
        id={`skill-categories:${entry.id}`}
        ids={categoryIds}
        onReorder={(next) => setCategories(next.map((id) => categories[Number(id.slice(4))]))}
      >
        {categories.map((cat, i) => (
          <SortableItem key={i} id={`cat:${i}`} handleLabel={`Reorder category ${cat.label || i + 1}`}>
            <div
              className={`group/cat relative grid items-start gap-x-1.5 rounded-sm ${menuCat === i ? "outline outline-2 outline-offset-2 outline-primary" : ""}`}
              style={{ gridTemplateColumns: `${labelWidth}ch auto minmax(0, 1fr)` }}
            >
              <input
                value={cat.label}
                onChange={(e) => patchCategory(i, { label: e.target.value })}
                placeholder="Category"
                aria-label={`Skill category ${i + 1} name`}
                style={{ ...inputStyle, fontWeight: 700, width: "100%" }}
              />
              <span style={{ fontWeight: 700 }}>:</span>
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                <SortableList
                  id={`skills:${entry.id}:${i}`}
                  layout="wrap"
                  ids={cat.items.map((_, k) => `item:${i}:${k}`)}
                  onReorder={(next) =>
                    patchCategory(i, { items: next.map((id) => cat.items[Number(id.split(":")[2])]) })
                  }
                >
                  {cat.items.map((item, k) => (
                    <SortableChip
                      key={k}
                      id={`item:${i}:${k}`}
                      handleLabel={`Reorder ${item || "skill"}`}
                      className="group/item relative inline-flex shrink-0 items-center"
                    >
                      {(handle) => (
                        <>
                          <input
                            value={item}
                            size={Math.max(3, item.length)}
                            onChange={(e) =>
                              patchCategory(i, { items: cat.items.map((s, m) => (m === k ? e.target.value : s)) })
                            }
                            aria-label={`${cat.label || `Category ${i + 1}`} skill ${k + 1}`}
                            className="min-w-[3ch] max-w-full [field-sizing:content]"
                            style={inputStyle}
                          />
                          {k < cat.items.length - 1 && <span aria-hidden="true">,</span>}
                          <span className="absolute left-0 top-full z-20 hidden items-center rounded bg-card p-0.5 shadow-sm ring-1 ring-border group-hover/item:inline-flex group-focus-within/item:inline-flex print:hidden">
                            {handle}
                            <MicroBtn
                              label={`Delete skill ${k + 1}`}
                              onClick={() => patchCategory(i, { items: cat.items.filter((_, m) => m !== k) })}
                            >
                              <Trash2 className="h-2.5 w-2.5" />
                            </MicroBtn>
                          </span>
                        </>
                      )}
                    </SortableChip>
                  ))}
                </SortableList>
                <button
                  type="button"
                  onClick={() => patchCategory(i, { items: [...cat.items, "New skill"] })}
                  className="rounded text-xs text-muted-foreground opacity-60 transition-opacity hover:opacity-100 focus:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 group-hover/cat:opacity-100 group-focus-within/cat:opacity-100 print:hidden"
                >
                  + skill
                </button>
              </div>
              <ActionMenu
                label="Category actions"
                onOpenChange={(open) => setMenuCat((cur) => (open ? i : cur === i ? null : cur))}
                className="absolute -right-6 top-0 opacity-0 transition-opacity group-hover/cat:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
                items={[
                  {
                    label: "Delete category",
                    icon: <Trash2 className="h-3.5 w-3.5" />,
                    danger: true,
                    onSelect: () => setCategories(categories.filter((_, j) => j !== i)),
                  },
                ]}
              />
            </div>
          </SortableItem>
        ))}
      </SortableList>
      <button
        type="button"
        onClick={() => setCategories([...categories, { label: "New category", items: ["New skill"] }])}
        className="self-start rounded text-xs text-muted-foreground hover:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-1 print:hidden"
      >
        + Add category
      </button>
    </div>
  );
}

function MicroBtn({
  label,
  onClick,
  disabled,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const button = (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-30 focus-visible:outline-2 focus-visible:outline-offset-1 "
    >
      {children}
    </button>
  );

  return (
    <Tooltip label={label}>
      {disabled ? <span className="inline-flex">{button}</span> : button}
    </Tooltip>
  );
}
