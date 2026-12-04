firm br# 01 — Existing Design Audit (Premium Collections frontend)

Audited against the working tree: React 19 + TypeScript + Vite + Tailwind CSS v4 (`@import "tailwindcss"` with an `@theme inline` block — there is **no** `tailwind.config.js`; tokens live in `src/styles/index.css`) + Lucide React.

This is an audit of what exists today, not a rebuild plan. The application is structurally sound; the issues below are consistency, coverage and polish gaps.

---

## 1. What already exists and is worth keeping

### 1.1 Design-token foundation (good, extend don't replace)

`src/styles/index.css` already defines:

| Existing token | Value |
| --- | --- |
| `--dl-charcoal` | `#171717` |
| `--dl-white` | `#ffffff` |
| `--dl-soft-grey` | `#f5f5f4` |
| `--dl-canvas` | `#fafaf9` |
| `--dl-border` | `#e7e5e4` |
| `--dl-muted-text` | `#737373` |
| `--dl-secondary-text` | `#525252` |
| `--dl-success` / surface | `#15803d` / `#f0fdf4` |
| `--dl-warning` / surface | `#b45309` / `#fffbeb` |
| `--dl-error` / surface | `#b91c1c` / `#fef2f2` |
| `--radius-control` | `0.75rem` (12px) |
| `--radius-card` | `1rem` (16px) |
| `--radius-pill` | `9999px` |
| `--shadow-soft` | `0 1px 2px rgb(23 23 23 / 4%), 0 12px 32px rgb(23 23 23 / 4%)` |
| `--ease-standard` | `cubic-bezier(0.2, 0.8, 0.2, 1)` |
| `--duration-fast` | `160ms` |
| Breakpoints | `sm 30rem`, `md 48rem`, `lg 64rem` |
| Fonts | Manrope (headings), Inter (body) via Google Fonts preconnect in `index.html` |
| Focus | Global `:focus-visible { outline: 2px solid charcoal; offset 3px }` |
| Reduced motion | Global `prefers-reduced-motion` kill-switch |

These map to the approved "Modern Premium + Neutral" direction. **Keep them.** Gaps: no spacing scale overrides (Tailwind's default 4px base is used, good), no hover/active/disabled/focus tokens, no info-blue, no overlay tokens, no elevation ladder beyond one shadow.

### 1.2 Reusable components in `src/components/ui/`

Only **four** exist: `Button` (primary / secondary / subtle), `Input` (label + hint + error with correct `aria-describedby`/`aria-invalid`/`role="alert"` wiring), `Card` (comfortable/compact padding), `Badge` (neutral/success/warning/error pill). All are well-written and consistent.

- Button: `min-h-11` (44px), `rounded-control`, `gap-2`, focus-visible ring `charcoal/20` offset 2, `disabled:opacity-50`. Good baseline.
- Input: `min-h-11`, labelled, hint/error slots. Good baseline.
- Card: `rounded-card border-border bg-white p-5 sm:p-6`. Good baseline.
- Badge: `min-h-7 rounded-pill px-2.5 text-xs`. Good baseline.

### 1.3 Accessibility habits already present

- Real `<label htmlFor>`, `sr-only` labels for the live comment input, `aria-live` regions on comments (`role="log"`) and status messages (`role="status"`, `role="alert"`).
- `aria-current="page"` on dashboard nav, `aria-expanded`/`aria-controls` on panels and popovers, `aria-label` on all icon-only buttons.
- Safe-area handling via `env(safe-area-inset-bottom)` in the comments overlay; visual-viewport handling for keyboards (`useVisualViewport`).
- Reduced-motion variants on every custom animation.
- Service-worker update gating that never interrupts a live session or an unsaved name edit.

### 1.4 Responsive/mobile-first habits

- Mobile-first Tailwind ordering throughout (`px-4 sm:px-6 lg:px-8` patterns).
- `100svh` units instead of `100vh` for live-room shells.
- Business dashboard uses `max-w-7xl`, developer dashboard uses a `14rem` sidebar at `lg`.

---

## 2. Inconsistencies and gaps (the actual work)

### 2.1 Unowned colour escapes

The neutral system leaks in several places (all in application files, not tokens):

| Location | Escape |
| --- | --- |
| `LiveStudioWorkspace.tsx` header pill | `bg-red-500/20 text-red-100` for LIVE |
| `LiveStudioWorkspace.tsx` panel surface | hardcoded `bg-[#202020]` |
| Error banners in studio panels | `text-red-100`, `bg-red-950/90` |
| `CustomerCommentsPanel.tsx` errors | `text-red-100`, `text-rose-200` |
| `LiveAudiencePanel.tsx` heart | `text-rose-300` |
| `index.css` spinner | hardcoded `#dededb`, `#777777` |
| `index.css` developer feedback | `#ffaaa1`, `#c9ef81`, `#b8e65c` (green accent only on the developer login) |
| `index.html` | `theme-color #E9B81E` (yellow) — contradicts the neutral direction used by every screen except the PWA install gate |
| `InstallationGate.tsx` | `bg-[#E9B81E]` full-screen yellow |

The red LIVE pill is a legitimate semantic use (live = red is a well-established convention), but it should be a token (`--dl-live-red`) rather than Tailwind's arbitrary `red-500/20`. The yellow install gate is a one-off brand splash and should stay out of the product surface tokens.

### 2.2 Missing component primitives

Features are hand-rolled per screen instead of using shared primitives:

- **No Modal/Dialog** — `CustomerLiveRoom`, `CustomerPushNotifications`, `LiveStudioWorkspace` panels and `LiveAudiencePanel` each hand-build floating panels with different radius/blur/shadow/padding/backdrop treatments.
- **No Toast** — every screen does its own inline `role="status"`/`role="alert"` paragraph with slightly different classes (`bg-error-surface px-3 py-2` vs `text-error` vs `text-red-100` vs `text-red-950/90`).
- **No Select / Textarea / Checkbox primitives** — the claims panel builds raw `select`/`textarea` with its own dark styles; the push-test checkbox is unstyled raw.
- **No Tabs** — DeveloperLiveMonitor builds its own 6-up tab grid; dashboard navigation builds its own nav buttons; both differ in height, radius and treatment.
- **No Table** — claims and comment lists are bespoke `<ul>`s (fine), but the developer health grid is a raw `<dl>` of 20+ items with inconsistent labelling.
- **No EmptyState** — `DashboardWorkspaces` and `DashboardOverview` duplicate an identical icon-in-grey-circle empty-state block three times with the same classes.
- **No Avatar** — comment initials (`size-8 rounded-full bg-white/15`) are inline.
- **No Tooltip** — icon buttons use native `title` only.

### 2.3 Component-level inconsistencies

- **Icon-only button sizes vary**: `size-8`, `size-9`, `size-10`, `size-11` all appear as tappable icon buttons; some at `min-h-9`/`min-h-10`. 44px minimum is violated by `size-9` (36px) and `size-8` (32px) close buttons.
- **Focus rings are re-typed inline everywhere** (`focus-visible:ring-2 focus-visible:ring-charcoal/20` vs `ring-white/40` vs `ring-white/70`) — this belongs in tokens/utilities.
- **Status pills**: at least six visually different "LIVE/OFFLINE/Checking" treatments (`Badge`, `rounded-pill bg-white/10`, `bg-red-500/20`, `bg-white/15 text-white`, `bg-success-surface`, `bg-charcoal/15 backdrop-blur`).
- **Two icon sets coexist**: `LoaderCircle` used as the only spinner in app screens, but `index.css` has a bespoke border-spinner (`customer-startup-spinner`). Both should converge.
- **Dark-surface treatments differ per screen**: studio panel `bg-[#202020]` with `border-white/10`; customer popover `bg-charcoal/95 backdrop-blur`; push settings `bg-charcoal/95 backdrop-blur-md`; audience popover has no surface at all (text-shadow on video). One dark-overlay surface spec is needed.
- **Developer login screen** uses an entirely different visual language (dark green #0b0f0d + #b8e65c accent + heavy glow) that is not derivable from tokens. Decide: keep as a distinct "security gate" theme with its own documented tokens, or align it to charcoal. This document assumes keep, documented as an isolated theme.
- **Button loading text varies**: "Saving shared connection…", "Saving…", "Signing in…", "Checking…", "Sending test…" — all fine as copy, but the spinner+text pattern is repeated inline.

### 2.4 Density and hierarchy issues

- Developer "System health" card renders ~22 `HealthValue` chips with no grouping — should be grouped (Backend / Database / Realtime / Push) into labelled sections.
- `DashboardWorkspaces.tsx` (the preview workspace) is stale/parallel to the real `LiveStudioWorkspace.tsx` — `BusinessDashboard` renders only `LiveStudioWorkspace`; `DashboardWorkspaces` and `DashboardOverview` are partially orphaned. Visual unification should target the live surfaces (`LiveStudioWorkspace`, `CustomerLiveRoom`, `DeveloperDashboard`, `DeveloperLiveMonitor`, login screens).
- Long explanatory paragraphs appear under many headings ("The video and customer comments stay together in this workspace." etc.). The microcopy doc (06) addresses this.

### 2.5 Motion

- Only two tokens (`--duration-fast: 160ms`, `--ease-standard`). Real durations in use: 260ms enter, 240ms exit, 500ms hover-scale, 850ms spinner rotation, 36s orbit. These should be tokenized (04/02 docs).

### 2.6 Touch-target summary

| Violation | Where |
| --- | --- |
| `size-8` (32px) close buttons | `CustomerPushNotifications`, `LiveAudiencePanel` |
| `size-9` (36px) close button | `LiveStudioWorkspace` studio panel |
| `min-h-9`/`min-h-10` selects/inputs | claims panel (dark inputs at 36–40px) |
| Everything else | ≥44px — compliant |

WCAG 2.2 target size requires ≥24×24 CSS px minimum with adequate spacing; iOS HIG requires 44pt. The project aims for 44px, so 32/36px controls are below the app's own standard even when they pass WCAG.

---

## 3. Verdict

**Strengths:** real token foundation; 4 solid primitives; excellent aria discipline; mobile-first layout; correct reduced-motion handling; honest empty/error states that never fake data.

**Weaknesses:** primitive coverage gap (Modal, Toast, Select, Textarea, Tabs, Table, EmptyState, Avatar, Tooltip); colour escapes off-token; status-pill and dark-surface fragmentation; focus-ring duplication; sub-44px controls in secondary surfaces; health-card density; per-screen bespoke motion.

The remaining documents define the tokens, specs and copy rules that close exactly these gaps without redesigning any flow.
