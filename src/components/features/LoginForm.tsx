"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { GoogleIcon } from "@/components/ui/google-icon";
import { Turnstile, TURNSTILE_SITE_KEY } from "@/components/features/auth/Turnstile";
import { AuthDivider } from "@/components/features/auth/AuthDivider";
import { AuthScreen } from "@/components/features/auth/AuthHeading";

export function LoginForm() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaRound, setCaptchaRound] = useState(0);
  const router = useRouter();
  const searchParams = useSearchParams();
  const resetSuccess = searchParams.get("reset") === "success";

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (TURNSTILE_SITE_KEY && !captcha) {
      setError("Please wait for the security check to finish, then try again.");
      return;
    }
    setLoading(true);

    const supabase = getSupabaseBrowserClient();
    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
      options: captcha ? { captchaToken: captcha } : undefined,
    });
    setCaptchaRound((n) => n + 1);

    if (error) {
      setError(error.message);
      setLoading(false);
    } else {
      router.push("/today");
      router.refresh();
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

  return (
    <AuthScreen
      title="Welcome back"
      subtitle="One step closer than last week."
    >
      {resetSuccess && (
        <p className="text-center text-sm text-success-text">
          Your password has been updated. Log in with your new password.
        </p>
      )}
      <Button
        type="button"
        variant="outline"
        className="w-full gap-2.5 border-input bg-card dark:bg-input/30"
        onClick={handleGoogleSignIn}
        disabled={googleLoading}
      >
        <GoogleIcon className="size-4" />
        {googleLoading ? "Redirecting…" : "Continue with Google"}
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
          <div className="flex items-center justify-between">
            <Label htmlFor="password">Password</Label>
            <Link
              href="/forgot-password"
              className="text-xs text-muted-foreground underline hover:text-foreground"
            >
              Forgot password?
            </Link>
          </div>
          <Input
            id="password"
            type="password"
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
            autoComplete="current-password"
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
          {loading ? "Logging in…" : "Log in"}
        </Button>
      </form>
    </AuthScreen>
  );
}
