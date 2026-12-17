"use client";

import { useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { Turnstile, TURNSTILE_SITE_KEY } from "@/components/features/auth/Turnstile";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";

export function ForgotPasswordForm() {
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaRound, setCaptchaRound] = useState(0);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (TURNSTILE_SITE_KEY && !captcha) {
      setError("Please wait for the security check to finish, then try again.");
      return;
    }
    setLoading(true);

    const supabase = getSupabaseBrowserClient();
    const { error } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/reset-password`,
      captchaToken: captcha ?? undefined,
    });
    setCaptchaRound((n) => n + 1);

    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      setDone(true);
    }
  }

  if (done) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        If an account exists for {email}, we&apos;ve sent a link to reset your
        password.
      </p>
    );
  }

  return (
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
      <Turnstile onToken={setCaptcha} resetKey={captchaRound} />
      {error && (
        <p role="alert" className="text-sm text-danger-text">{error}</p>
      )}
      <Button
        type="submit"
        disabled={loading}
        className="mt-1.5 w-full bg-foreground text-background hover:bg-foreground/90"
      >
        {loading ? "Sending…" : "Send reset link"}
      </Button>
    </form>
  );
}
