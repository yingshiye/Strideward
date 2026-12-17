"use client";

import { THEME_SCRIPT } from "@/lib/theme";

/**
 * Inline theme script for <head>. The server renders it as JavaScript, so the browser runs it
 * before first paint. If React renders it again in the browser (where it could never run), it is
 * marked as plain data, which avoids React's "script tag" console error.
 */
export function ThemeScript() {
  return (
    <script
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }}
    />
  );
}
