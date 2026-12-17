"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { AuthScreen } from "@/components/features/auth/AuthHeading";
import { formatCode, looksLikeCode, normalizeCode, PENDING_CODE_KEY, readRedeem, REDEEM_MESSAGE } from "@/lib/invites/code";

/** The step between signing up and using the app: enter the code a friend sent. */
export function InviteForm({ email, initialCode }: { email: string | null; initialCode: string | null }) {
  const router = useRouter();
  const [code, setCode] = useState(initialCode && looksLikeCode(initialCode) ? formatCode(initialCode) : "");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const busy = useRef(false);

  async function redeem(raw: string) {
    if (busy.current) return;
    if (!looksLikeCode(raw)) {
      setError("Enter the 8-character code from your invite.");
      return;
    }
    busy.current = true;
    setCode(formatCode(raw));
    setError(null);
    setLoading(true);
    const { data, error: rpcError } = await getSupabaseBrowserClient().rpc("redeem_invite_code", { p_code: normalizeCode(raw) });
    const result = readRedeem(rpcError ? null : data);
    if (result.ok) {
      try {
        localStorage.removeItem(PENDING_CODE_KEY);
      } catch {}
      router.replace("/today");
      router.refresh();
      return;
    }
    // A code that failed should not be tried again on the next visit.
    if (result.reason === "invalid") {
      try {
        localStorage.removeItem(PENDING_CODE_KEY);
      } catch {}
    }
    setError(REDEEM_MESSAGE[result.reason]);
    setLoading(false);
    busy.current = false;
  }

  // A code that came with the sign-up link (or the address) is tried once, so the person doesn't retype it.
  useEffect(() => {
    let pending = initialCode;
    if (!pending) {
      try {
        pending = localStorage.getItem(PENDING_CODE_KEY);
      } catch {}
    }
    const toTry = pending && looksLikeCode(pending) ? pending : null;
    if (toTry) void Promise.resolve().then(() => redeem(toTry));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function logOut() {
    await getSupabaseBrowserClient().auth.signOut();
    router.push("/login");
    router.refresh();
  }

  return (
    <AuthScreen title="One more step" subtitle="Strideward is invite-only for now. Enter the code a friend sent you.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void redeem(code);
        }}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="invite-code">Invite code</Label>
          <Input
            id="invite-code"
            value={code}
            onChange={(e) => {
              setCode(e.target.value);
              setError(null);
            }}
            placeholder="ABCD-EFGH"
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            maxLength={16}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? "invite-error" : undefined}
            className="font-mono uppercase tracking-[0.12em] placeholder:normal-case"
          />
          {error && (
            <p id="invite-error" role="alert" className="text-sm text-danger-text">
              {error}
            </p>
          )}
        </div>
        <Button type="submit" disabled={loading} className="w-full bg-foreground text-background hover:bg-foreground/90">
          {loading ? "Checking…" : "Activate account"}
        </Button>
      </form>
      <p className="text-center text-xs text-muted-foreground">
        {email ? `Signed in as ${email} · ` : ""}
        <button type="button" onClick={logOut} className="rounded-sm underline underline-offset-4 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
          Log out
        </button>
      </p>
    </AuthScreen>
  );
}
