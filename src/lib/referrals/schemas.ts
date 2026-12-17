// Zod schemas for every referrals mutation. The server validates all input; the client is never trusted.
import { z } from "zod";
import { normalizeLinkedInUrl } from "./linkedin";
import { CHANNELS, METHODS, RELATIONSHIPS } from "./types";

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

const linkedinUrl = z
  .string()
  .trim()
  .max(300)
  .optional()
  .transform((v, ctx) => {
    if (!v) return null;
    const url = normalizeLinkedInUrl(v);
    if (!url) {
      ctx.addIssue({ code: "custom", message: "Use a LinkedIn profile link, like linkedin.com/in/name" });
      return z.NEVER;
    }
    return url;
  });

const contactFields = {
  fullName: z.string().trim().min(1, "Enter a name").max(120),
  company: optionalText(120),
  title: optionalText(120),
  linkedinUrl,
  relationship: z.enum(RELATIONSHIPS),
  hook: optionalText(300),
  notes: optionalText(2000),
};

/** A new role to hold as Wishlist while you look for a referral. */
const newRoleSchema = z.object({
  company: z.string().trim().min(1, "Enter the company").max(200),
  role: z.string().trim().min(1, "Enter the role").max(200),
  jobRef: optionalText(100),
  jobUrl: optionalText(2000),
});

export const createContactInputSchema = z
  .object({
    ...contactFields,
    applicationId: z.uuid().optional(),
    newRole: newRoleSchema.optional(),
  })
  .refine((v) => !(v.applicationId && v.newRole), { message: "Pick a role or add a new one, not both" });

export const updateContactInputSchema = z.object({ id: z.uuid(), ...contactFields });

export const idInputSchema = z.object({ id: z.uuid() });

export const createAskInputSchema = z
  .object({
    contactId: z.uuid(),
    applicationId: z.uuid().optional(),
    newRole: newRoleSchema.optional(),
  })
  .refine((v) => !!v.applicationId !== !!v.newRole, { message: "Pick one role" });

export const askEventSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("request_sent") }),
  z.object({ type: z.literal("accepted") }),
  z.object({ type: z.literal("ask_sent") }),
  z.object({ type: z.literal("follow_up_sent") }),
  z.object({ type: z.literal("replied") }),
  z.object({ type: z.literal("referred"), method: z.enum(METHODS) }),
  z.object({ type: z.literal("thank_you_sent") }),
  z.object({ type: z.literal("declined") }),
  z.object({ type: z.literal("confirm_no_reply") }),
  z.object({ type: z.literal("reopen") }),
  z.object({ type: z.literal("close") }),
]);

export const recordAskEventInputSchema = z.object({
  askId: z.uuid(),
  event: askEventSchema,
  /** The message you sent, when the event sends one. Kept as history. */
  message: z
    .object({
      body: z.string().trim().min(1).max(2000),
      channel: z.enum(CHANNELS),
      source: z.enum(["template", "ai", "manual"]),
    })
    .optional(),
});

export const closeAsksInputSchema = z.object({ askIds: z.array(z.uuid()).min(1).max(20) });

export const saveJobDescriptionInputSchema = z.object({
  applicationId: z.uuid(),
  jobDescription: z.string().trim().min(1, "Paste the job description").max(20_000, "Keep it under 20,000 characters"),
});

// ─── writing rules ───────────────────────────────────────────────────────────
const ruleText = z.string().trim().min(8).max(160);
const ruleKind = z.enum(["connection_note", "ask", "follow_up", "thank_you"]).nullable();
export const setRuleStatusInputSchema = z.object({ ruleId: z.uuid(), status: z.enum(["suggested", "on", "off"]) });
export const updateRuleInputSchema = z.object({ ruleId: z.uuid(), text: ruleText, kind: ruleKind });
export const deleteRuleInputSchema = z.object({ ruleId: z.uuid() });
export const addRuleInputSchema = z.object({ text: ruleText, kind: ruleKind });
