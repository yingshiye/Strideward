import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadLocalEnv } from "./env";

/**
 * Provisions a throwaway local test user via the Supabase signup endpoint
 * (local stack auto-confirms email when confirmations are disabled). Writes
 * the credentials to e2e/.auth-user.json (gitignored) for the specs and
 * teardown. Fails closed on a non-local Supabase URL.
 */
export default async function globalSetup() {
  const env = loadLocalEnv();
  const email = `e2e-${Date.now()}@example.com`;
  const password = "e2e-Password-123!";

  const res = await fetch(`${env.url}/auth/v1/signup`, {
    method: "POST",
    headers: { apikey: env.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(`e2e: signup failed (${res.status}): ${await res.text()}`);
  }
  const body = (await res.json()) as { user?: { id?: string } };
  const userId = body.user?.id ?? null;

  // The app is invite-only: a new account sees nothing until it is activated. Activate the throwaway user with the
  // service role (local only, see loadLocalEnv). Without that key the specs would stop at the invite screen.
  if (userId && env.serviceRoleKey) {
    const act = await fetch(`${env.url}/rest/v1/account_activation`, {
      method: "POST",
      headers: { apikey: env.serviceRoleKey, Authorization: `Bearer ${env.serviceRoleKey}`, "Content-Type": "application/json", Prefer: "return=minimal" },
      body: JSON.stringify({ user_id: userId }),
    });
    if (!act.ok) throw new Error(`e2e: could not activate the test user (${act.status}): ${await act.text()}`);
  } else {
    console.warn("e2e: SUPABASE_SERVICE_ROLE_KEY is not set, so the test user is not activated and specs will stop at /invite.");
  }

  writeFileSync(join(process.cwd(), "e2e", ".auth-user.json"), JSON.stringify({ email, password, userId }, null, 2));
  console.log(`e2e: created local test user ${email}`);
}
