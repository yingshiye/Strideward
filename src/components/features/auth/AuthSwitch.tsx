"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** The top-corner link between logging in and creating an account. */
export function AuthSwitch() {
  const pathname = usePathname();
  // The invite step is for people who are already signed in, so there is nothing to switch to.
  if (pathname === "/invite") return null;
  const onLogin = pathname === "/login";
  return (
    <p className="text-right text-[13px] text-muted-foreground">
      {onLogin ? "New here?" : "Have an account?"}{" "}
      <Link
        href={onLogin ? "/signup" : "/login"}
        className="rounded-sm font-semibold text-primary underline-offset-4 hover:underline"
      >
        {onLogin ? "Create an account" : "Log in"}
      </Link>
    </p>
  );
}
