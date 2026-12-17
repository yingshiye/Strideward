"use client";

import { useState } from "react";
import { Plus, Sparkles, UserPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { normalizeLinkedInUrl } from "@/lib/referrals/linkedin";
import { MAX_PROFILE_CHARS, type ProfileResult } from "@/lib/referrals/profile";
import { createReferralContact } from "@/lib/referrals/server/actions";
import type { ReferralRoleOption } from "@/lib/referrals/server/queries";
import { RELATIONSHIP_LABEL, RELATIONSHIPS, type Relationship } from "@/lib/referrals/types";
import { emptyRoleChoice, NEW_ROLE, RolePicker, roleInput, type RoleChoice } from "./RolePicker";
import { errorText } from "./messages";

const EMPTY = { fullName: "", company: "", title: "", linkedinUrl: "", relationship: "alumni" as Relationship, hook: "" };

type Field = keyof typeof EMPTY;
/** Marks a value the AI filled in, until you edit it. */
const FILLED = "border-info bg-info-bg dark:bg-info-bg";

export function AddPersonDialog({
  roles,
  triggerLabel = "Add person",
  initialRoleId = null,
}: {
  roles: ReferralRoleOption[];
  triggerLabel?: string;
  /** Open on load with this role picked (a link from the Applications page). */
  initialRoleId?: string | null;
}) {
  const linkedRole = initialRoleId ? roles.find((r) => r.id === initialRoleId) : undefined;
  const startRole = (): RoleChoice => (linkedRole ? { ...emptyRoleChoice(roles), value: linkedRole.id } : emptyRoleChoice(roles));
  const [open, setOpen] = useState(!!linkedRole);
  const [form, setForm] = useState(EMPTY);
  const [role, setRole] = useState<RoleChoice>(startRole);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [pasted, setPasted] = useState("");
  const [filling, setFilling] = useState(false);
  const [fillError, setFillError] = useState<string | null>(null);
  const [filled, setFilled] = useState<ReadonlySet<Field>>(new Set());
  const [suggestion, setSuggestion] = useState<string | null>(null);

  const [roleTouched, setRoleTouched] = useState(false);

  const set = <K extends Field>(k: K, v: (typeof form)[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setFilled((prev) => (prev.has(k) ? new Set([...prev].filter((x) => x !== k)) : prev));
  };

  async function fillIn() {
    setFillError(null);
    setFilling(true);
    try {
      const res = await fetch("/api/referrals/profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: pasted }),
      });
      const body = (await res.json().catch(() => null)) as (ProfileResult & { message?: string }) | null;
      if (!res.ok || !body) {
        setFillError(body?.message ?? "Couldn't fill in. Try again, or type the details.");
        return;
      }
      apply(body);
    } catch {
      setFillError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setFilling(false);
    }
  }

  /** Only what was found replaces what's in the form. */
  function apply(found: ProfileResult) {
    const next: Partial<typeof EMPTY> = {};
    if (found.fullName) next.fullName = found.fullName;
    if (found.title) next.title = found.title;
    if (found.company) next.company = found.company;
    if (found.relationship) next.relationship = found.relationship;
    setForm((f) => ({ ...f, ...next }));
    setFilled(new Set(Object.keys(next) as Field[]));
    setSuggestion(found.hook);
    // A role you picked yourself, or arrived with, stays.
    if (!found.company || roleTouched || linkedRole) return;
    // Pick your saved role at their company; otherwise start a new role there.
    const match = roles.find((r) => r.status === "wishlist" && r.company.toLowerCase() === found.company.toLowerCase());
    setRole((current) => (match ? { ...current, value: match.id } : { ...current, value: NEW_ROLE, company: found.company }));
  }

  function reset(next: boolean) {
    setOpen(next);
    if (next) {
      setForm(EMPTY);
      setRole(startRole());
      setError(null);
      setPasted("");
      setFillError(null);
      setFilled(new Set());
      setSuggestion(null);
      setRoleTouched(false);
    }
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (form.linkedinUrl.trim() && !normalizeLinkedInUrl(form.linkedinUrl)) {
      setError("Use a LinkedIn profile link, like linkedin.com/in/name");
      return;
    }
    setSaving(true);
    const res = await createReferralContact({
      fullName: form.fullName,
      company: form.company,
      title: form.title,
      linkedinUrl: form.linkedinUrl,
      relationship: form.relationship,
      hook: form.hook,
      ...roleInput(role),
    });
    setSaving(false);
    if (!res.ok) {
      setError(errorText(res, "Couldn't save. Try again."));
      return;
    }
    setOpen(false);
  }

  return (
    <Dialog open={open} onOpenChange={reset}>
      <DialogTrigger asChild>
        <Button size="sm" className="gap-1.5">
          <UserPlus className="size-4" aria-hidden="true" />
          {triggerLabel}
        </Button>
      </DialogTrigger>
      <DialogContent className="grid-cols-[minmax(0,1fr)] max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="text-base font-medium">Add person</DialogTitle>
          <DialogDescription className="text-xs">
            Someone you&apos;ll ask for a referral. You send messages yourself on LinkedIn.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-4 pt-1">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ref-url">LinkedIn profile link</Label>
            <Input
              id="ref-url"
              value={form.linkedinUrl}
              onChange={(e) => {
                set("linkedinUrl", e.target.value);
                setError(null);
              }}
              placeholder="linkedin.com/in/maya-chen"
              maxLength={300}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ref-profile">Paste the top of their profile (optional)</Label>
            <Textarea
              id="ref-profile"
              value={pasted}
              onChange={(e) => {
                setPasted(e.target.value);
                setFillError(null);
              }}
              rows={3}
              maxLength={MAX_PROFILE_CHARS}
              placeholder="Name, headline, experience and education"
              className="max-h-32 overflow-y-auto text-sm"
            />
            <div className="flex items-start justify-between gap-3">
              <p className={`text-xs ${fillError ? "text-danger-text" : "text-muted-foreground"}`} aria-live="polite">
                {fillError ?? "The pasted text is sent to Google's Gemini."}
              </p>
              <Button type="button" variant="outline" size="sm" className="shrink-0 gap-1.5" disabled={!pasted.trim() || filling} onClick={fillIn}>
                <Sparkles className="size-3.5" aria-hidden="true" />
                {filling ? "Filling in…" : "Fill in"}
              </Button>
            </div>
          </div>

          <div className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ref-name">Name</Label>
              <Input id="ref-name" className={filled.has("fullName") ? FILLED : undefined} value={form.fullName} onChange={(e) => set("fullName", e.target.value)} placeholder="Maya Chen" required maxLength={120} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ref-relationship">How you know them</Label>
              <Select value={form.relationship} onValueChange={(v) => set("relationship", v as Relationship)}>
                <SelectTrigger id="ref-relationship" className={`w-full ${filled.has("relationship") ? FILLED : ""}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {RELATIONSHIPS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {RELATIONSHIP_LABEL[r]}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ref-company">Company</Label>
              <Input
                id="ref-company"
                className={filled.has("company") ? FILLED : undefined}
                value={form.company}
                onChange={(e) => {
                  set("company", e.target.value);
                  if (role.value === NEW_ROLE && (!role.company || role.company === form.company)) setRole({ ...role, company: e.target.value });
                }}
                placeholder="Lumen Labs"
                maxLength={120}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="ref-title">Their title</Label>
              <Input id="ref-title" className={filled.has("title") ? FILLED : undefined} value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="Senior Software Engineer" maxLength={120} />
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="ref-hook">What you have in common (optional)</Label>
            <Input id="ref-hook" value={form.hook} onChange={(e) => set("hook", e.target.value)} placeholder="We both went to State U" maxLength={300} />
            <p className="text-xs text-muted-foreground">Goes into your message. Only write what&apos;s true.</p>
            {suggestion && suggestion !== form.hook && (
              <Button type="button" variant="outline" size="sm" className="h-auto max-w-full gap-1.5 self-start whitespace-normal py-1 text-left text-xs" onClick={() => set("hook", suggestion)}>
                <Plus className="size-3.5 shrink-0" aria-hidden="true" />
                Use suggestion: {suggestion}
              </Button>
            )}
            {filled.size > 0 && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className={`size-2.5 shrink-0 rounded-[2px] border ${FILLED}`} aria-hidden="true" />
                Filled by AI. Check before saving.
              </p>
            )}
          </div>

          <RolePicker
            roles={roles}
            value={role}
            onChange={(next) => {
              setRoleTouched(true);
              // A new role is usually at the person's company; start from it.
              setRole(next.value === NEW_ROLE && role.value !== NEW_ROLE && !next.company ? { ...next, company: form.company } : next);
            }}
            idPrefix="ref-new"
          />

          {error && <p className="text-sm text-danger-text">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? "Adding…" : "Add person"}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
