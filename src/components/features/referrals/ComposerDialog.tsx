"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import { Bell, Check, CircleCheck, CircleDashed, Copy, ExternalLink, Pencil, Sparkles, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip } from "@/components/ui/tooltip";
import { useCopyToClipboard } from "@/lib/hooks/useCopyToClipboard";
import { checkMessage } from "@/lib/referrals/checks";
import { recordAskEvent } from "@/lib/referrals/server/actions";
import type { DraftWarning } from "@/lib/referrals/ai";
import type { DraftSuccess } from "@/lib/referrals/server/draft-handler";
import type { AiDrafts, ReferralResume, ReferralRow } from "@/lib/referrals/server/queries";
import { transition } from "@/lib/referrals/stages";
import { asSentence, BUILT_IN_TEMPLATES, firstNameOf, renderTemplate } from "@/lib/referrals/templates";
import { RELATIONSHIP_LABEL, type Channel, type MessageKind } from "@/lib/referrals/types";
import { cn } from "@/lib/utils";
import { initials, sendEventFor } from "./actions-for";
import { AiDraftPanel } from "./AiDraftPanel";
import { errorText } from "./messages";

const PREMIUM_KEY = "strideward.referrals.premium";
const RESUME_KEY = "strideward.referrals.resumeId";

const CHANNEL_LABEL: Record<Channel, string> = {
  connection_note: "Connection note",
  message: "Message",
  inmail: "InMail",
  email: "Email",
};

const KIND_TITLE: Record<MessageKind, string> = {
  connection_note: "Connect with",
  ask: "Ask",
  follow_up: "Follow up with",
  thank_you: "Thank",
};

/** Which "send as" choices fit each message, and what kind each choice turns the message into. */
function channelChoices(kind: MessageKind, stage: ReferralRow["ask"]["stage"]): { channel: Channel; kind: MessageKind }[] {
  if (stage === "planned") {
    // Not connected yet: a connection note, or a direct message/InMail if you're already connected.
    return [
      { channel: "connection_note", kind: "connection_note" },
      { channel: "message", kind: "ask" },
      { channel: "inmail", kind: "ask" },
    ];
  }
  return (["message", "inmail", "email"] as const).map((channel) => ({ channel, kind }));
}

function fmtDay(iso: string): string {
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function ComposerDialog({
  row,
  initialKind,
  savedDrafts,
  resumes,
  open,
  onOpenChange,
}: {
  row: ReferralRow;
  initialKind: MessageKind;
  /** AI drafts saved earlier for this ask. */
  savedDrafts: AiDrafts | undefined;
  resumes: ReferralResume[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const choices = channelChoices(initialKind, row.ask.stage);
  const [choice, setChoiceState] = useState(choices[0]);
  const kind = choice.kind;
  // The dialog renders in a portal after mount, so localStorage is available here.
  const [premium, setPremium] = useState(() => typeof window !== "undefined" && window.localStorage.getItem(PREMIUM_KEY) === "1");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { copied, error: copyError, copy } = useCopyToClipboard();
  const textRef = useRef<HTMLTextAreaElement>(null);

  /** If the browser blocks the clipboard, select the message so ⌘C / Ctrl+C works. */
  async function copyText() {
    if (!(await copy(text))) {
      textRef.current?.focus();
      textRef.current?.select();
    }
  }

  // The resume you draft from also supplies your name and school to templates.
  const [resumeId, setResumeId] = useState(() => {
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(RESUME_KEY) : null;
    return resumes.find((r) => r.id === saved)?.id ?? resumes[0]?.id ?? "";
  });
  const resume = resumes.find((r) => r.id === resumeId);

  const templates = BUILT_IN_TEMPLATES.filter((t) => t.kind === kind);
  const varsFor = useCallback(
    (me: ReferralResume | undefined) => ({
      first_name: firstNameOf(row.contact.full_name),
      company: row.role.company,
      role: row.role.role,
      job_id: row.role.job_ref,
      job_url: row.role.job_url,
      hook: asSentence(row.contact.hook),
      school: me?.school,
      my_name: me?.fullName ? firstNameOf(me.fullName) : null,
    }),
    [row],
  );
  const vars = useMemo(() => varsFor(resume), [varsFor, resume]);

  const firstTemplate = (k: MessageKind) => BUILT_IN_TEMPLATES.find((x) => x.kind === k);
  const [drafts, setDrafts] = useState<AiDrafts>(() => savedDrafts ?? {});
  const [basedOn, setBasedOn] = useState<DraftSuccess["basedOn"]>([]);
  const [warnings, setWarnings] = useState<DraftWarning[]>([]);
  const [styledBy, setStyledBy] = useState(0);
  /** A saved AI draft wins over the first template. */
  const startFor = (k: MessageKind, d: AiDrafts) => {
    if (d[k]) return { templateId: null, text: d[k], source: "ai" as const };
    const t = firstTemplate(k);
    return { templateId: t?.id ?? null, text: t ? renderTemplate(t.body, vars).text : "", source: "template" as const };
  };
  const [templateId, setTemplateId] = useState<string | null>(() => startFor(choices[0].kind, drafts).templateId);
  const [text, setText] = useState(() => startFor(choices[0].kind, drafts).text);
  const [source, setSource] = useState<"template" | "ai" | "manual">(() => startFor(choices[0].kind, drafts).source);

  function start(k: MessageKind, d: AiDrafts) {
    const s = startFor(k, d);
    setTemplateId(s.templateId);
    setText(s.text);
    setSource(s.source);
  }

  /** Switching to a different kind of message starts from its AI draft, or its first template. */
  function setChoice(next: (typeof choices)[number]) {
    setChoiceState(next);
    if (next.kind !== kind) start(next.kind, drafts);
  }

  function onDrafted(result: DraftSuccess) {
    setDrafts(result.drafts);
    setBasedOn(result.basedOn);
    setWarnings(result.warnings);
    setStyledBy(result.styledBy ?? 0);
    start(kind, result.drafts);
  }

  function pickAiDraft() {
    if (!drafts[kind]) return;
    setTemplateId(null);
    setText(drafts[kind]);
    setSource("ai");
  }

  function pickTemplate(id: string) {
    const t = BUILT_IN_TEMPLATES.find((x) => x.id === id);
    if (!t) return;
    setTemplateId(id);
    setText(renderTemplate(t.body, vars).text);
    setSource("template");
  }

  function pickResume(id: string) {
    setResumeId(id);
    window.localStorage.setItem(RESUME_KEY, id);
    // Refill an untouched template; never overwrite your edits.
    const t = BUILT_IN_TEMPLATES.find((x) => x.id === templateId);
    if (t && source === "template") setText(renderTemplate(t.body, varsFor(resumes.find((r) => r.id === id))).text);
  }

  function togglePremium() {
    const next = !premium;
    setPremium(next);
    window.localStorage.setItem(PREMIUM_KEY, next ? "1" : "0");
  }

  const check = checkMessage(text, choice.channel, { premium, role: row.role.role, jobRef: row.role.job_ref });
  const placeholders = [...new Set(text.match(/\{\{\s*[a-z_]+\s*\}\}/g) ?? [])];
  const items = [
    ...check.items.filter((i) => kind === "ask" || i.id === "fits" || (kind === "connection_note" && i.id === "names_role")),
    { id: "placeholders", ok: placeholders.length === 0, label: placeholders.length ? `Fill in ${placeholders.join(", ")}` : "No blanks left" },
  ];

  const kindWarnings = warnings.filter((w) => w.field === kind && (w.kind === "unsupported" || text === drafts[kind]));

  const event = sendEventFor(kind, row.ask.stage);
  const preview = transition(
    {
      stage: row.ask.stage,
      referral_method: row.ask.referral_method,
      follow_up_count: row.ask.follow_up_count,
      next_action_at: row.ask.next_action_at,
      next_action_kind: row.ask.next_action_kind,
      last_contacted_at: row.ask.last_contacted_at,
      referred_at: row.ask.referred_at,
    },
    event,
    new Date(),
  );
  const reminder = preview.ok && preview.next.next_action_at && preview.next.next_action_kind !== "thank_you" ? preview.next.next_action_at : null;
  const pct = Math.min(100, Math.round((check.chars / check.limit) * 100));

  async function markSent() {
    setError(null);
    if (!text.trim()) {
      setError("Write the message first");
      return;
    }
    if (placeholders.length) {
      setError(`Fill in or remove ${placeholders.join(", ")} first. They'd show up as-is in your message.`);
      return;
    }
    setSaving(true);
    const res = await recordAskEvent({
      askId: row.ask.id,
      event,
      message: { body: text.trim(), channel: choice.channel, source },
    });
    setSaving(false);
    if (!res.ok) {
      setError(errorText(res, "Couldn't save. Try again."));
      return;
    }
    onOpenChange(false);
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="grid-cols-[minmax(0,1fr)] sm:max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-muted text-xs font-semibold text-muted-foreground">
              {initials(row.contact.full_name)}
            </span>
            <div className="min-w-0">
              <DialogTitle className="text-base font-medium">
                {KIND_TITLE[kind]} {row.contact.full_name}
              </DialogTitle>
              <DialogDescription className="truncate text-xs">
                {RELATIONSHIP_LABEL[row.contact.relationship]}
                {row.contact.title ? ` · ${row.contact.title}` : ""}
                {row.contact.company ? `, ${row.contact.company}` : ""} · for {row.role.role}
                {row.role.job_ref ? ` (${row.role.job_ref})` : ""}
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="flex flex-col gap-4 pt-1">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs text-muted-foreground">Send as</span>
            <div className="flex flex-wrap items-center gap-1.5">
              {choices.map((c) => (
                <Chip key={c.channel} active={c.channel === choice.channel} onClick={() => setChoice(c)}>
                  {CHANNEL_LABEL[c.channel]}
                </Chip>
              ))}
              {choice.channel === "connection_note" && (
                <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
                  <input type="checkbox" checked={premium} onChange={togglePremium} className="size-3.5 accent-[var(--primary)]" />
                  I have Premium (300 characters)
                </label>
              )}
            </div>
          </div>

          <AiDraftPanel
            askId={row.ask.id}
            applicationId={row.role.id}
            roleName={row.role.role}
            hasJd={row.role.has_jd}
            resumes={resumes}
            resumeId={resumeId}
            onResumeChange={pickResume}
            premium={premium}
            onDrafted={onDrafted}
          />

          {(templates.length > 0 || drafts[kind]) && (
            <div className="flex flex-col gap-1.5">
              <span className="text-xs text-muted-foreground">Start from</span>
              <div className="flex flex-wrap gap-1.5">
                {drafts[kind] && (
                  <Chip active={source === "ai" && templateId === null && text === drafts[kind]} onClick={pickAiDraft}>
                    <span className="flex items-center gap-1">
                      <Sparkles className="size-3" aria-hidden="true" />
                      AI draft
                    </span>
                  </Chip>
                )}
                {templates.map((t) => (
                  <Chip key={t.id} active={t.id === templateId && source === "template"} onClick={() => pickTemplate(t.id)}>
                    {t.name}
                  </Chip>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col gap-1.5">
            <Textarea
              ref={textRef}
              aria-label="Message"
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                // Edits to an AI draft still count as an AI-started message.
                setSource((s) => (s === "ai" ? "ai" : "manual"));
              }}
              rows={kind === "connection_note" ? 4 : 7}
              className="text-sm leading-relaxed"
            />
            <div className="flex items-center justify-end gap-2 text-xs">
              <div className="h-1 w-24 overflow-hidden rounded-full bg-border" aria-hidden="true">
                <div
                  className={cn("h-full rounded-full transition-[width] duration-150", check.over ? "bg-danger" : pct > 90 ? "bg-warning" : "bg-success")}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <span className={cn("tabular-nums", check.over ? "text-danger-text" : "text-muted-foreground")}>
                {check.chars} / {check.limit}
              </span>
            </div>
          </div>

          {source === "ai" && (kindWarnings.length > 0 || basedOn.length > 0 || styledBy > 0) && (
            <div className="flex flex-col gap-1.5 text-xs">
              {kindWarnings.map((w) => (
                <p key={w.kind} className="flex items-start gap-1.5 rounded-md bg-warning-bg px-3 py-2 text-warning-text">
                  <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                  {w.kind === "unsupported"
                    ? `Check before sending: “${w.detail}” isn't in the job description or your resume.`
                    : w.kind === "placeholder"
                      ? `Replace ${w.detail} with the real detail before sending.`
                      : `Over the limit (${w.detail}). Trim it before sending.`}
                </p>
              ))}
              {(basedOn.length > 0 || styledBy > 0) && (
                <div className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                  {basedOn.length > 0 && <span>Based on</span>}
                  {basedOn.map((f) => (
                    <Tooltip key={f.id} label={f.text}>
                      <span className="max-w-[16rem] truncate rounded-full border border-border px-2 py-0.5 text-foreground">{f.text}</span>
                    </Tooltip>
                  ))}
                  {styledBy > 0 && (
                    <span className="flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-foreground">
                      <Pencil className="size-3" aria-hidden="true" />
                      Your voice: {styledBy} sent {styledBy === 1 ? "message" : "messages"}
                    </span>
                  )}
                </div>
              )}
            </div>
          )}

          <ul className="grid gap-x-4 gap-y-1 rounded-md bg-muted/60 px-3 py-2 sm:grid-cols-2" aria-label="Message checklist">
            {items.map((i) => (
              <li key={i.id} className="flex items-center gap-1.5 text-xs">
                {i.ok ? (
                  <CircleCheck className="size-3.5 shrink-0 text-success-text" aria-hidden="true" />
                ) : (
                  <CircleDashed className="size-3.5 shrink-0 text-subtle-foreground" aria-hidden="true" />
                )}
                <span className={i.ok ? "text-foreground" : "text-muted-foreground"}>{i.label}</span>
              </li>
            ))}
          </ul>

          {error && <p className="text-sm text-danger-text">{error}</p>}
          {copyError && !error && (
            <p className="text-sm text-warning-text">{copyError} The message is selected: press ⌘C or Ctrl+C.</p>
          )}

          <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {reminder && (
                <>
                  <Bell className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>
                    {kind === "connection_note" ? "Check if they accepted on " : kind === "follow_up" ? "No reply by then? Check back on " : "Follow up on "}
                    <span className="whitespace-nowrap font-medium text-foreground">{fmtDay(reminder)}</span>
                  </span>
                </>
              )}
            </p>
            <div className="flex gap-1.5">
              <Button variant="outline" onClick={copyText} className="gap-1.5">
                {copied ? <Check className="size-3.5" aria-hidden="true" /> : <Copy className="size-3.5" aria-hidden="true" />}
                {copied ? "Copied" : "Copy"}
              </Button>
              {row.contact.linkedin_url ? (
                <Button variant="outline" asChild className="gap-1.5">
                  <a href={row.contact.linkedin_url} target="_blank" rel="noopener noreferrer">
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    Open profile
                  </a>
                </Button>
              ) : (
                <Tooltip label="Add their LinkedIn link to open it from here">
                  <Button variant="outline" disabled className="gap-1.5">
                    <ExternalLink className="size-3.5" aria-hidden="true" />
                    Open profile
                  </Button>
                </Tooltip>
              )}
              <Button onClick={markSent} disabled={saving}>
                {saving ? "Saving…" : "Mark as sent"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function Chip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "h-7 rounded-full border px-3 text-xs font-medium transition-colors",
        active ? "border-foreground bg-foreground text-background" : "border-input text-muted-foreground hover:bg-muted",
      )}
    >
      {children}
    </button>
  );
}
