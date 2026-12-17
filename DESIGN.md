# Strideward design language

## Product character

A focused personal workspace for managing an internship search. It should feel calm, compact, dependable, and work-oriented. The product is visual-first: state is shown with dots, bars, icons, rings, and relative time rather than paragraphs and labels.

## Foundations

- Neutral ink palette (OKLCH, one hue) with one restrained blue accent (`--accent-h` in `src/app/globals.css`).
- All colors come from design tokens (`bg-success`, `text-warning-text`, `bg-info-bg`, …). No hardcoded hex or Tailwind palette colors in the app.
- Hierarchy comes from typography, spacing, and a small number of dividers.
- 12–14px text for dense controls and supporting information; larger type only for page titles and primary metrics. Numbers use `tabular-nums`.
- Modest radii. Shadows only to clarify overlay depth.
- Light and dark themes with equivalent contrast. Body text ≥ 4.5:1, large text and UI borders ≥ 3:1.
- Motion: `transform`/`opacity` only; 150ms feedback, 250ms state change, 400ms entrance; list stagger capped at ~8 rows; `prefers-reduced-motion` respected (tokens in `globals.css`).

## Status colors

| Status | Token |
| --- | --- |
| applied | info |
| OA | primary |
| interview | warning |
| offer | success |
| rejected | danger |
| wishlist | muted |

Color is a secondary cue; the status text or an `aria-label` always carries the meaning.

## Layout

- Desktop sidebar is collapsible and persistent. On phones a bottom tab bar (Today, Applications, OA Prep, Resumes, More) replaces it; More opens the sidebar as an overlay, and Quick capture sits in the top bar.
- Sidebar order: Quick capture button, Today, "Find roles" (Applications, Watchlist), "Get ready" (OA Prep, Resumes, Resume blocks). Collapsed, headings become dividers.
- Page container: `mx-auto w-full max-w-[1440px] p-4 sm:p-6 lg:p-8`, h1 `text-xl sm:text-2xl font-semibold`.
- Dashboard order: heading → stats funnel → upcoming events beside applications per week → applications table.
- Stage counts in the funnel are the table's status filter; there is no second row of filter pills.
- Table rows show one labelled action (Add event) and a More menu for the rest.

## Visual patterns

- **Stats funnel** (dashboard): total as one large number; a single segmented bar for Applied / OA / Interview / Offer sized by count, with a four-column count legend below. Rejected stands apart on the right because it is not a forward stage.
- **Applications per week**: 8 weekly bars from real `applied_date` values; the current week uses the accent.
- **Status** in tables: four pipeline dots filled up to the current stage, in that status's color, with a short text label beneath. Rejected shows empty dots plus a red dot.
- **Dates**: the Applied column shows the actual date. Next step uses a relative chip (`in 2 days`, warning tone within 7 days) with the event title beneath; no next step is a quiet `—`.
- **Upcoming**: a 14-day strip (today highlighted, a dot on days with events) above a short list with relative-time chips.
- **Watchlist**: initials avatar, hostname instead of the full URL, a `New roles · 3d ago` chip when changed, otherwise a quiet `No changes`.
- **OA prep**: progress ring, Easy/Medium/Hard bars, a review count, and a thin progress bar in every category header.
- **Resume blocks**: type filter chips with counts (no dropdown), an icon tile per type (Entry / Education / Skills), and bullet-count dots.
- **Resume editor**: icon-only toolbar buttons with tooltips and one primary text button (Export PDF); the page-fill meter is green under 85%, amber near full, red when over target.
- Empty, loading (skeleton), and error states exist for every data region.

## Tables

- Fit the available width: `table-fixed` with explicit widths for status, date, and actions; the name column takes the rest. No horizontal scroll at desktop widths.
- Long text wraps instead of widening columns.
- The header is sticky to the viewport; the page scrolls, not a nested box.
- Narrow screens hide secondary columns (Applied, Next step) and surface them as a small meta line under the name. Action icons wrap 2×2.
- Controls must line up across rows: give variable-length content (dot counts, labels) a fixed width.
- One continuous table surface; never a separate card per row.

## Components

- Navigation has one obvious active state and quiet hover states.
- Row actions are contextual and aligned at the right edge.
- Every icon-only button has a hover tooltip with a short description.
- Every control has rest, hover, active, focus-visible, and disabled states.

## Theme

Every page, public or signed in, follows the theme saved by the sidebar toggle, or the system setting when nothing is saved (`src/lib/theme.ts`).

## Sign-in screens (`src/app/(auth)`)

One centered column on a plain surface: large headline, Google first, then email and password, with a near-black primary button. The log in / sign up switch sits in the top corner. A pale staircase with a single success dot on the top step runs along the bottom (`AuthHorizon`); it is the only decoration and appears nowhere else. The button and links on these screens say "Log in".

The invite step (`/invite`) uses the same column: headline "One more step", one code field in monospace, the near-black "Activate account" button, and a quiet "Signed in as … · Log out" line. On the sign-up screen a code from an invite link shows as a quiet success-toned chip above the Google button. Settings → Invites is one bordered surface: a row of dots (filled green per joined friend) with "n of m used" and a "New code" button, then a table of codes with a status dot, who joined, and copy-link and revoke icon buttons with tooltips.

## Marketing landing page (`src/app/page.tsx`)

Plain surfaces and the app's own tokens: headline over a rising line, the application journey chart, three small progress visuals, and a sharing panel. No glass or color blobs. All numbers there are fictional and labelled "Example data".

## Progress sharing (`/p/[token]`)

The owner picks which sections a link shows (application journey, weekly momentum, OA prep) and whether their name appears. It shows counts only. The journey chart becomes labelled bars on phones.

## Data honesty

Charts and metrics are derived from real data. No fabricated numbers, trends, or notifications. Mockups and marketing screenshots use fictional demo data, never real applications.
