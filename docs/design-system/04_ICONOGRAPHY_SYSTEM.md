# 04 — Iconography System (Lucide React)

Library: `lucide-react` **v1.84.0** (verified against the installed package — every icon name below was checked programmatically against the installed package exports; zero missing).

Sources:

- Lucide package/docs: https://lucide.dev/icons and https://github.com/lucide-icons/lucide
- Lucide design principles (24×24 grid, consistent 2px stroke): https://lucide.dev/guide/design
- Apple HIG icons: https://developer.apple.com/design/human-interface-guidelines/icons
- WCAG 1.1.1 Non-text content: https://www.w3.org/TR/WCAG22/#non-text-content

---

## 1. Hard rules

1. **One family only: Lucide.** No emoji as UI icons (reaction emojis ❤️👏🔥😍 are _content_, not icons, and stay), no inline SVGs from other sets. The only permitted bespoke SVG is the `BusinessAccessLock` animated brand mark and the developer-login art — both are brand illustrations, not iconography, and stay isolated.
2. **Stroke width 2 default; 1.8 permitted only for 16px contextual icons next to text.** Nothing outside 1.8–2.0 (existing codebase already obeys this).
3. **Sizes:** 16 (inline with caption/label) · 17–18 (inline with body) · 19–20 (standalone chips/empty states) · 22 max. No other sizes. Icon-only buttons size the icon 18–20px.
4. **Icons are decorative by default:** every icon next to visible text gets `aria-hidden="true"`. Icon-only buttons get a real `aria-label` and keep their `title` as a visual tooltip hint.
5. **No decorative icons** in cards, section headers, or footers where the icon adds no meaning (audit finding 2.6). Every icon must answer "what does this tell me?" — a `Settings` gear on six settings cards tells the user nothing; remove when implementing.
6. **Icon–text spacing:** 8px (`gap-2`); icons leading a text block use `shrink-0` (+ `mt-0.5` for two-line blocks).

## 2. Semantic mapping (verified names)

### Navigation & sections

| Meaning                          | Icon (verified)   | Currently used             |
| -------------------------------- | ----------------- | -------------------------- |
| Overview / dashboard home        | `LayoutDashboard` | business + developer nav ✔ |
| Live Studio / Live Monitor       | `Radio`           | ✔                          |
| Claims (W requests)              | `Tag`             | ✔                          |
| Announcements                    | `Megaphone`       | ✔                          |
| Audience                         | `Users`           | ✔                          |
| Session history                  | `History`         | ✔                          |
| Settings                         | `Settings`        | ✔                          |
| App updates                      | `Smartphone`      | ✔                          |
| Customer identity / profile edit | `UserRoundPen`    | ✔                          |
| Owner/business profile           | `UserRound`       | ✔ (DashboardOverview)      |

### Session & playback

| Meaning                  | Icon                  |
| ------------------------ | --------------------- |
| Start session            | `Play`                |
| End session              | `Square`              |
| Pause/resume viewers     | `Pause` / `Play`      |
| Mute/unmute viewers      | `VolumeX` / `Volume2` |
| Stream connection        | `Link2`               |
| Broadcast placeholder    | `Video`               |
| Change stream (rail)     | `Link2`               |
| Playback controls (rail) | `SlidersHorizontal`   |
| Text overlay (rail)      | `Type`                |

### Comments & reactions

| Meaning                     | Icon            |
| --------------------------- | --------------- |
| Comments panel header       | `MessageCircle` |
| Send comment                | `Send`          |
| Claim badge / claims        | `Tag`           |
| Remove comment (moderation) | `Trash2`        |

### Audience

| Meaning | Icon    |
| ------- | ------- |
| Viewers | `Eye`   |
| Likes   | `Heart` |

### System & status

| Meaning                   | Icon                                                                                                                               |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Loading (any async)       | `LoaderCircle` + `animate-spin` — the **only** spinner                                                                             |
| Success confirmation      | `Check` (inline) / `CircleCheck` (banner)                                                                                          |
| Warning                   | `CircleAlert` (existing) or `TriangleAlert` (both exist in v1.84; pick `CircleAlert` for consistency with current code)            |
| Error / failure           | `OctagonX` (both `OctagonX` and legacy `AlertTriangle` exist — use `OctagonX` for destructive/failure, `CircleAlert` for warnings) |
| Informational note        | `CircleHelp` (existing) or `Info`                                                                                                  |
| Offline / connection lost | `WifiOff`                                                                                                                          |
| Refresh / retry           | `RotateCw`                                                                                                                         |
| Activity/health           | `Activity`                                                                                                                         |
| Database                  | `Database`                                                                                                                         |
| Security                  | `ShieldCheck`, `LockKeyhole`, `Lock`                                                                                               |
| Developer tools           | `Wrench`                                                                                                                           |
| Sign out                  | `LogOut`                                                                                                                           |
| Back / home               | `ArrowLeft`                                                                                                                        |
| Forward / open            | `ArrowRight` (or `ChevronRight` inside list rows)                                                                                  |
| External open             | `ArrowUpRight` (existing developer-login)                                                                                          |
| Close                     | `X`                                                                                                                                |
| Expand/collapse           | `ChevronDown` / `ChevronUp`                                                                                                        |
| Install / download        | `ArrowDownToLine` (existing PWA gate) / `Download`                                                                                 |
| Share                     | `Share2`                                                                                                                           |
| Notifications on/off      | `Bell` / `BellOff`                                                                                                                 |
| Password reveal           | `Eye` / `EyeOff`                                                                                                                   |
| Show more                 | `MoreHorizontal`                                                                                                                   |
| Empty inbox/list          | `Inbox`                                                                                                                            |
| Search                    | `Search`                                                                                                                           |
| Store/business            | `Store`                                                                                                                            |
| Verified                  | `BadgeCheck`                                                                                                                       |

## 3. Icon-only buttons

- Minimum 44×44 tap area (`size-11`); visual chrome may be `size-10` with an invisible padded hit area, but never below 44px total (audit finding). All current `size-8`/`size-9` close buttons must be corrected at implementation.
- Container: `rounded-control`, transparent fill, hover `bg-soft-grey` (light) / `bg-white/10` (dark), focus ring per token.
- Tooltips: native `title` is acceptable now; a `Tooltip` primitive (see 05) replaces `title` where hover+focus visible labels are needed. Icon-only buttons must not rely on `title` alone for accessibility — `aria-label` is required.

## 4. Alignment with text

| Context                          | Icon size                        | Weight | Gap  |
| -------------------------------- | -------------------------------- | ------ | ---- |
| Inside a button (leading)        | 17                               | 2      | 8px  |
| Inside a button (trailing arrow) | 15–16                            | 2      | 8px  |
| List row meta                    | 16                               | 1.8    | 8px  |
| Card title (leading)             | 19–20 inside `size-10` grey chip | 2      | 12px |
| Empty state                      | 20 inside `size-11` grey chip    | 2      | —    |
| Overlay heading                  | 18                               | 2      | 8px  |

Grey icon chips (`size-10 rounded-full bg-soft-grey text-secondary`) are the standard icon container — keep, and use `rounded-control` (12px, not full) when the icon represents a _destination_ rather than a category, per the audit's "Quick access" treatment.

## 5. Anti-patterns to remove at implementation

- The six identical `Settings` icons in the business settings grid (no information value).
- `Volume2`/`Pause` etc. duplicated as both rail icons and list buttons — fine, but rail must remain the navigation context and list buttons the action context (this distinction is the "navigation vs action" rule).
- Any future emoji used as a status indicator; status pills (05) replace them.
