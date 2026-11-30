# 05 — Reusable Component Specification

Every component below must be implemented in `src/components/ui/` (new ones) or refined in place (existing four). Specs are exact: an implementing agent should never guess a value. Where an existing component is referenced, its current behaviour is preserved and only the deltas listed.

Tokens refer to 02. Sources for principles: Material 3 components https://m3.material.io/components, Polaris components https://polaris.shopify.com/components, Radix primitives https://www.radix-ui.com/primitives/docs, Apple HIG https://developer.apple.com/design/human-interface-guidelines.

Common to every interactive component:

- Focus: visible 2px `outline: var(--dl-focus)` offset 3px (global rule), plus optional soft ring `focus-visible:ring-2 ring-charcoal/20` on light surfaces / `ring-white/40` on dark. Never remove the global outline.
- Disabled: `opacity-50` + `cursor: not-allowed` (existing global rule), disabled fill `--dl-disabled-bg`.
- Loading: reserve layout; show `LoaderCircle` 17px spinning in place of/leading the label; label switches to a gerund ("Saving…").
- Touch target: ≥44×44 for anything tappable, including icon-only and small controls (WCAG 2.2 minimum 24px, iOS 44pt — app standard is 44px).

---

## Buttons (existing `Button.tsx` — refine)

Sizes: `sm` 36px (desktop dense toolbars only) · `md` 44px default (`min-h-11`, current) · `lg` 48px (`min-h-12`) for primary one-per-screen actions. Padding `px-4`, `gap-2`, `rounded-control`, `text-sm font-medium`. Icon 17px.

| Variant                       | Resting                                                                | Hover                             | Active                   | Disabled                                         |
| ----------------------------- | ---------------------------------------------------------------------- | --------------------------------- | ------------------------ | ------------------------------------------------ |
| `primary`                     | bg `charcoal`, text white, no border                                   | bg `--dl-hover-primary` (#3f3f3f) | bg `--dl-active-primary` | bg `disabled-bg`, text `disabled-text`           |
| `secondary`                   | bg white, border `#e7e5e4`, text `primary`                             | bg `soft-grey`                    | bg `surface-active`      | bg white, border `#e7e5e4`, text `disabled-text` |
| `subtle`                      | transparent, text `secondary`                                          | bg `soft-grey`, text `primary`    | bg `surface-active`      | text `disabled-text`                             |
| `destructive` (new)           | bg `error` (#b91c1c), text white                                       | bg `#a01c1c`                      | bg `#911c1c`             | as primary                                       |
| `secondary-destructive` (new) | bg white, border `error/40`, text `error`                              | bg `error-surface`                | bg `#fee2e2`             | text `error/50`                                  |
| `on-dark` (new)               | bg white, text `charcoal` (existing inverse button in studio/customer) | bg `white/85`                     | bg `white/75`            | bg `white/50`, text `charcoal/70`                |

Existing usages of inline button styling (`bg-white text-charcoal hover:bg-white/85`, `border-white/20 bg-white/10`) map to `on-dark` and `secondary-on-dark` variants instead of per-file classes.

Loading: `aria-busy`, spinner replaces a leading icon, keep width stable (`min-w` on submit buttons).

## Icon button (new `IconButton.tsx`)

44×44 (`size-11`), `rounded-control`, transparent, icon 18–20px. Variants: `light` (text `secondary`, hover bg `soft-grey`) and `dark` (text `white/70`, hover bg `white/10 hover:text-white`). Required `aria-label`; optional `title`. Used for close buttons, sign-out, notification toggle, studio rail (rail buttons may visually render `size-11` inside the rail container as today).

## Text inputs (existing `Input.tsx` — keep; add slots)

Keep composition (label, hint, error, aria wiring). Deltas:

- Error border: `border-error` + `focus-visible:border-error` when invalid (currently only text turns red).
- Trailing slot (for Eye/EyeOff, clear buttons): flex row wrapper, input keeps `pr-11`, icon button 44×44 positioned `right-1 top-1/2 -translate-y-1/2` (fixes the current `top-[2.15rem]` magic number in the business login).
- Dark variant (`onDark` prop): bg `#171717`, border `dark-border`, text white, placeholder `white/40`, focus border `white` + `ring-white/40` — replaces the claims-panel and studio textarea inline styles.
- Sizes: md 44px default, lg 48px (`min-h-12` for primary forms).

## Search field

Input with leading `Search` 16px `text-muted`, `pl-9`, trailing clear `IconButton` when non-empty. `type="search"`, `role="searchbox"` implicit. Used for comments moderation and health lookup (when introduced).

## Textarea (new `Textarea.tsx`)

Same composition as Input (label/hint/error, `aria-describedby`, counter). `min-h-24` (96px), `resize-y`, `rounded-control`, padding `px-3 py-2`, `text-sm`. Character counter: caption right-aligned, turns `error` within 10% of max. Dark variant mirrors input.

## Select (new `Select.tsx`)

Native `<select>` wrapped with a chevron: `min-h-11 rounded-control border border-border bg-white px-3 pr-9 text-sm`, `ChevronDown` 16px absolute right-3 pointer-events-none. Label/hint/error identical to Input. Dark variant like input. Never build a custom listbox for this app (native select is best for low-end Android; MD3 guidance on platform pickers).

## Checkbox (new, minimal)

Native input, `size-5 rounded-sm border-border`, checked = `bg-charcoal border-charcoal` + white `Check` 14px (accent-color fallback: `accent-charcoal`). Label 14px, whole label tappable, 44px min hit row.

## Cards (existing `Card.tsx` — keep + variants)

Existing comfortable (20/24px) and compact (16/20px) padding stay. Add:

- `interactive` prop: hover `bg-soft-grey`, `group`, trailing `ArrowRight` translate (existing DashboardOverview quick-access pattern → componentize).
- `flush` prop: `p-0` with internal section borders (existing `p-0` claim-activity pattern → componentize).
- Header/footer slots to stop re-declaring `border-b px-5 py-4`.

## Status pill / Badge (existing `Badge.tsx` — keep + `live`)

Add `variant="live"`: bg `rgb(220 38 38 / 18%)`, text `#fecaca` on dark (the studio LIVE pill) — and on light surfaces bg `error` text white with a pulsing dot (`size-1.5 rounded-full bg-current`). All six current ad-hoc pill treatments converge here. Min height 24px (`min-h-7` existing), px-2.5, `text-xs` (not `0.6rem`).

## Avatar (new `Avatar.tsx`)

32px (`size-8`) circle, `bg-white/15 text-white` on dark / `bg-soft-grey text-secondary` on light, single uppercase initial, `text-xs font-semibold`. Optional 24px size for dense lists. Comment lists use the existing pattern as-is.

## Navigation

- **Side nav** (developer dashboard, ≥lg): 224px column; item = 44px row, `rounded-control`, px-3, icon 17 + gap 3; active = `bg-charcoal text-white`; hover = `bg-white` on canvas; `aria-current="page"`. Keep existing.
- **Mobile nav** (same screens <lg): horizontal scrolling row of the same items above content, same active treatment; 44px rows; `overflow-x-auto` with hidden scrollbar.
- **Tabs** (DeveloperLiveMonitor workspaces → new `Tabs.tsx`): `role="tablist"`, buttons `min-h-10 rounded-control border px-3 text-sm`; active = `border-charcoal bg-charcoal text-white`; inactive = `bg-white text-secondary hover:text-primary`; wrap with `aria-controls`/`id` pairs and arrow-key movement per WAI-ARIA tabs (https://www.w3.org/WAI/ARIA/apg/patterns/tabs/). On mobile: 2-col grid as today; on ≥sm 3-col; ≥xl single row.

## Dialogs / Modals (new `Modal.tsx`)

- `<dialog>`-based or portal + focus trap (Radix Dialog pattern: https://www.radix-ui.com/primitives/docs/components/dialog).
- Backdrop: `--dl-overlay` rgb(23 23 23/60%) (light screens), `rgb(0 0 0/50%)` over video (existing pattern).
- Surface: white, `radius-card`, `shadow-raised`, padding 20/24. On video: `dark-surface` + `dark-border` + `shadow-overlay` + `backdrop-blur`.
- Sizes: sm 20rem, md 24rem, lg 32rem; <480px becomes a bottom sheet (full width, `rounded-t-card`, slide-up 240ms).
- Header: heading-3 + close `IconButton`; footer right-aligned actions gap-2; `role="dialog" aria-modal="true" aria-labelledby`; Escape closes; focus returns to trigger.

## Confirmation dialog (variant of Modal)

`destructive` flag switches the primary action to `destructive`. Title states the consequence ("Delete this comment?"), body ≤1 sentence, actions "Cancel" (secondary) + "Delete" (destructive). Required for: remove comment, run cleanup (in addition to the existing typed-confirmation rule), sign out on dashboards is optional (not destructive — keep immediate).

## Dropdown / Popover (new `Popover.tsx`)

For Shop info, audience leaderboard, notification settings (all three currently bespoke). Trigger wraps an IconButton/Button; content `radius-card` + `shadow-soft` + border; width `min(17rem, 100vw - 1.5rem)`; positioning `top calc(100%+6px) end-aligned` (existing patterns); Escape/outside-click closes; `aria-expanded`/`aria-controls` on trigger (already present in current code — preserve attributes).

## Tooltip (new, optional primitive)

Simple CSS tooltip on hover+focus (`role="tooltip"`, 8px offset, `dark-surface` bg, white text, `text-xs`), for icon buttons on desktop only. Native `title` remains acceptable until this ships; both must not show simultaneously duplicating text.

## Toast (new `Toast.tsx`)

Replaces inline status/alert paragraphs where a screen-level confirmation is needed (session start/end, save success, share copied). Bottom-center on mobile (above safe area), bottom-right ≥md. Structure: icon + message + optional close; 44px min height, `radius-control`, `shadow-raised`. Variants: `success` (success-surface bg/success text + `CircleCheck`), `error` (`error-surface`/`error` + `OctagonX`), `info`. Auto-dismiss 5s for success/info, persistent for errors; `role="status"`/`role="alert"`; max 1 visible per screen. The existing per-screen inline messages remain for form-level errors — Toasts are for transient confirmations only.

## Tables (new `DataTable.tsx`, minimal)

Only needed for claims/history/health where a list outgrows cards. `<table>` with sticky header, `text-sm`, header caption 600 `text-muted`, row borders `divide-border`, row height 44px min, no zebra. On <md: the same data renders as stacked cards (label:value pairs) — table markup must degrade, so prefer the list pattern unless a real grid is required.

## Empty states (new `EmptyState.tsx`)

Componentize the existing triplicated pattern: `size-11` grey chip with 20px icon, title body 500 `primary`, description body `secondary` `max-w-lg` centered, optional action button. Min height 44px content, py-8. Variants: `default` (neutral), `error` (OctagonX in error-surface chip). Copy rules in 06 — title short ("No comments yet"), description one short sentence only when it changes what the user does next.

## Loading states

- Inline: `LoaderCircle` spin + gerund label (buttons, health checks).
- Block: skeleton `bg-soft-grey rounded-control animate-pulse` (`duration-pulse`), used for snapshot loads (studio, comments) — currently none exist; comments and studio show nothing while loading, which is acceptable but skeletons are the target.
- Full screen: existing customer startup spinner is preserved as the brand loading moment.

## Error states

- Field errors: Input/Textarea/Select `role="alert"` text (existing).
- Screen errors: `error-surface` banner, `error` text, `OctagonX`, with a Retry button (`secondary`) when retry exists — componentize the repeated `bg-error-surface px-3 py-2 text-sm text-error` block.
- Live-surface errors: `text-red-100` → token `#fecaca` on `dark-surface` (audit fix).

## Forms (new `FormSection.tsx`)

Group: optional section title (heading-4) + fields with 16px gaps + actions row right-aligned (mobile: full-width stacked). Settings sections: Card with header row (title + status Badge) + form body — componentize the existing settings-grid pattern.

## Comment bubbles (existing `CustomerCommentsPanel` items — componentize as `CommentBubble.tsx`)

Layout per item: `Avatar` 32px + column; meta row (author 600 white, optional "You" badge, timestamp caption `white/60`), message body `white/90`, optional claim badge. Own comments: same layout (TikTok-live convention), distinguished by the "You" badge only — do not flip alignment. Item gap 12px; bubble max-width none (single column log).

## Floating controls (studio tools rail, reaction bar)

Container: `rounded-card` + `rgb(255 255 255/6%)` + `dark-border` + `shadow-soft`, 6px padding, 8px gap. Buttons: 44px, `rounded-control`. Active: `bg-white text-charcoal`. This formalizes the existing `studio-tools-rail`.
