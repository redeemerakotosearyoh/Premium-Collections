# 09 — Global UI Implementation Guide

The build order and rules for an implementing agent. Nothing here changes features, routes, or backend contracts — visual and component layer only.

---

## 0. Ground rules

1. **No feature changes.** Every handler, hook, and API call stays. Only JSX structure, classNames, and component extraction change.
2. **Tokens first, components second, screens third.** Never touch screens before tokens/02 and primitives/05 exist.
3. Tailwind v4 with `@theme inline` in `src/styles/index.css` (no config file) — add new tokens there, mapped to `--dl-*` variables (02 §Tailwind mapping).
4. New components live in `src/components/ui/`; existing four (`Button`, `Input`, `Card`, `Badge`) are refined in place, API-compatible.
5. Lucide only, names verified in 04 (`lucide-react` 1.84.0).
6. Any deviation from these docs needs a written note in this file's "Deviations" section.

## 1. Phase order

### Phase 1 — Tokens (blocks everything)

1. Add the 02 tokens (colour steps, dark set, info/live, interaction states, `radius-sm`, `shadow-raised/overlay`, motion tokens) to `src/styles/index.css` as shown.
2. Keep all existing tokens untouched. No removals.

### Phase 2 — Primitives (blocks screens)

Order of implementation, each self-contained and testable in isolation:

1. `IconButton` (unblocks: close buttons, rail, popovers)
2. Button: add `destructive`, `secondary-destructive`, `on-dark` variants + `lg` size
3. `Select`, `Textarea`, `Checkbox` (unblocks claims panel, push test, settings)
4. Input: error border, trailing slot, `onDark` variant
5. `Modal` (unblocks dialogs/confirmations; bottom sheet <480px)
6. `Popover` (unblocks shop info, audience, notification settings)
7. `Toast`
8. `Tabs`
9. `EmptyState`, `CommentBubble`
10. `FormSection` (+ settings-section composition)
11. `Avatar`
12. Card: `interactive`, `flush`, header/footer slots
13. `DataTable` (only if a screen needs it)

### Phase 3 — Screens (apply tokens + primitives)

Order: customer welcome → auth (business, developer) → dashboards (developer, business) → developer Live Monitor → studio → customer live room → PWA gate.

Per screen, in order: replace hardcoded colours with tokens → swap bespoke controls for primitives → normalize pills to `Badge` variants → raise sub-44px targets → copy pass per 06 → a11y pass per 07 §10 → reviewer checklist 08 §10.

### Phase 4 — Polish

Motion pass (tokenized durations), loading skeletons for snapshot loads, tooltip primitive (optional), document-title per screen.

## 2. Screen-specific notes

- **`src/styles/index.css`**: keep all `.developer-access-*` classes as the isolated "security gate" theme but replace literal colours with a small documented dark-theme token block; fix `text-[0.48rem]`-range type to ≥12px by abbreviating copy; keep the startup spinner but source its colours from tokens.
- **Studio (`LiveStudioWorkspace.tsx`)**: `bg-[#202020]` → `dark-surface`; error reds → `#fecaca`; panel becomes the Modal/Popover pattern (right-side panel ≥sm, bottom sheet mobile); claims inputs → dark Input/Select/Textarea; tool rail keeps its container spec (05 Floating controls).
- **Customer room (`CustomerLiveRoom.tsx`, `CustomerCommentsPanel.tsx`)**: shop-info and push panels → `Popover`; error text `#fecaca`; comments list → `CommentBubble`; keep scroll/anchor logic untouched (it is load-bearing for pagination).
- **Dashboards**: settings grids drop identical icons; health `dl` → grouped sections; developer Monitor nav → `Tabs`.
- **`index.html`**: `theme-color` `#E9B81E` → `#171717` (product-neutral; the yellow remains only on the install gate's own surface).
- **`InstallationGate.tsx`**: stays the one yellow brand moment; its button and text sizes normalize to tokens; copy per 06.

## 3. Testing/verification after implementation

- `npm run lint`, `npm run build`, `npx tsc -b --force` must pass.
- Visual spot-check matrix: 360×640, 412×915, 768×1024, 1440×900 — light surfaces and live video surfaces.
- Keyboard-only pass on: welcome → login → dashboard → studio (all controls reachable, modals trap and restore).
- Screen-reader pass: comment log announces new comments politely; errors assertive.
- `prefers-reduced-motion` pass: no movement animations, spinners allowed.

## 4. Explicitly out of scope

- Backend, routes, auth flows, service worker logic, live-data hooks, pagination/scroll logic.
- The developer-login art and `BusinessAccessLock` SVGs (brand assets).
- The reaction emojis (content, not icons).

## 5. Deviations

(Empty — record any implementation drift here with reasons.)
