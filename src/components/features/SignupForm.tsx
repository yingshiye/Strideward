"use client";

import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { GoogleIcon } from "@/components/ui/google-icon";
import { Turnstile, TURNSTILE_SITE_KEY } from "@/components/features/auth/Turnstile";
import { AuthDivider } from "@/components/features/auth/AuthDivider";
import { AuthScreen } from "@/components/features/auth/AuthHeading";
import { formatCode, looksLikeCode, normalizeCode, PENDING_CODE_KEY } from "@/lib/invites/code";

export function SignupForm({ inviteCode }: { inviteCode: string | null }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaRound, setCaptchaRound] = useState(0);
  const invite = inviteCode && looksLikeCode(inviteCode) ? formatCode(inviteCode) : null;

  // A code from the invite link is kept in this browser so the next step can use it, whichever way the person signs up.
  useEffect(() => {
    if (!inviteCode || !looksLikeCode(inviteCode)) return;
    try {
      localStorage.setItem(PENDING_CODE_KEY, normalizeCode(inviteCode));
    } catch {}
  }, [inviteCode]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (TURNSTILE_SITE_KEY && !captcha) {
      setError("Please wait for the security check to finish, then try again.");
      return;
    }
    setLoading(true);

    const supabase = getSupabaseBrowserClient();
    const { error } = await supabase.auth.signUp({ email, password, options: captcha ? { captchaToken: captcha } : undefined });
    setCaptchaRound((n) => n + 1);

    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      setDone(true);
    }
  }

  async function handleGoogleSignIn() {
    setError(null);
    setGoogleLoading(true);

    const supabase = getSupabaseBrowserClient();
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=/dashboard`,
      },
    });

    if (error) {
      setError(error.message);
      setGoogleLoading(false);
    }
  }

  if (done) {
    return (
      <AuthScreen
        title="Check your email"
        subtitle="We sent you a confirmation link."
      />
    );
  }

  return (
    <AuthScreen
      title="Create your account"
      subtitle="Free, and your applications stay private to you."
    >
      {invite && (
        <div className="flex items-center gap-2.5 rounded-xl bg-success-bg px-3.5 py-3 text-sm text-success-text">
          <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-success" />
          <span>Invite code ready</span>
          <span className="ml-auto font-mono tracking-[0.08em]">{invite}</span>
        </div>
      )}
      <Button
        type="button"
        variant="outline"
        className="w-full gap-2.5 border-input bg-card dark:bg-input/30"
        onClick={handleGoogleSignIn}
        disabled={googleLoading}
      >
        <GoogleIcon className="size-4" />
        {googleLoading ? "Redirecting…" : "Sign up with Google"}
      </Button>

      <AuthDivider />

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="email">Email</Label>
          <Input
            id="email"
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
            autoComplete="email"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <Label htmlFor="password">Password</Label>
          <Input
            id="password"
            type="password"
            placeholder="At least 6 characters"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="new-password"
            minLength={6}
          />
        </div>
        <Turnstile onToken={setCaptcha} resetKey={captchaRound} />
        {error && (
          <p role="alert" className="text-sm text-danger-text">
            {error}
          </p>
        )}
        <Button
          type="submit"
          disabled={loading}
          className="mt-1.5 w-full bg-foreground text-background hover:bg-foreground/90"
        >
          {loading ? "Creating account…" : "Create account"}
        </Button>
      </form>
    </AuthScreen>
  );
}
