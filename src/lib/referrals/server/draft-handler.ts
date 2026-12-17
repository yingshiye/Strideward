// POST /api/referrals/draft: Gemini reads the role's saved JD, the person, and a resume you pick, and
// drafts the four referral messages. All behaviour lives here with injected dependencies so it can be
// tested without a network or database.
//
// Rules:
//   - Signed-in users only; every read goes through the user's own RLS-scoped client.
//   - The model only sees the JD, the person, and resume facts, and is told to use nothing else.
//     validateDrafts() then flags numbers and names in the output that none of the inputs contain.
//   - Drafts are saved as unsent referral_messages rows (source 'ai'); nothing is ever sent.
//   - Rate-limited from the database (AI draft rows in the last minute and day).
//   - Errors return a short code and a plain message; prompts, resumes, and raw model errors are never logged.
import { z } from "zod";
import { retryHeaders, type BudgetDecision } from "@/lib/ai/server/budget";
import { checkCaptureLimit, type CaptureLimits } from "@/lib/planner/capture-auth";
import { buildDraftPrompt, validateDrafts, type DraftInput, type DraftWarning, type Drafts } from "../ai";
import type { ResumeFacts } from "../facts";
import type { StyleExample } from "../style";
import type { MessageKind } from "../types";

export const MAX_DRAFT_BODY_BYTES = 4 * 1024;
/** Each generation saves one row per message kind. */
export const ROWS_PER_DRAFT = 4;
export const DRAFT_LIMITS: CaptureLimits = { perMinute: 5, perDay: 40 };

export const draftRequestSchema = z.object({
  askId: z.uuid(),
  resumeId: z.uuid(),
  premium: z.boolean().default(false),
  /** Copy the voice of messages you sent. Off unless asked: it sends those messages to the model. */
  useStyle: z.boolean().default(false),
  /** Apply the writing rules you turned on. Off unless asked: it sends those rule sentences to the model. */
  useRules: z.boolean().default(false),
});

export type DraftInputs = {
  jd: string | null;
  role: DraftInput["role"];
  person: DraftInput["person"];
};

export type DraftDeps = {
  apiKey: string | undefined;
  getUserId: () => Promise<string | null>;
  now: () => Date;
  /** AI draft rows (unsent, source 'ai') this user created since the given ISO time. */
  countDraftRowsSince: (userId: string, sinceIso: string) => Promise<number>;
  /** The ask's role and person, or null if the ask isn't this user's. */
  loadAsk: (userId: string, askId: string) => Promise<DraftInputs | null>;
  /** Facts from the resume, or null if it isn't this user's. */
  loadResume: (userId: string, resumeId: string) => Promise<ResumeFacts | null>;
  /** Redacted examples of your own sent messages. A failure here only means drafting without them. */
  loadStyleExamples?: (userId: string) => Promise<StyleExample[]>;
  /** The writing rules you turned on. A failure here only means drafting without them. */
  loadRules?: (userId: string) => Promise<{ text: string; kind: MessageKind | null }[]>;
  generate: (prompt: string) => Promise<unknown>;
  /** Reserves this call against the AI spend limits (see lib/ai/server/budget.ts). Routes must set it. */
  reserveBudget: (userId: string) => Promise<BudgetDecision>;
  saveDrafts: (userId: string, askId: string, drafts: Drafts) => Promise<void>;
  limits?: CaptureLimits;
};

export type DraftSuccess = {
  drafts: Drafts;
  basedOn: { id: string; text: string }[];
  warnings: DraftWarning[];
  /** How many of your past messages shaped the voice. 0 when off or none qualified. */
  styledBy: number;
  /** How many of your writing rules were applied. 0 when off or none are on. */
  rulesUsed: number;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
const err = (status: number, error: string, message: string, headers?: Record<string, string>) => json(status, { error, message }, headers);

// The reservation charges a fixed cost, so what goes into the prompt must be bounded too: these fields are free text
// the user controls and the prompt repeats some of them several times.
const FIELD_MAX = 200;
const HOOK_MAX = 500;
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
export function clampRole(r: DraftInput["role"]): DraftInput["role"] {
  return { company: cut(r.company, FIELD_MAX), role: cut(r.role, FIELD_MAX), jobRef: r.jobRef === null ? null : cut(r.jobRef, FIELD_MAX) };
}
export function clampPerson(p: DraftInput["person"]): DraftInput["person"] {
  return {
    ...p,
    fullName: cut(p.fullName, FIELD_MAX),
    title: p.title === null ? null : cut(p.title, FIELD_MAX),
    company: p.company === null ? null : cut(p.company, FIELD_MAX),
    hook: p.hook === null ? null : cut(p.hook, HOOK_MAX),
  };
}

export async function handleDraft(request: Request, deps: DraftDeps): Promise<Response> {
  const userId = await deps.getUserId();
  if (!userId) return err(401, "unauthenticated", "Your session expired. Sign in again.");
  if (!deps.apiKey) return err(503, "not_configured", "AI drafting isn't set up on this server.");

  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return err(415, "unsupported_media_type", "Send JSON.");
  }
  let raw: string;
  try {
    raw = await request.text();
  } catch {
    return err(400, "invalid_input", "Couldn't read the request.");
  }
  if (new TextEncoder().encode(raw).length > MAX_DRAFT_BODY_BYTES) return err(413, "too_large", "Request is too large.");
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return err(400, "invalid_input", "Couldn't read the request.");
  }
  const parsed = draftRequestSchema.safeParse(body);
  if (!parsed.success) return err(400, "invalid_input", "Pick a person and a resume.");
  const { askId, resumeId, premium, useStyle, useRules } = parsed.data;

  const limits = deps.limits ?? DRAFT_LIMITS;
  const now = deps.now();
  try {
    const [minuteRows, dayRows] = await Promise.all([
      deps.countDraftRowsSince(userId, new Date(now.getTime() - 60_000).toISOString()),
      deps.countDraftRowsSince(userId, new Date(now.getTime() - 86_400_000).toISOString()),
    ]);
    const limit = checkCaptureLimit(
      { lastMinute: Math.ceil(minuteRows / ROWS_PER_DRAFT), lastDay: Math.ceil(dayRows / ROWS_PER_DRAFT) },
      limits,
    );
    if (!limit.ok) {
      const message =
        limit.retryAfterSec <= 60 ? "That's a lot of drafts at once. Try again in a minute." : "You've used today's AI drafts. Templates still work.";
      return err(429, "rate_limited", message, { "Retry-After": String(limit.retryAfterSec) });
    }

    const [ask, resume] = await Promise.all([deps.loadAsk(userId, askId), deps.loadResume(userId, resumeId)]);
    if (!ask) return err(404, "not_found", "That person or role no longer exists.");
    if (!resume) return err(404, "not_found", "That resume no longer exists.");
    if (!ask.jd?.trim()) return err(422, "no_jd", "Paste the job description for this role first.");
    if (resume.facts.length === 0) return err(422, "empty_resume", "That resume has no content yet. Pick another one.");

    let examples: StyleExample[] = [];
    if (useStyle && deps.loadStyleExamples) {
      try {
        examples = await deps.loadStyleExamples(userId);
      } catch (e) {
        console.error("referrals draft: style examples failed:", e instanceof Error ? e.name : "unknown error");
      }
    }

    let rules: { text: string; kind: MessageKind | null }[] = [];
    if (useRules && deps.loadRules) {
      try {
        rules = await deps.loadRules(userId);
      } catch (e) {
        console.error("referrals draft: writing rules failed:", e instanceof Error ? e.name : "unknown error");
      }
    }

    const input: DraftInput = {
      jd: ask.jd,
      role: clampRole(ask.role),
      person: clampPerson(ask.person),
      me: { name: resume.name, school: resume.school },
      facts: resume.facts,
      premium,
      examples,
      rules,
    };

    const budget = await deps.reserveBudget(userId);
    if (!budget.ok) return err(budget.status, budget.code, budget.message, retryHeaders(budget));

    let output: unknown;
    try {
      output = await deps.generate(buildDraftPrompt(input));
    } catch (e) {
      console.error("referrals draft: model call failed:", e instanceof Error ? e.message.slice(0, 200) : "unknown error");
      return err(502, "ai_failed", "The AI didn't answer. Try again, or start from a template.");
    }
    const checked = validateDrafts(output, input);
    if (!checked.ok) return err(502, "ai_failed", "The AI's answer wasn't usable. Try again, or start from a template.");

    await deps.saveDrafts(userId, askId, checked.drafts);
    const factById = new Map(resume.facts.map((f) => [f.id, f.text]));
    const result: DraftSuccess = {
      drafts: checked.drafts,
      basedOn: checked.usedFactIds.map((id) => ({ id, text: factById.get(id) ?? "" })),
      warnings: checked.warnings,
      styledBy: examples.length,
      rulesUsed: rules.length,
    };
    return json(200, result);
  } catch (e) {
    console.error("referrals draft failed:", e instanceof Error ? e.name : "unknown error");
    return err(500, "server_error", "Something went wrong. Try again.");
  }
}
