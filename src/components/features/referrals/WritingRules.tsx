"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronDown, Pencil, Plus, Sparkles, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip } from "@/components/ui/tooltip";
import { addStyleRule, deleteStyleRule, setStyleRuleStatus, updateStyleRule } from "@/lib/referrals/server/rules-actions";
import type { StyleRuleRow } from "@/lib/referrals/server/rules-queries";
import { MAX_RULE_CHARS, kindLabel } from "@/lib/referrals/style-rules";
import type { MessageKind } from "@/lib/referrals/types";
import { cn } from "@/lib/utils";
import { errorText } from "./messages";

const KINDS: { value: MessageKind | "any"; label: string }[] = [
  { value: "any", label: "Any message" },
  { value: "connection_note", label: "Connection note" },
  { value: "ask", label: "Ask" },
  { value: "follow_up", label: "Follow-up" },
  { value: "thank_you", label: "Thank-you" },
];
const toKind = (v: string): MessageKind | null => (v === "any" ? null : (v as MessageKind));

/**
 * Your writing rules: habits found in how you edit AI drafts, or written by you. A suggested rule does nothing until
 * you turn it on; "Use my writing rules" in the draft panel then applies the ones that are on.
 */
export function WritingRules({ rules }: { rules: StyleRuleRow[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const onCount = rules.filter((r) => r.status === "on").length;
  const suggestedCount = rules.filter((r) => r.status === "suggested").length;

  async function run(action: () => Promise<{ ok: boolean } & Record<string, unknown>>) {
    setMessage(null);
    const res = (await action()) as Awaited<ReturnType<typeof setStyleRuleStatus>>;
    if (!res.ok) {
      setMessage({ tone: "error", text: errorText(res, "Couldn't save. Try again.") });
      return false;
    }
    startTransition(() => router.refresh());
    return true;
  }

  async function suggest() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch("/api/referrals/rules/suggest", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
      const body = (await res.json().catch(() => null)) as { added?: number; message?: string } | null;
      if (!res.ok) {
        setMessage({ tone: "error", text: body?.message ?? "Couldn't update. Try again." });
        return;
      }
      setMessage({ tone: "info", text: body?.added ? `Found ${body.added} new ${body.added === 1 ? "rule" : "rules"}. Turn on the ones you like.` : "No new habits found yet." });
      startTransition(() => router.refresh());
    } catch {
      setMessage({ tone: "error", text: "Couldn't reach the server. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-label="Your writing rules" className="rounded-lg border border-border bg-card p-3 sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex items-center gap-2 rounded-sm text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <ChevronDown className={cn("size-4 text-muted-foreground transition-transform duration-150", !open && "-rotate-90")} aria-hidden="true" />
          Your writing rules
          <span className="rounded-full bg-muted px-2 py-0.5 text-[11px] tabular-nums text-muted-foreground">{onCount} on</span>
          {suggestedCount > 0 && <span className="rounded-full bg-warning-bg px-2 py-0.5 text-[11px] tabular-nums text-warning-text">{suggestedCount} to review</span>}
        </button>
        <Button size="sm" variant="outline" className="gap-1.5" disabled={busy || pending} onClick={suggest}>
          <Sparkles className="size-3.5" aria-hidden="true" />
          {busy ? "Reading your edits…" : "Update from my edits"}
        </Button>
      </div>

      {message && (
        <p role={message.tone === "error" ? "alert" : "status"} className={cn("mt-2 text-xs", message.tone === "error" ? "text-danger-text" : "text-muted-foreground")}>
          {message.text}
        </p>
      )}

      {open && (
        <div className="mt-3 flex flex-col gap-2">
          {rules.length === 0 && !adding && (
            <p className="text-sm text-muted-foreground">
              No rules yet. Edit a few AI drafts before sending them, then press Update from my edits. Only the sentences you approve are ever used, and your messages are never saved as rules.
            </p>
          )}
          <ul className="flex flex-col divide-y divide-border">
            {rules.map((r) =>
              editing === r.id ? (
                <li key={r.id} className="py-2">
                  <RuleForm
                    initial={{ text: r.text, kind: r.kind }}
                    submitLabel="Save"
                    onCancel={() => setEditing(null)}
                    onSubmit={async (v) => {
                      const ok = await run(() => updateStyleRule({ ruleId: r.id, ...v }));
                      if (ok) setEditing(null);
                      return ok;
                    }}
                  />
                </li>
              ) : (
                <li key={r.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1.5 py-2">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className={cn("text-sm", r.status === "off" && "text-muted-foreground")}>{r.text}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {kindLabel(r.kind)}
                      {r.evidenceCount > 0 ? ` · seen in ${r.evidenceCount} edits` : " · written by you"}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <StatusPill status={r.status} />
                    {r.status === "on" ? (
                      <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => setStyleRuleStatus({ ruleId: r.id, status: "off" }))}>
                        Turn off
                      </Button>
                    ) : (
                      <Button size="sm" variant={r.status === "suggested" ? "default" : "outline"} disabled={pending} onClick={() => run(() => setStyleRuleStatus({ ruleId: r.id, status: "on" }))}>
                        Turn on
                      </Button>
                    )}
                    <Tooltip label="Edit rule">
                      <Button size="icon-sm" variant="ghost" aria-label={`Edit rule: ${r.text}`} onClick={() => setEditing(r.id)}>
                        <Pencil className="size-4" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                    <Tooltip label="Delete rule">
                      <Button size="icon-sm" variant="ghost" aria-label={`Delete rule: ${r.text}`} disabled={pending} onClick={() => run(() => deleteStyleRule({ ruleId: r.id }))}>
                        <Trash2 className="size-4" aria-hidden="true" />
                      </Button>
                    </Tooltip>
                  </div>
                </li>
              ),
            )}
          </ul>
          {adding ? (
            <RuleForm
              initial={{ text: "", kind: null }}
              submitLabel="Add rule"
              onCancel={() => setAdding(false)}
              onSubmit={async (v) => {
                const ok = await run(() => addStyleRule(v));
                if (ok) setAdding(false);
                return ok;
              }}
            />
          ) : (
            <Button size="sm" variant="ghost" className="w-fit gap-1.5" onClick={() => setAdding(true)}>
              <Plus className="size-3.5" aria-hidden="true" />
              Add your own rule
            </Button>
          )}
          <p className="text-xs text-subtle-foreground">
            Rules are short sentences about how you write. When you use them, only those sentences go to the AI, never your messages.
          </p>
        </div>
      )}
    </section>
  );
}

function StatusPill({ status }: { status: StyleRuleRow["status"] }) {
  const style = status === "on" ? "bg-success-bg text-success-text" : status === "suggested" ? "bg-warning-bg text-warning-text" : "bg-muted text-muted-foreground";
  return <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", style)}>{status === "on" ? "On" : status === "suggested" ? "Suggested" : "Off"}</span>;
}

function RuleForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: { text: string; kind: MessageKind | null };
  submitLabel: string;
  onSubmit: (v: { text: string; kind: MessageKind | null }) => Promise<boolean>;
  onCancel: () => void;
}) {
  const [text, setText] = useState(initial.text);
  const [kind, setKind] = useState<string>(initial.kind ?? "any");
  const [saving, setSaving] = useState(false);
  const valid = text.trim().length >= 8;
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-center"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!valid) return;
        setSaving(true);
        await onSubmit({ text: text.trim(), kind: toKind(kind) });
        setSaving(false);
      }}
    >
      <Input value={text} onChange={(e) => setText(e.target.value)} maxLength={MAX_RULE_CHARS} placeholder="e.g. Keep follow-ups to two short sentences" aria-label="Rule" className="sm:flex-1" autoFocus />
      <Select value={kind} onValueChange={setKind}>
        <SelectTrigger className="sm:w-40" aria-label="Applies to">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {KINDS.map((k) => (
            <SelectItem key={k.value} value={k.value}>
              {k.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" disabled={!valid || saving} className="gap-1.5">
          <Check className="size-3.5" aria-hidden="true" />
          {submitLabel}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel} className="gap-1.5">
          <X className="size-3.5" aria-hidden="true" />
          Cancel
        </Button>
      </div>
    </form>
  );
}
