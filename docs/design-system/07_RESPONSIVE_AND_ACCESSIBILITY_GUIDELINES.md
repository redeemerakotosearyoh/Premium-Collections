# 07 — Responsive and Accessibility Guidelines

Sources:

- WCAG 2.2: https://www.w3.org/TR/WCAG22/ (target criterion refs inline)
- WAI-ARIA Authoring Practices: https://www.w3.org/WAI/ARIA/apg/patterns/
- Apple HIG accessibility & layouts: https://developer.apple.com/design/human-interface-guidelines/accessibility
- Material 3 applying layout: https://m3.material.io/foundations/adaptive-design/overview

---

## 1. Breakpoints & device tiers

Existing tokens (keep): `sm 480px` · `md 768px` · `lg 1024px`.

| Tier     | Devices                                                | Design posture                                                                      |
| -------- | ------------------------------------------------------ | ----------------------------------------------------------------------------------- |
| <480px   | low/mid Android (e.g. 360×640, 412×915), iPhone SE–Pro | Single column, 16px gutters, bottom sheets, stacked forms, nav as horizontal scroll |
| 480–767  | large phones, small tablets portrait                   | Same as mobile with more breathing room; 2-col card grids allowed                   |
| 768–1023 | tablets                                                | 2-col layouts, side-by-side video+panel where it fits, modal → centered dialog      |
| ≥1024    | desktop/tablet landscape                               | Developer sidebar (224px), dashboard grids 2–3 col, hover states active             |

Performance stance for low-end Android: no blur on static surfaces (`backdrop-blur` only over video, 2 instances max per screen), no >1 spinners per screen, YouTube iframe is the heavy element and is already `playsinline`.

## 2. Navigation behaviour

| Screen              | <480                                                                    | 480–767                           | ≥768                                                      |
| ------------------- | ----------------------------------------------------------------------- | --------------------------------- | --------------------------------------------------------- |
| Welcome             | 1 col: photo → card; footer links centered                              | same, 2-col ≥md splits photo/card | photo left / card right (existing lg split)               |
| Business login      | card full-width, aside hidden                                           | aside hidden                      | photo aside visible (existing `lg:flex`)                  |
| Developer dashboard | sidebar becomes horizontal scroll nav on top                            | same                              | fixed 224px sidebar (existing lg grid)                    |
| Live Monitor        | tabs 2-col grid                                                         | 3-col ≥sm                         | 6-col ≥xl (existing)                                      |
| Studio              | full-bleed video, tools rail right, settings panel as bottom sheet <480 | same                              | right-side panel 18rem (existing `studio-controls-panel`) |
| Customer room       | full-bleed video, comments overlay bottom, safe-area padded             | same                              | same (video-first always)                                 |

## 3. Forms

- Max width `max-w-lg`; inputs full width; submit full-width mobile, right-aligned ≥sm with the form field beside it where the pattern exists (`sm:grid-cols-[1fr_auto] sm:items-end`).
- Labels always visible (no placeholder-only). `autoComplete` on every auth field (existing ✔).
- Keyboard: logical tab order; Enter submits; the password reveal button sits inside the field (see 05 Input slot); error focus moves to first invalid field (existing ✔).
- Numeric fields use `inputmode` where applicable; retention days fields get `type="number" min/max`.
- iOS zoom prevention: all inputs ≥16px text — **exception**: the app uses 14px inputs, so forms must set `text-base` (16px) on the input itself on coarse pointers, or accept iOS focus zoom. Recommendation: keep 14px and accept zoom (the app is form-light); if zoom complaints arise, bump auth-form inputs to 16px.

## 4. Dialogs

- <480px: bottom sheet, slide-up 240ms, drag not required (close button suffices), max-height `calc(100svh - 48px)` scrollable.
- ≥768: centered, `radius-card`, max-height 80svh scrollable.
- Focus trap, Escape close, background inert; return focus to trigger (WAI-ARIA dialog pattern).

## 5. Tables

- <md: no tables — lists/cards with label:value pairs.
- ≥md: real tables allowed; first column sticky on horizontal scroll; never require horizontal scroll for claims/comments (they're lists).

## 6. Touch targets & spacing

- 44×44 minimum for all interactive elements (app standard; WCAG 2.2 AA minimum is 24×24 with spacing — 44 exceeds it).
- Adjacent targets ≥8px apart (reaction bar uses 6px today — bump to 8px).
- Inline text links ≥44px row height when they are primary actions (existing `min-h-10` footer links ✔; "Forgot password?" inline link may stay compact — WCAG 2.2 2.5.8 exception for inline links).

## 7. Safe areas & scrolling

- Live shells use `100svh` + `--live-viewport-offset-top` (existing); keyboards handled by `useVisualViewport`.
- Bottom overlays pad `env(safe-area-inset-bottom)` (existing ✔); notches considered on the right rail (`right-1rem` ≥ safe area in landscape).
- `overscroll-contain` on comment logs (existing ✔) to prevent pull-to-refresh stealing scroll mid-conversation.
- Momentum scrolling native; no scroll hijacking; "load older comments" triggers at top of the log (existing pattern ✔).

## 8. Keyboard & focus

- Global `:focus-visible` outline (existing) — never remove or override to `outline-none` without an equivalent ring (audit found some `focus-visible:outline-none focus-visible:ring-2` combos — the ring _is_ the visible indicator, acceptable, but ring contrast must be ≥3:1: `charcoal/20` halo + 2px charcoal outline satisfies this via the outline; on dark, `ring-white/40` + white outline).
- Modal/tab patterns implement arrow-key navigation (WAI-ARIA APG).
- No keyboard traps: YouTube iframe is the one known edge — provide a visible skip link ("Skip video") on live screens when focus lands in the iframe; Escape should return focus to the last app control.

## 9. Accessibility checklist (per feature)

1. Colour contrast: text 4.5:1 (3:1 large/UI); semantic text on tinted surfaces per 02 table.
2. `aria-label` on every icon-only control (existing ✔; keep).
3. Live regions: comments `role="log" aria-live="polite"` (existing ✔); errors `role="alert"`; successes `role="status"` — never put errors in polite regions.
4. Status conveyed by text, not colour alone (LIVE pill has text; success/error banners have text ✔).
5. `prefers-reduced-motion` honoured on every animation (existing global rule ✔; new motion must comply).
6. Text resizes to 200% without loss (no fixed-height text containers; WCAG 1.4.4).
7. Orientation: both portrait and landscape usable (video shells are layout-agnostic ✔).
8. Form fields labelled programmatically (existing ✔).
9. Landmarks: `header`, `main`, `nav[aria-label]` per screen (existing ✔).
10. Focus order matches visual order; modals trap and restore focus.
11. Screen-reader names: "Premium Collections" brand; buttons read verb-first ("End Premium Collections session" — existing ✔).
12. Non-text contrast ≥3:1 for boundaries/focus indicators where they carry meaning (WCAG 1.4.11).

## 10. Known accessibility fixes for implementation

| Issue                                                  | Where                           | Fix                                                                       |
| ------------------------------------------------------ | ------------------------------- | ------------------------------------------------------------------------- |
| 32px close buttons                                     | push settings, audience popover | `size-11` IconButton                                                      |
| 36px close button                                      | studio panel                    | `size-11`                                                                 |
| 36–40px dark inputs/selects in claims panel            | studio panel                    | 44px via Input/Select dark variants                                       |
| `text-red-100` on video (≈2.4:1 over #202020)          | studio errors                   | `#fecaca` on `dark-surface`                                               |
| `white/55` helper text on video                        | studio panel notes              | `white/70` (≥4.5:1)                                                       |
| Focus ring `ring-white/70` on `bg-charcoal/15` trigger | audience panel                  | keep white ring (≥3:1) but add the global outline on dark for consistency |
| Raw checkbox unstyled                                  | push test                       | Checkbox primitive                                                        |
| Health card `dl` of 22 values                          | developer health                | grouped sections (05) with headings per group                             |
