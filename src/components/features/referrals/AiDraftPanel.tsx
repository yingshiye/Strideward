"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import type { DraftSuccess } from "@/lib/referrals/server/draft-handler";
import { getStyleExamples, saveRoleJobDescription } from "@/lib/referrals/server/actions";
import { getActiveStyleRules } from "@/lib/referrals/server/rules-actions";
import type { StyleExample } from "@/lib/referrals/style";
import { cn } from "@/lib/utils";
import { errorText } from "./messages";

const RESUME_KEY = "strideward.referrals.resumeId";
const MAX_JD_CHARS = 20_000;
const STYLE_KEY = "strideward.referrals.useStyle";
const RULES_KEY = "strideward.referrals.useRules";

/**
 * "Draft with AI" for one ask: pick a resume, and the server drafts all four messages from the role's
 * saved JD. If no JD is saved yet, paste it here first.
 */
export function AiDraftPanel({
  askId,
  applicationId,
  roleName,
  hasJd: initialHasJd,
  resumes,
  premium,
  onDrafted,
}: {
  askId: string;
  applicationId: string;
  roleName: string;
  hasJd: boolean;
  resumes: { id: string; name: string }[];
  premium: boolean;
  onDrafted: (result: DraftSuccess) => void;
}) {
  const [hasJd, setHasJd] = useState(initialHasJd);
  const [jd, setJd] = useState("");
  // The dialog renders in a portal after mount, so localStorage is available here.
  const [resumeId, setResumeId] = useState(() => {
    const saved = typeof window !== "undefined" ? window.localStorage.getItem(RESUME_KEY) : null;
    return resumes.find((r) => r.id === saved)?.id ?? resumes[0]?.id ?? "";
  });
  const [busy, setBusy] = useState<"jd" | "draft" | null>(null);
  const [error, setError] = useState<string | null>(null);
  // null while loading; the redacted copies of your sent messages that style matching would send.
  const [examples, setExamples] = useState<StyleExample[] | null>(null);
  const [styleOn, setStyleOn] = useState(() => typeof window !== "undefined" && window.localStorage.getItem(STYLE_KEY) === "1");
  const [showSent, setShowSent] = useState(false);
  // null while loading; how many writing rules you have turned on.
  const [ruleCount, setRuleCount] = useState<number | null>(null);
  const [rulesOn, setRulesOn] = useState(() => typeof window !== "undefined" && window.localStorage.getItem(RULES_KEY) === "1");

  const canDraft = hasJd && resumes.length > 0;
  useEffect(() => {
    if (!canDraft) return;
    let live = true;
    getStyleExamples().then((res) => {
      if (live) setExamples(res.ok ? res.data.examples : []);
    });
    getActiveStyleRules().then((res) => {
      if (live) setRuleCount(res.ok ? res.data.rules.length : 0);
    });
    return () => {
      live = false;
    };
  }, [canDraft]);

  const styleAvailable = (examples?.length ?? 0) > 0;
  const useStyle = styleAvailable && styleOn;

  const useRules = (ruleCount ?? 0) > 0 && rulesOn;

  function toggleRules() {
    const next = !rulesOn;
    setRulesOn(next);
    window.localStorage.setItem(RULES_KEY, next ? "1" : "0");
  }

  function toggleStyle() {
    const next = !styleOn;
    setStyleOn(next);
    window.localStorage.setItem(STYLE_KEY, next ? "1" : "0");
  }

  async function saveJd() {
    setError(null);
    setBusy("jd");
    const res = await saveRoleJobDescription({ applicationId, jobDescription: jd });
    setBusy(null);
    if (!res.ok) {
      setError(errorText(res, "Couldn't save the job description. Try again."));
      return;
    }
    setHasJd(true);
  }

  async function draft() {
    if (!resumeId) return;
    setError(null);
    setBusy("draft");
    window.localStorage.setItem(RESUME_KEY, resumeId);
    try {
      const res = await fetch("/api/referrals/draft", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ askId, resumeId, premium, useStyle, useRules }),
      });
      const body = (await res.json().catch(() => null)) as (DraftSuccess & { error?: string; message?: string }) | null;
      if (!res.ok || !body?.drafts) {
        if (body?.error === "no_jd") setHasJd(false);
        setError(body?.message ?? "Couldn't draft. Try again, or start from a template.");
        return;
      }
      onDrafted(body);
    } catch {
      setError("Couldn't reach the server. Check your connection and try again.");
    } finally {
      setBusy(null);
    }
  }

  if (!hasJd) {
    return (
      <div className="flex flex-col gap-2 rounded-md border border-dashed border-border p-3">
        <label htmlFor="ref-jd" className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Sparkles className="size-3.5" aria-hidden="true" />
          To draft with AI, paste the job description for {roleName}.
        </label>
        <Textarea
          id="ref-jd"
          value={jd}
          onChange={(e) => setJd(e.target.value)}
          rows={3}
          maxLength={MAX_JD_CHARS}
          placeholder="Paste the full job posting…"
          className="max-h-32 overflow-y-auto text-sm"
        />
        {error && <p className="text-xs text-danger-text">{error}</p>}
        <Button variant="outline" size="sm" className="self-start" disabled={!jd.trim() || busy !== null} onClick={saveJd}>
          {busy === "jd" ? "Saving…" : "Save to this role"}
        </Button>
      </div>
    );
  }

  if (resumes.length === 0) {
    return (
      <p className="flex items-center gap-1.5 rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
        <Sparkles className="size-3.5 shrink-0" aria-hidden="true" />
        <span>
          AI drafts use facts from one of your resumes.{" "}
          <Link href="/resumes" className="font-medium text-foreground underline-offset-2 hover:underline">
            Make a resume
          </Link>{" "}
          first.
        </span>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-1.5 rounded-md border border-dashed border-border p-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <label htmlFor="ref-resume" className="flex shrink-0 items-center gap-1.5 px-1 text-xs text-muted-foreground">
          <Sparkles className="size-3.5" aria-hidden="true" />
          Draft from the JD and
        </label>
        <Select value={resumeId} onValueChange={setResumeId}>
          <SelectTrigger
            id="ref-resume"
            size="sm"
            className="w-full min-w-0 sm:flex-1 *:data-[slot=select-value]:block *:data-[slot=select-value]:min-w-0 *:data-[slot=select-value]:truncate"
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="max-w-[min(28rem,calc(100vw-2rem))]">
            {resumes.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button size="sm" variant="outline" className="shrink-0 gap-1.5" disabled={busy !== null || !resumeId} onClick={draft}>
          <Sparkles className="size-3.5" aria-hidden="true" />
          {busy === "draft" ? "Drafting…" : "Draft with AI"}
        </Button>
      </div>
      {examples !== null && (
        <div className="flex flex-col gap-1.5 px-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            <label className={cn("flex items-center gap-1.5", styleAvailable ? "text-foreground" : "text-muted-foreground")}>
              <input
                type="checkbox"
                checked={useStyle}
                disabled={!styleAvailable}
                onChange={toggleStyle}
                className="size-3.5 accent-[var(--primary)]"
              />
              Match my writing style
            </label>
            {styleAvailable ? (
              <>
                <span className="text-muted-foreground">
                  {examples.length} {examples.length === 1 ? "message" : "messages"}
                </span>
                <button
                  type="button"
                  onClick={() => setShowSent((v) => !v)}
                  aria-expanded={showSent}
                  className="ml-auto flex items-center gap-1 rounded-sm text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                >
                  What&apos;s sent
                  <ChevronDown className={cn("size-3.5 transition-transform duration-150", showSent && "rotate-180")} aria-hidden="true" />
                </button>
              </>
            ) : (
              <span className="text-muted-foreground">Appears after you send a message you wrote or edited yourself</span>
            )}
          </div>
          {styleAvailable && showSent && (
            <div className="flex flex-col gap-1.5 pl-5">
              {examples.map((e, i) => (
                <p key={i} className="whitespace-pre-line border-l-2 border-border pl-2.5 text-xs leading-relaxed text-muted-foreground">
                  {e.text}
                </p>
              ))}
              <span className="text-xs text-subtle-foreground">
                Copies go to Gemini with names, company, role and job ID replaced. Nothing else from your messages is changed.
              </span>
            </div>
          )}
        </div>
      )}
      {ruleCount !== null && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs">
          <label className={cn("flex items-center gap-1.5", ruleCount > 0 ? "text-foreground" : "text-muted-foreground")}>
            <input type="checkbox" checked={useRules} disabled={ruleCount === 0} onChange={toggleRules} className="size-3.5 accent-[var(--primary)]" />
            Use my writing rules
          </label>
          {ruleCount > 0 ? (
            <span className="text-muted-foreground">
              {ruleCount} on · only the rule sentences go to the AI
            </span>
          ) : (
            <span className="text-muted-foreground">
              Turn rules on under <Link href="/referrals" className="underline underline-offset-2 hover:text-foreground">Your writing rules</Link>
            </span>
          )}
        </div>
      )}
      {error && <p className="px-1 text-xs text-danger-text">{error}</p>}
    </div>
  );
}
