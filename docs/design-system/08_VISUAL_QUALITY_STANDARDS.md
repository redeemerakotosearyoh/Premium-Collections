# 08 — Visual Quality Standards

How screens should _look and feel_ after implementation. These are judgement rules with concrete checks — the reviewer's acceptance criteria.

Sources:

- Linear's craft principles (restraint, keyboard-first, precision): https://linear.app/method and https://linear.app/now/introducing-linear-method
- Stripe's design restraint (single accent, generous whitespace, typographic hierarchy): https://stripe.com/blog/accessible-color-systems
- Material 3 layout & hierarchy: https://m3.material.io/styles/layout/applying-layout
- Apple HIG layout & visual design: https://developer.apple.com/design/human-interface-guidelines/layout

---

## 1. Information hierarchy

- **One primary action per screen region.** Dashboard card: one primary button max; the rest are secondary/subtle.
- **Scanning order:** eyebrow → title → status → content → action. The existing card pattern already does this; keep it.
- **Status before decoration.** Every card that represents state shows a Badge in the header row (existing pattern — the target for all screens).
- **Numbers over adjectives.** Record counts, durations and viewer counts are shown as data values, never described in prose ("17 comments", not "a healthy number of comments").
- Group > list: developer health values group into Backend / Database / Realtime / Push subsections, each ≤6 values.

## 2. Text readability

- Body on white = `#171717` or `#525252`; muted only for captions. Never muted for body.
- Line length ≤70ch (`max-w-lg`/`max-w-2xl` wrappers around paragraphs).
- Contrast rules per 02; dark-surface text per 02 dark tokens.
- No justified text; left-aligned always (LTR app).
- Link/button text underlined only where the element is a true inline link (existing "Forgot password?" underline — keep).

## 3. Icon comprehension

- Every icon passes the "no label needed" test or is accompanied by text. If it needs a tooltip to be understood by a first-time user, it needs text.
- Navigation icons map 1:1 to section names (04 §2) — never swap.
- No icon without a purpose: remove purely decorative icon chips on settings-style cards (audit 2.6).

## 4. Visual grouping

- Cards are the only grouping container on light surfaces; on video, grouped floating panels.
- Inside a card: sections separated by whitespace (16px), not internal borders, except card header/footer which use a 1px divider (existing `border-b`/`border-t` patterns — correct).
- Related controls sit in the same card. Never split an input from its submit across cards.

## 5. Alignment

- Left-align everything except: centered empty states, centered auth content on mobile, centered full-width buttons.
- Numeric columns right-aligned in any future table; headers aligned with their data.
- Icon chips align to the top of multi-line text (`items-start` — existing ✔).

## 6. White space & density

- Generous by default: 24px between major sections, 16px within. Whitespace is the premium signal — when in doubt, add space, not borders.
- Density switch: only the developer Live Monitor and health surfaces may use compact density (12px gaps, caption labels).
- No screen should require scrolling to see its primary action on a 360×640 device.

## 7. Navigation clarity

- Current location always visibly different (charcoal fill on nav, tab active fill) + `aria-current` (existing ✔).
- Back paths exist on every non-root screen (existing: ArrowLeft "Customer experience" ✔).
- Section names identical between nav, page h1, and document title (`document.title` per screen — pattern exists in login pages; extend to dashboards).

## 8. User feedback

- Every mutation gives feedback within 300ms: button loading state immediately, result via inline banner or Toast (05).
- Optimistic states not required; honest states only — the app's existing honesty rule ("not connected yet", never fake data) is a brand standard, keep it everywhere.
- Errors never block the rest of the screen: an error banner replaces the data area only when the whole feature is down; per-item errors stay inline.

## 9. Accessibility is a visual property

The visual pass is not complete unless the 07 checklist passes: contrast, targets, focus visibility, live regions, reduced motion. Accessibility defects found during implementation are visual defects.

## 10. Quality gate (reviewer checklist per screen)

- [ ] Single h1; hierarchy 02/03 compliant
- [ ] All colours from tokens (no `red-500`, `#202020`, `#E9B81E` literals in product surfaces — the yellow install gate is a brand exception, documented)
- [ ] ≥44px targets; 8px target separation
- [ ] Focus visible on every interactive element
- [ ] Live/status regions use correct roles
- [ ] Empty/error/loading states present and honest
- [ ] Copy per 06 (≤3-word labels, no periods on buttons)
- [ ] Motion tokenized; reduced-motion safe
- [ ] Works at 360px and 1280px without layout breakage
- [ ] Dark/video surfaces use `dark-*` tokens only
