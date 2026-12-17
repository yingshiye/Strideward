// Invite codes as people see and type them. The database is the judge of whether a code works; this only
// cleans up what was typed or pasted and turns the database's answers into plain messages.

/** What a code is made of: 8 characters, no I, L, O, 0 or 1. */
const SHAPE = /^[A-HJKMNP-Z2-9]{8}$/;

/** Upper-cases and drops spaces, dashes and anything else that isn't a letter or digit. */
export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function looksLikeCode(input: string): boolean {
  return SHAPE.test(normalizeCode(input));
}

/** ABCD-EFGH, for showing. Anything that isn't a whole code is returned cleaned but ungrouped. */
export function formatCode(input: string): string {
  const n = normalizeCode(input);
  return n.length === 8 ? `${n.slice(0, 4)}-${n.slice(4)}` : n;
}

/** The sign-up link to share. */
export function inviteLink(origin: string, code: string): string {
  return `${origin}/signup?code=${normalizeCode(code)}`;
}

/** Where a code from a sign-up link waits until the account can redeem it. */
export const PENDING_CODE_KEY = "strideward:pending-invite";

export type RedeemResult = { ok: true } | { ok: false; reason: "invalid" | "too_many_attempts" | "unavailable" };

export function readRedeem(data: unknown): RedeemResult {
  const d = (data ?? {}) as { ok?: unknown; reason?: unknown };
  if (d.ok === true) return { ok: true };
  if (d.reason === "invalid" || d.reason === "too_many_attempts") return { ok: false, reason: d.reason };
  return { ok: false, reason: "unavailable" };
}

export const REDEEM_MESSAGE: Record<Exclude<RedeemResult, { ok: true }>["reason"], string> = {
  invalid: "That code isn't valid, or it has already been used.",
  too_many_attempts: "Too many tries. Wait an hour and try again.",
  unavailable: "Couldn't check that code. Try again.",
};

export type InviteRow = { id: string; code: string; createdAt: string; usedAt: string | null; usedByLabel: string | null };
export type InviteList = { quota: number; codes: InviteRow[] };

/** Reads list_my_invites(). Anything malformed becomes an empty list rather than a crash. */
export function readInviteList(data: unknown): InviteList {
  const d = (data ?? {}) as { quota?: unknown; codes?: unknown };
  const quota = typeof d.quota === "number" && d.quota >= 0 ? d.quota : 0;
  const codes: InviteRow[] = [];
  if (Array.isArray(d.codes)) {
    for (const c of d.codes as Record<string, unknown>[]) {
      if (typeof c?.id !== "string" || typeof c.code !== "string" || typeof c.created_at !== "string") continue;
      codes.push({
        id: c.id,
        code: c.code,
        createdAt: c.created_at,
        usedAt: typeof c.used_at === "string" ? c.used_at : null,
        usedByLabel: typeof c.used_by_label === "string" ? c.used_by_label : null,
      });
    }
  }
  return { quota, codes };
}

export type CreateResult = { ok: true; code: string } | { ok: false; reason: "quota" | "not_activated" | "unavailable" };

export function readCreate(data: unknown): CreateResult {
  const d = (data ?? {}) as { ok?: unknown; code?: unknown; reason?: unknown };
  if (d.ok === true && typeof d.code === "string") return { ok: true, code: d.code };
  if (d.reason === "quota" || d.reason === "not_activated") return { ok: false, reason: d.reason };
  return { ok: false, reason: "unavailable" };
}
