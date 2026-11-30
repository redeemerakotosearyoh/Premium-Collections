# 02 — Global Design Tokens

Implementation-ready values. Direction: **Modern Premium + Neutral** (Radix-style neutral greys, Stripe/Linear restraint, Material 3 semantic roles). Everything in this file is documentation only — CSS variable names and Tailwind v4 `@theme` mappings are shown for the implementing agent.

Existing tokens from `src/styles/index.css` are preserved; new tokens are additive.

Sources:

- Material Design 3 colour roles & elevation: https://m3.material.io/styles/color/roles and https://m3.material.io/styles/elevation/overview
- Radix Colors scale semantics (12 steps, neutral greys, dark-mode design): https://www.radix-ui.com/colors/docs
- Apple HIG dark mode (avoid pure black surfaces, elevated greys): https://developer.apple.com/design/human-interface-guidelines/dark-mode
- WCAG 2.2 contrast: https://www.w3.org/TR/WCAG22/#contrast-minimum and non-text contrast https://www.w3.org/TR/WCAG22/#non-text-contrast

---

## A. Colour tokens

### Core (existing — unchanged)

| Token                 | CSS var               | Hex       | Use                                       |
| --------------------- | --------------------- | --------- | ----------------------------------------- |
| `primary`             | `--dl-charcoal`       | `#171717` | Primary buttons, highest-emphasis text    |
| `white`               | `--dl-white`          | `#ffffff` | Card/surface base                         |
| `canvas`              | `--dl-canvas`         | `#fafaf9` | App background                            |
| `surface` (soft grey) | `--dl-soft-grey`      | `#f5f5f4` | Secondary fills, icon chips, inset fields |
| `border`              | `--dl-border`         | `#e7e5e4` | 1px dividers, card borders                |
| `text-muted`          | `--dl-muted-text`     | `#737373` | Captions, hints, disabled labels          |
| `text-secondary`      | `--dl-secondary-text` | `#525252` | Supporting body text                      |

### New neutral steps (additive)

| Token            | CSS var               | Hex                   | Use                                                        |
| ---------------- | --------------------- | --------------------- | ---------------------------------------------------------- |
| `surface-hover`  | `--dl-surface-hover`  | `#eeeeec`             | Hover fill on white/surface elements (Radix gray-3 analog) |
| `surface-active` | `--dl-surface-active` | `#e4e4e2`             | Pressed fill                                               |
| `disabled`       | `--dl-disabled`       | `#d4d4d3`             | Disabled fills (33% charcoal on canvas equivalent)         |
| `overlay`        | `--dl-overlay`        | `rgb(23 23 23 / 60%)` | Dialog backdrop                                            |

### Text on dark surfaces (live-room/studio)

| Token                 | CSS var                    | Value                    | Use                                                 |
| --------------------- | -------------------------- | ------------------------ | --------------------------------------------------- |
| `dark-surface`        | `--dl-dark-surface`        | `#202020`                | Panels on video (replaces hardcoded `bg-[#202020]`) |
| `dark-surface-raised` | `--dl-dark-surface-raised` | `#2a2a2a`                | Cards inside dark panels                            |
| `dark-border`         | `--dl-dark-border`         | `rgb(255 255 255 / 12%)` | Dividers on dark                                    |
| `dark-text`           | `--dl-dark-text`           | `#ffffff`                | Primary on dark                                     |
| `dark-text-secondary` | `--dl-dark-text-secondary` | `rgb(255 255 255 / 70%)` | Supporting on dark (≥4.5:1 over #171717/#202020)    |
| `dark-text-muted`     | `--dl-dark-text-muted`     | `rgb(255 255 255 / 55%)` | Captions on dark (≥3:1, decorative only)            |

### Semantic (existing + new)

| Token                | CSS var                | Hex       | Pair-on-surface           | Notes                                                                                                     |
| -------------------- | ---------------------- | --------- | ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `success`            | `--dl-success`         | `#15803d` | white / `success-surface` | AA on white (4.5+), AA on `#f0fdf4`                                                                       |
| `success-surface`    | `--dl-success-surface` | `#f0fdf4` | —                         | Tinted fills                                                                                              |
| `warning`            | `--dl-warning`         | `#b45309` | white / `warning-surface` | AA on white                                                                                               |
| `warning-surface`    | `--dl-warning-surface` | `#fffbeb` | —                         |                                                                                                           |
| `error`              | `--dl-error`           | `#b91c1c` | white / `error-surface`   | AA on white                                                                                               |
| `error-surface`      | `--dl-error-surface`   | `#fef2f2` | —                         |                                                                                                           |
| `info` (new)         | `--dl-info`            | `#1d4ed8` | white / `info-surface`    | Only for genuinely informational notices; do not use for decoration                                       |
| `info-surface` (new) | `--dl-info-surface`    | `#eff6ff` | —                         |                                                                                                           |
| `live` (new)         | `--dl-live`            | `#dc2626` | dark surfaces only        | LIVE indicator; on dark use `rgb(220 38 38 / 18%)` fill + `#fecaca` text (established pattern, tokenized) |

Semantic tokens must never be decorative. Each appearance of success/warning/error/info/live corresponds to a real state.

### Interaction states

| Token            | CSS var               | Value                 | Applied to                                                                                                                         |
| ---------------- | --------------------- | --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `focus`          | `--dl-focus`          | `#171717`             | `outline: 2px solid` global rule (existing). On dark: `#ffffff`                                                                    |
| `focus-ring`     | `--dl-focus-ring`     | `rgb(23 23 23 / 20%)` | soft ring halo (existing `ring-charcoal/20`)                                                                                       |
| `hover-primary`  | `--dl-hover-primary`  | `#3f3f3f`             | primary button hover (charcoal → lighter, MD3 "hover layer" pattern)                                                               |
| `hover-surface`  | `--dl-hover-surface`  | `#f5f5f4`             | secondary button hover (= soft-grey)                                                                                               |
| `active-primary` | `--dl-active-primary` | `#262626`             | primary press                                                                                                                      |
| `disabled-bg`    | `--dl-disabled-bg`    | `#f5f5f4`             | disabled button fill                                                                                                               |
| `disabled-text`  | `--dl-disabled-text`  | `rgb(23 23 23 / 45%)` | disabled label (≈4.5:1 over disabled-bg at 3:1 rule for UI text — acceptable as disabled content is exempt from contrast minimums) |

### Contrast requirements (WCAG 2.2, https://www.w3.org/TR/WCAG22/#contrast-minimum)

- Body text: ≥4.5:1. All neutral text pairings above meet this on their documented surfaces (`#171717` on white = 17.7:1; `#525252` on white = 7.5:1; `#737373` on white = 4.7:1; `#737373` on `#fafaf9` = 4.5:1 — do **not** place muted text on `#f5f5f4` for body copy; use secondary there).
- Large text (≥18.66px bold or 24px): ≥3:1.
- Non-text (icons, borders, focus indicators): ≥3:1 against adjacent colours (`#e7e5e4` borders on white = 1.4:1 — allowed because they are decorative adjacent to strong text, but interactive component boundaries must pair with a ≥3:1 fill or rely on the focus ring; the focus ring at `charcoal` always satisfies 3:1).
- White on charcoal = 17.7:1; white on `--dl-dark-surface` = 14.9:1; `white/70` on `#202020` ≈ 8.9:1; `white/55` on `#202020` ≈ 6.5:1.

### Dark-surface behaviour

Live-room and studio screens invert the scheme: canvas becomes `--dl-charcoal` (video-first, matching Apple HIG guidance that dark video surfaces avoid pure black chrome and use elevated greys for panels). Rule: **panel chrome on video uses `--dl-dark-surface` (#202020), never pure black**, so comments/panels remain readable over a black video. Inputs on dark use `#171717` fill with `dark-border`.

---

## B. Typography tokens

Families (existing, unchanged): headings **Manrope**, body/UI **Inter**. Loaded via Google Fonts in `index.html` (weights 400/500/600/700 for both).

| Token          | Value                               |
| -------------- | ----------------------------------- |
| `font-heading` | `"Manrope", "Segoe UI", sans-serif` |
| `font-sans`    | `"Inter", "Segoe UI", sans-serif`   |

### Scale (Tailwind-ready)

| Token       | Size / line-height | Weight  | Tracking | Tailwind class               | Use                                              |
| ----------- | ------------------ | ------- | -------- | ---------------------------- | ------------------------------------------------ |
| `display`   | 40/44 (2.5rem)     | 600     | −0.025em | `text-4xl`                   | Welcome screen h1                                |
| `heading-1` | 30/36 (1.875rem)   | 600     | −0.02em  | `text-3xl`                   | Page h1 (auth, dashboards)                       |
| `heading-2` | 20/28 (1.25rem)    | 600     | −0.015em | `text-xl`                    | Page h1 on mobile, panel h2                      |
| `heading-3` | 16/24 (1rem)       | 600     | −0.01em  | `text-base`                  | Card/section titles                              |
| `heading-4` | 14/20 (0.875rem)   | 600     | −0.01em  | `text-sm`                    | Overlay titles, panel headings                   |
| `body`      | 14/24 (0.875rem)   | 400–500 | 0        | `text-sm`                    | Default UI text, buttons, inputs                 |
| `body-lg`   | 16/28 (1rem)       | 400     | 0        | `text-base`                  | Long-form welcome copy                           |
| `label`     | 14/20              | 500     | 0        | `text-sm font-medium`        | Input labels, nav items                          |
| `caption`   | 12/20 (0.75rem)    | 400     | 0        | `text-xs`                    | Hints, helper text, timestamps                   |
| `overline`  | 11/16 (0.6875rem)  | 600     | +0.14em  | `text-[0.6875rem] uppercase` | Section eyebrows (`uppercase tracking-[0.14em]`) |
| `button`    | 14/20              | 500–600 | 0        | `text-sm font-medium`        | All buttons                                      |
| `numeric`   | tabular            | 600     | 0        | `tabular-nums`               | Viewer counts, record counts, durations          |

Rules:

- Heading family (Manrope) applies only to h1–h4 and the brand mark. Everything else is Inter.
- Minimum body size anywhere in the app: 12px (captions). Nothing smaller (the current `0.57rem`–`0.48rem` developer-login footer text should be raised to 12px).
- Line length: max 70ch for paragraphs.
- Numeric counters (viewers, likes, counts of records) always use `font-variant-numeric: tabular-nums` to prevent jitter.

---

## C. Spacing tokens

Base: Tailwind default `--spacing: 0.25rem` (4px) — preserved. Allowed steps only:

`4, 8, 12, 16, 20, 24, 32, 40, 48, 64, 80, 96` px (`p-1…p-24` at 4px multiples).

Component spacing rules:

- Card padding: 20px mobile / 24px ≥sm (matches existing `p-5 sm:p-6`).
- Inline gaps: 8px (icon↔label in buttons/inputs), 12px (related groups), 16px (card sections), 24px (between cards), 32px (page sections).
- Form field vertical rhythm: 16px between fields, 4px between label and control (existing `grid gap-2`).
- Never use odd values (5, 7, 9…) except where already shipped (`px-2.5` badges = 10px is grandfathered into Badge spec).

---

## D. Layout tokens

| Token                             | Value                                                               | Notes                        |
| --------------------------------- | ------------------------------------------------------------------- | ---------------------------- |
| Content width, marketing/welcome  | `max-w-7xl` (80rem)                                                 | existing                     |
| Content width, dashboards         | `max-w-7xl`                                                         | existing                     |
| Content width, forms/login        | `max-w-lg` (32rem) card within `max-w-5xl` split layout             | existing                     |
| Content width, video preview card | `max-w-2xl` (36rem)                                                 | existing `max-w-[36rem]`     |
| Page gutter (mobile)              | 16px (`px-4`)                                                       |                              |
| Page gutter (≥sm)                 | 32px (`px-8`)                                                       |                              |
| Header height                     | 64px (`min-h-16`) standard; 56px (`min-h-14`) inside video overlays |                              |
| Sidebar width                     | 224px (`14rem`), visible ≥`lg` only                                 | existing developer dashboard |
| Sidebar → mobile                  | horizontal scroll nav or stacked nav, 44px rows                     |                              |
| Bottom nav (customer)             | n/a — customer room is full-bleed video, no nav bar                 |                              |
| Breakpoints                       | `sm 480px` / `md 768px` / `lg 1024px` (existing 30/48/64rem)        | keep                         |
| Modal widths                      | sm 20rem · md 24rem · lg 32rem · full-bleed sheet <480px            | see 05                       |
| Form width                        | `max-w-lg` (32rem)                                                  |                              |
| Video aspect                      | 16:9 everywhere (`aspect-video`)                                    |                              |

---

## E. Shape and elevation

| Token             | Value                                                                           | Use                                                    |
| ----------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `radius-control`  | 12px (`0.75rem`)                                                                | Buttons, inputs, selects, small chips                  |
| `radius-card`     | 16px (`1rem`)                                                                   | Cards, dialogs, panels                                 |
| `radius-pill`     | 9999px                                                                          | Badges, status pills, avatars                          |
| `radius-sm` (new) | 8px (`0.5rem`)                                                                  | Inline code, tiny chips, inner elements on dark panels |
| Border thickness  | 1px everywhere (`border`), 2px only on the comment Send button's white emphasis |                                                        |
| Card border       | `1px solid #e7e5e4` on white                                                    |                                                        |

Elevation ladder (Material-3-informed, tuned down for a neutral premium look):

| Token                  | Value                                                                     | Use                     |
| ---------------------- | ------------------------------------------------------------------------- | ----------------------- |
| `shadow-soft`          | `0 1px 2px rgb(23 23 23 / 4%), 0 12px 32px rgb(23 23 23 / 4%)` (existing) | Resting cards, popovers |
| `shadow-raised` (new)  | `0 2px 4px rgb(23 23 23 / 6%), 0 16px 40px rgb(23 23 23 / 8%)`            | Modals, drag handles    |
| `shadow-overlay` (new) | `0 24px 64px rgb(0 0 0 / 24%)`                                            | Dialogs over dark video |

Card treatment: white fill + 1px border + `shadow-soft`; **no** border-radius inside border radius stacking beyond one level. Dialog surface: white on light screens, `#202020` + `dark-border` on video overlays, always `radius-card`, `backdrop-blur` permitted on video overlays only.

Floating controls (studio tools rail, reaction bar): `rounded-card` container, `rgb(255 255 255 / 6%)` fill, `dark-border`, `shadow-soft` — exactly the existing pattern, tokenized.

---

## F. Motion tokens

| Token              | Value                                                          | Use                                     |
| ------------------ | -------------------------------------------------------------- | --------------------------------------- |
| `duration-instant` | 80ms                                                           | Press feedback, ripple-free state swaps |
| `duration-fast`    | 160ms (existing)                                               | Hover, focus, colour transitions        |
| `duration-normal`  | 240ms                                                          | Exits, small size/position changes      |
| `duration-slow`    | 260ms (existing enter) — round to 260ms token `duration-enter` | Screen/content entry                    |
| `duration-spin`    | 850ms                                                          | Spinner rotation (existing)             |
| `ease-standard`    | `cubic-bezier(0.2, 0.8, 0.2, 1)` (existing)                    | Default                                 |
| `ease-exit`        | `cubic-bezier(0.4, 0, 1, 1)`                                   | Exits                                   |
| `ease-spring`      | `cubic-bezier(0.34, 1.3, 0.64, 1)`                             | Small spring (icon nudges only)         |

Entry/exit conventions (matching existing `customer-interface-enter`/`customer-loader-exit`):

- Entry: opacity 0→1 + `translateY(8px)`→0, `duration-enter`, `ease-standard`.
- Exit: opacity →0, `duration-normal`, `ease-exit`.
- Hover press: `translateY(-1px)` on primary buttons only; press state `translateY(0)` + `active` fill.
- Loading: spin `duration-spin linear infinite`; skeletons use a 1.4s opacity pulse (new token `duration-pulse: 1400ms`).

**Reduced motion:** the existing global `prefers-reduced-motion` kill-switch stays. Any new animation must either be opacity-only or explicitly disabled under `motion-reduce:`. Spinners are exempt (meaningful loading indicator) but may be swapped for a pulsing dot under reduced motion.

---

## Tailwind mapping (documentation only)

Existing `@theme inline` block plus additions:

```css
@theme inline {
  /* existing … */
  --color-surface-hover: var(--dl-surface-hover);
  --color-surface-active: var(--dl-surface-active);
  --color-disabled: var(--dl-disabled);
  --color-overlay: var(--dl-overlay);
  --color-dark-surface: var(--dl-dark-surface);
  --color-dark-surface-raised: var(--dl-dark-surface-raised);
  --color-dark-border: var(--dl-dark-border);
  --color-info: var(--dl-info);
  --color-info-surface: var(--dl-info-surface);
  --color-live: var(--dl-live);

  --radius-sm: 0.5rem;
  --shadow-raised: 0 2px 4px rgb(23 23 23 / 6%), 0 16px 40px rgb(23 23 23 / 8%);
  --shadow-overlay: 0 24px 64px rgb(0 0 0 / 24%);

  --ease-exit: cubic-bezier(0.4, 0, 1, 1);
  --duration-instant: 80ms;
  --duration-normal: 240ms;
  --duration-enter: 260ms;
  --duration-pulse: 1400ms;
}
```
