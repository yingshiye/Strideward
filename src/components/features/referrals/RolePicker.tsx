"use client";

import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Popover } from "radix-ui";
import { CheckIcon, ChevronDownIcon, PlusIcon, SearchIcon } from "lucide-react";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PIPELINE_STAGES, SIDE_STAGES, statusLabel, type ApplicationStatus } from "@/lib/applications/stages";
import { cn } from "@/lib/utils";
import type { ReferralRoleOption } from "@/lib/referrals/server/queries";

export const NEW_ROLE = "__new__";

export type RoleChoice = {
  /** An application id, or NEW_ROLE. */
  value: string;
  company: string;
  role: string;
  jobRef: string;
  jobUrl: string;
};

export const emptyRoleChoice = (roles: ReferralRoleOption[], company = ""): RoleChoice => ({
  value: roles.find((r) => r.status === "wishlist")?.id ?? NEW_ROLE,
  company,
  role: "",
  jobRef: "",
  jobUrl: "",
});

/** Server input for the chosen role: an existing application, or a new Wishlist one. */
export function roleInput(c: RoleChoice) {
  return c.value === NEW_ROLE
    ? { newRole: { company: c.company, role: c.role, jobRef: c.jobRef || undefined, jobUrl: c.jobUrl || undefined } }
    : { applicationId: c.value };
}

const GROUP_ORDER: ApplicationStatus[] = ["wishlist", "applied", "oa", "interview", "offer", "rejected"];
const DOT = Object.fromEntries([...PIPELINE_STAGES, ...SIDE_STAGES].map((s) => [s.status, s.fill])) as Record<ApplicationStatus, string>;

const roleText = (r: ReferralRoleOption) => `${r.company} · ${r.role}${r.job_ref ? ` (${r.job_ref})` : ""}`;

/** A searchable, status-grouped list of applications (plus "New role"). Typing filters by company, role or job id. */
function RoleCombobox({
  id,
  roles,
  value,
  onChange,
}: {
  id: string;
  roles: ReferralRoleOption[];
  value: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [container, setContainer] = useState<HTMLElement>();
  const listId = useId();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = roles.find((r) => r.id === value);
  const q = query.trim().toLowerCase();

  // One flat, ordered list drives both rendering and keyboard movement.
  const items = useMemo(() => {
    // Every word typed must appear somewhere in company, role or job id.
    const words = q.split(/\s+/).filter(Boolean);
    const matches = words.length
      ? roles.filter((r) => {
          const hay = `${r.company} ${r.role} ${r.job_ref ?? ""}`.toLowerCase();
          return words.every((w) => hay.includes(w));
        })
      : roles;
    const ordered = GROUP_ORDER.flatMap((status) => matches.filter((r) => r.status === status));
    const rows = ordered.map((r) => ({ key: r.id, role: r }));
    const add = { key: NEW_ROLE, role: null };
    // With a search, "New role" is the fallback at the end; otherwise it leads.
    return q ? [...rows, add] : [add, ...rows];
  }, [roles, q]);

  useEffect(() => {
    if (open) listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active, open]);

  function openPicker() {
    setContainer(triggerRef.current?.closest<HTMLElement>("[data-slot='dialog-content']") ?? undefined);
    setQuery("");
    setActive(Math.max(0, items.findIndex((i) => i.key === value)));
    setOpen(true);
  }

  function choose(key: string) {
    onChange(key);
    setOpen(false);
    triggerRef.current?.focus();
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, items.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Home") {
      e.preventDefault();
      setActive(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setActive(items.length - 1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (items[active]) choose(items[active].key);
    }
  }

  const label = value === NEW_ROLE ? "New role (saved to Wishlist)" : selected ? `${roleText(selected)} — ${statusLabel(selected.status)}` : "Choose a role";

  return (
    <Popover.Root open={open} onOpenChange={(next) => (next ? openPicker() : setOpen(false))}>
      <Popover.Trigger asChild>
        <button
          ref={triggerRef}
          id={id}
          type="button"
          role="combobox"
          aria-expanded={open}
          aria-haspopup="listbox"
          aria-controls={open ? listId : undefined}
          title={label}
          className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-md border border-input bg-transparent px-3 text-left text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30"
        >
          <span className="min-w-0 flex-1 truncate">{label}</span>
          <ChevronDownIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Portal container={container}>
        <Popover.Content
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            inputRef.current?.focus();
          }}
          className="z-[100] w-(--radix-popover-trigger-width) rounded-lg border border-border bg-popover text-popover-foreground shadow-lg outline-none"
        >
          <div className="flex items-center gap-2 border-b border-border px-3">
            <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={inputRef}
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActive(0);
              }}
              onKeyDown={onKeyDown}
              role="searchbox"
              aria-label="Search roles by company or title"
              aria-controls={listId}
              aria-activedescendant={items[active] ? `${listId}-${active}` : undefined}
              placeholder="Search company or role"
              autoComplete="off"
              className="h-9 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div ref={listRef} id={listId} role="listbox" aria-label="Roles" className="max-h-64 overflow-y-auto overscroll-contain p-1">
            {q && items.length === 1 && <p className="px-2 py-2 text-xs text-muted-foreground">No role matches &ldquo;{query.trim()}&rdquo;.</p>}
            {items.map((item, index) => {
              const r = item.role;
              const prev = items[index - 1]?.role;
              const header = r && r.status !== prev?.status ? r.status : null;
              return (
                <div key={item.key}>
                  {header && (
                    <div role="presentation" className="flex items-center gap-1.5 px-2 pb-1 pt-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                      <span className={cn("size-2 rounded-full", DOT[header])} aria-hidden="true" />
                      {statusLabel(header)}
                      <span className="tabular-nums">{items.filter((x) => x.role?.status === header).length}</span>
                    </div>
                  )}
                  <div
                    id={`${listId}-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={item.key === value}
                    onMouseMove={() => setActive(index)}
                    onClick={() => choose(item.key)}
                    className={cn("flex cursor-default items-center gap-2 rounded-md px-2 py-1.5 text-sm", active === index && "bg-accent text-accent-foreground")}
                  >
                    {r ? (
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium">{r.company}</span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {r.role}
                          {r.job_ref ? ` (${r.job_ref})` : ""}
                        </span>
                      </span>
                    ) : (
                      <span className="flex min-w-0 flex-1 items-center gap-2">
                        <PlusIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <span className="truncate">New role (saved to Wishlist)</span>
                      </span>
                    )}
                    {item.key === value && <CheckIcon className="size-4 shrink-0" aria-hidden="true" />}
                  </div>
                </div>
              );
            })}
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function RolePicker({
  roles,
  value,
  onChange,
  idPrefix,
}: {
  roles: ReferralRoleOption[];
  value: RoleChoice;
  onChange: (next: RoleChoice) => void;
  idPrefix: string;
}) {
  const set = (patch: Partial<RoleChoice>) => onChange({ ...value, ...patch });
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex min-w-0 flex-col gap-1.5">
        <Label htmlFor={`${idPrefix}-role`}>Role you want a referral for</Label>
        <RoleCombobox id={`${idPrefix}-role`} roles={roles} value={value.value} onChange={(v) => set({ value: v })} />
        {value.value !== NEW_ROLE && roles.find((r) => r.id === value.value)?.status !== "wishlist" && (
          <p className="text-xs text-warning-text">
            You&apos;ve already moved this role past Wishlist. Some referral portals only count a referral made before you apply.
          </p>
        )}
      </div>

      {value.value === NEW_ROLE && (
        <div className="grid gap-3 rounded-md border border-border p-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-company`}>Company</Label>
            <Input id={`${idPrefix}-company`} value={value.company} onChange={(e) => set({ company: e.target.value })} placeholder="Lumen Labs" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-title`}>Role</Label>
            <Input id={`${idPrefix}-title`} value={value.role} onChange={(e) => set({ role: e.target.value })} placeholder="Software Engineer Intern" required />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-jobref`}>Job ID (optional)</Label>
            <Input id={`${idPrefix}-jobref`} value={value.jobRef} onChange={(e) => set({ jobRef: e.target.value })} placeholder="R-24817" />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${idPrefix}-joburl`}>Job link (optional)</Label>
            <Input id={`${idPrefix}-joburl`} type="url" value={value.jobUrl} onChange={(e) => set({ jobUrl: e.target.value })} placeholder="https://lumenlabs.example/jobs/24817" />
          </div>
        </div>
      )}
    </div>
  );
}
