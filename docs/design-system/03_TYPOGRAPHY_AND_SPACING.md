# 03 — Typography and Spacing Standards

Companion to 02. This file is the applied rulebook: exactly how type and space are composed on real screens. No new tokens are introduced here — only usage rules.

Sources:

- Apple HIG Typography (Dynamic Type, hierarchy): https://developer.apple.com/design/human-interface-guidelines/typography
- Material Design 3 Type scale: https://m3.material.io/styles/typography/type-scale-tokens
- Stripe style (Inter, restrained weights): https://stripe.com/blog/accessible-color-systems and https://docs.stripe.com (UI conventions)
- WCAG 1.4.4 Resize text / 1.4.12 text spacing: https://www.w3.org/TR/WCAG22/#resize-text

---

## 1. Type in context (screen-by-screen)

### Welcome screen (`CustomerWelcomeScreen`)

| Element                        | Token                                                     | Notes                                   |
| ------------------------------ | --------------------------------------------------------- | --------------------------------------- |
| Brand mark "PREMIUM COLLECTIONS" | heading-4 (14/20) weight 700, tracking +0.16em, uppercase | existing pattern                        |
| h1 "Live Shopping, Made Easy." | display (40/44 → 48 on ≥lg) weight 600, tracking −0.025em | second line `text-secondary` (existing) |
| Card heading                   | none — the form's own labels carry hierarchy              |                                         |

### Auth screens (business login, developer login)

| Element                                             | Token                             |
| --------------------------------------------------- | --------------------------------- |
| Eyebrow ("Business access", "PRIVATE ADMIN PORTAL") | overline (11/16, 600, +0.14em)    |
| h1 ("Welcome back")                                 | heading-1 (30/36)                 |
| Intro sentence                                      | body-lg (16/28), `text-secondary` |
| Labels                                              | label (14/20, 500)                |
| Helper/footer note                                  | caption (12/20), `text-muted`     |

### Dashboards (business + developer)

| Element               | Token                                              |
| --------------------- | -------------------------------------------------- |
| Eyebrow ("Developer") | overline                                           |
| Page h1               | heading-1 (30/36 ≥sm; heading-2 (20/28) on mobile) |
| Card title (h2)       | heading-3 (16/24)                                  |
| Card subtitle         | body (14/24) `text-secondary`                      |
| Data labels (dt)      | caption `text-muted`                               |
| Data values (dd)      | body 500 `tabular-nums`                            |

### Live surfaces (customer room, studio)

| Element         | Token                 |
| --------------- | --------------------- |
| Overlay titles  | heading-4 (14/20) 600 |
| Comment author  | body 600 white        |
| Comment message | body 400 `white/90`   |
| Timestamps      | caption `white/60`    |
| Status pills    | overline (uppercase)  |

### Rules

1. **One h1 per screen.** Video screens use `sr-only` h1 for the broadcast title (existing pattern in `LiveVideoPlaceholder`) — keep.
2. **No bold body text** below heading level except data values and comment authors.
3. Titles are sentence case, never ALL CAPS except the brand mark and overline eyebrows.
4. Long paragraphs: max 3 lines on mobile; anything longer is split or reduced to a caption.
5. Tabular numerals for any changing number (viewer counts, claim counts, durations, record counts).
6. Text must remain readable at 200% zoom and when user styles adjust `line-height`/`letter-spacing` per WCAG 1.4.12 — no fixed heights on text containers; use `min-h`, never `h`, around text blocks.

## 2. Vertical rhythm

Page-level stack (mobile):

```
16px  page top padding
h1
16px
intro paragraph
24px
section 1
24px
section 2
32px  page bottom padding (+ safe-area)
```

Card-level stack: 20px padding (mobile) / 24px (≥sm); title → subtitle gap 4px; subtitle → first content block 16px; content blocks 16px apart; footer note separated by a 1px border + 16px top padding (existing `border-t pt-4` pattern).

Form stack: 16px between fields; error/hint appear 4px under the control and never shift layout (reserve via `min-h` on the message row when errors are the only content).

List rhythm (comments, claims): 12px between items; inside an item 4px between meta rows, 2px between meta and message.

## 3. Spacing law

- All spacing is a multiple of 4px. No arbitrary `p-[18px]`-style values in new code.
- Gap tokens by relationship:
  - Icon ↔ its label: **8px** (`gap-2`) — universal.
  - Field ↔ its label: **4px** visual (`gap-2` grid includes label line-height, do not change the existing `grid gap-2` Input composition).
  - Related controls (e.g. input + button row): **8–12px**.
  - Card → card: **12px** in dense grids (`gap-3`), **24px** between major sections (`gap-6`).
- Page gutters: 16px mobile / 32px ≥sm (existing `px-4 sm:px-8`).
- Video overlay gutters: 12px (`px-3 sm:px-4`) with `env(safe-area-inset-bottom)` bottom padding (existing).

## 4. Legacy size fixes (migration notes)

These existing values violate the minimum-size rule and must be raised when touched:

| Current                                  | Where                             | Becomes                                                              |
| ---------------------------------------- | --------------------------------- | -------------------------------------------------------------------- |
| `text-[0.65rem]` / `text-[0.6rem]` pills | studio header badges              | `text-xs` (12px)                                                     |
| `text-[0.7rem]`                          | comments helper line              | `text-xs`                                                            |
| `text-[0.57rem]`–`text-[0.48rem]`        | developer-login footer/brand copy | minimum `text-xs` (12px) — abbreviate copy instead of shrinking type |
| `text-[0.65rem]` status history          | claims panel                      | `text-xs`                                                            |

## 5. Line-height law

- Headings: 1.1–1.25 (Manrope, tight tracking already applied).
- Body: 1.7 for long paragraphs (`leading-6` at 14px ≈ 1.71), 1.4–1.5 for UI labels.
- Captions: 20px line-height at 12px size (`leading-5`), matching current usage.

## 6. Icon-to-text alignment

- Icon sizes pair with type: 16px icon ↔ caption/label text; 17–18px ↔ body; 19–20px ↔ heading-3.
- Icons sit on the text baseline: use `inline-flex items-center` with no extra margin; where an icon leads a two-line block, wrap it in `mt-0.5 shrink-0` (existing pattern).
- Stroke width: default Lucide `2` for icons ≥18px next to text; `1.8` allowed for 16px contextual icons. Never mix `1.2`/`2.5`.
