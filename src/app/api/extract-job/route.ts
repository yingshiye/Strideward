import { after, NextRequest, NextResponse } from "next/server";
import { GeminiError } from "@/lib/ai/gemini";
import { reserveAiBudget } from "@/lib/ai/server/budget";
import { createServiceClient } from "@/lib/supabase/service";
import { recordAiCall } from "@/lib/ai/server/ai-calls";
import { tracedGenerator } from "@/lib/ai/traced-generate";
import { getSupabaseServerClient } from "@/lib/supabase/server";

const MAX_JD_CHARS = 20_000;

const EXTRACTED_JOB_SCHEMA = {
  type: "object",
  properties: {
    company: { type: "string", description: "Company name, or empty string if not stated." },
    role: { type: "string", description: "Job title/role, or empty string if not stated." },
    location: { type: "string", description: "Location (city/state, or 'Remote'), or empty string if not stated." },
    deadline: { type: "string", description: "Application deadline as YYYY-MM-DD if explicitly stated, else empty string." },
    sponsorship: {
      type: "string",
      enum: ["sponsors", "no_sponsorship", "not_mentioned"],
      description: "Whether the posting mentions visa sponsorship / work authorization requirements.",
    },
    sponsorship_quote: { type: "string", description: "Short verbatim quote backing the sponsorship field, or empty string if not_mentioned." },
    job_id: { type: "string", description: "The posting's job ID / requisition number exactly as written, or empty string if not stated." },
  },
  required: ["company", "role", "location", "deadline", "sponsorship", "sponsorship_quote", "job_id"],
};

interface ExtractedJob {
  company: string;
  role: string;
  location: string;
  deadline: string;
  sponsorship: "sponsors" | "no_sponsorship" | "not_mentioned";
  sponsorship_quote: string;
  job_id: string;
}

export async function POST(request: NextRequest) {
  const supabase = await getSupabaseServerClient();
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return NextResponse.json(
      { error: "GEMINI_API_KEY is not configured on the server" },
      { status: 500 }
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }

  const jdText = (body as { jdText?: unknown })?.jdText;
  if (typeof jdText !== "string" || !jdText.trim()) {
    return NextResponse.json({ error: "jdText is required" }, { status: 400 });
  }

  const trimmedJd = jdText.trim().slice(0, MAX_JD_CHARS);

  const budget = await reserveAiBudget(userData.user.id, "extract_job");
  if (!budget.ok) {
    return NextResponse.json(
      { error: budget.message, code: budget.code },
      { status: budget.status, headers: { "Retry-After": String(budget.retryAfterSec) } },
    );
  }

  let extracted: ExtractedJob;
  try {
    const generate = tracedGenerator({
      apiKey,
      feature: "extract_job",
      schema: EXTRACTED_JOB_SCHEMA,
      requestId: crypto.randomUUID(),
      sink: (trace) => after(() => recordAiCall(createServiceClient(), userData.user.id, trace)),
    });
    extracted = (await generate(
      `Extract structured fields from this job posting. Leave a field as an empty string if the posting doesn't state it — never guess.\n\n${trimmedJd}`,
    )) as ExtractedJob;
  } catch (err) {
    if (err instanceof GeminiError && err.detail) console.error("extract-job:", err.status, err.detail.slice(0, 500));
    return NextResponse.json({ error: err instanceof Error ? err.message : "Extraction request failed" }, { status: 502 });
  }

  return NextResponse.json({ extracted });
}
