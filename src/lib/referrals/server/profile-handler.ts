// POST /api/referrals/profile: pick name, title and company out of pasted profile text.
// Signed-in users only. Nothing is saved, nothing contacts LinkedIn, and the pasted text and model
// errors are never logged. Only the pasted text goes to the model; your resume does not.
import { z } from "zod";
import { retryHeaders, type BudgetDecision } from "@/lib/ai/server/budget";
import { GeminiError } from "../../ai/gemini";
import { buildProfilePrompt, findCommonGround, MAX_PROFILE_CHARS, readProfileFields, type MyHistory, type ProfileResult } from "../profile";

export const MAX_PROFILE_BODY_BYTES = 32 * 1024;

const requestSchema = z.object({ text: z.string().trim().min(1).max(MAX_PROFILE_CHARS) });

export type ProfileDeps = {
  apiKey: string | undefined;
  getUserId: () => Promise<string | null>;
  loadHistory: (userId: string) => Promise<MyHistory>;
  generate: (prompt: string) => Promise<unknown>;
  /** Reserves this call against the AI spend limits (see lib/ai/server/budget.ts). Routes must set it. */
  reserveBudget: (userId: string) => Promise<BudgetDecision>;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers },
  });
const err = (status: number, error: string, message: string, headers?: Record<string, string>) => json(status, { error, message }, headers);

export async function handleProfile(request: Request, deps: ProfileDeps): Promise<Response> {
  const userId = await deps.getUserId();
  if (!userId) return err(401, "unauthenticated", "Your session expired. Sign in again.");
  if (!deps.apiKey) return err(503, "not_configured", "AI fill isn't set up on this server. Type the details instead.");
  if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) {
    return err(415, "unsupported_media_type", "Send JSON.");
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (new TextEncoder().encode(raw).length > MAX_PROFILE_BODY_BYTES) return err(413, "too_large", "Paste just the top of the profile.");
    body = JSON.parse(raw);
  } catch {
    return err(400, "invalid_input", "Couldn't read the request.");
  }
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) return err(400, "invalid_input", "Paste just the top of the profile.");
  const { text } = parsed.data;

  try {
    const budget = await deps.reserveBudget(userId);
    if (!budget.ok) return err(budget.status, budget.code, budget.message, retryHeaders(budget));
  } catch {
    return err(503, "unavailable", "AI isn't available right now. Type the details instead.");
  }

  let output: unknown;
  try {
    output = await deps.generate(buildProfilePrompt(text));
  } catch (e) {
    // Gemini answers 429 for both the per-minute and the daily quota.
    if (e instanceof GeminiError && e.status === 429) {
      return err(429, "quota_reached", "The AI usage limit is reached. Try again in a minute (or tomorrow), or type the details.");
    }
    console.error("referrals profile: model call failed with status", e instanceof GeminiError ? e.status : "unknown");
    return err(502, "ai_failed", "The AI didn't answer. Try again, or type the details.");
  }
  const fields = readProfileFields(output, text);
  if (!fields || (!fields.fullName && !fields.title && !fields.company)) {
    return err(422, "nothing_found", "Couldn't find a name, title or company in that text.");
  }

  // The suggestion is a bonus: if your resume can't be read, the fields still come back.
  const mine = await deps.loadHistory(userId).catch(() => ({ schools: [], employers: [] }));
  const result: ProfileResult = { ...fields, ...findCommonGround(text, fields.title, mine) };
  return json(200, result);
}
