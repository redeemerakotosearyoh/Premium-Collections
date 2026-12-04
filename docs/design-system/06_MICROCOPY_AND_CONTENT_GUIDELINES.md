# 06 — Microcopy and Content Guidelines

Plain, short English. The app should be understandable from labels alone; explanation only where it changes behaviour.

Voice: friendly-professional, direct, honest about limits (existing strength — keep it: "Connecting a URL does not start or verify the broadcast" stays exactly).

## 1. Rules

1. **Short label beats long explanation.** If a screen name works, no sub-sentence is needed.
2. Sentence case everywhere; ALL CAPS only for the brand mark and overline eyebrows.
3. No periods on buttons, tabs, labels, badges, or headings. Full sentences in helper text get periods.
4. No jargon without meaning: "persistence mode", "RPC", "pwa lifecycle" appear in the developer health card — acceptable in the Developer-only health surface, never in owner/customer surfaces.
5. Errors say what happened + what to do, ≤2 clauses: "The username or password is incorrect. Check your details and try again." (existing — perfect, reuse).
6. Never blame the user; no "oops", no "invalid input". "Enter your username." (existing).
7. Numbers: use digits ("3 comments"), tabular; durations "1m 30s".
8. No exclamation marks except the fixed notification title "Premium Collections is NOW LIVE!" (marketing push copy, already shipped).

## 2. Canonical renames (implementation checklist)

Current → target (from the brief; only rename when the longer string exists):

| Current                                                                                                                                 | Target                                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| "Sign in to manage your live shopping experience." (login subtitle)                                                                     | "Live settings" is the screen; subtitle becomes "Manage your live room." — or drop the subtitle entirely; the h1 "Welcome back" carries it |
| "View all customer interactions" (if used)                                                                                              | "Comments"                                                                                                                                 |
| "Manage customer purchase intentions" (if used)                                                                                         | "W Claims"                                                                                                                                 |
| "Monitor the live video and customer comments together in one workspace." (nav description)                                             | "Monitor the live video and comments."                                                                                                     |
| "A clear view of today's live-shopping activity."                                                                                       | "Today's activity."                                                                                                                        |
| "Track customer W requests as garments are labelled."                                                                                   | "Track customer W requests."                                                                                                               |
| "Prepare the messages customers need during a live session."                                                                            | "Prepare messages for the live session."                                                                                                   |
| "See reliable viewer activity when it is available."                                                                                    | "Viewer activity when available."                                                                                                          |
| "Review previous Premium Collections sessions."                                                                                         | "Previous sessions."                                                                                                                       |
| "Business profile, owner access and preferences."                                                                                       | "Profile, access and preferences."                                                                                                         |
| "The video and customer comments stay together in this workspace."                                                                      | drop (self-evident)                                                                                                                        |
| "Use the same YouTube Live link whether you broadcast with YouTube or PRISM."                                                           | "Works with YouTube and PRISM."                                                                                                            |
| "Future controls will affect the embedded player in Premium Collections, not the YouTube broadcast or the seller's microphone."         | "Controls affect the customer player only — not your broadcast or microphone."                                                             |
| "Link saving and shared session storage are not connected yet. Nothing entered here would be saved."                                    | "Not connected yet — nothing you enter is saved."                                                                                          |
| "Scroll the comments to see earlier messages." (repeated on every screen)                                                               | keep on customer room only; drop in studio where the affordance is obvious                                                                 |
| "Records unavailable until backend connection"                                                                                          | "Not connected yet"                                                                                                                        |
| "No viewer counts or engagement statistics are being estimated."                                                                        | "No viewer counts are estimated."                                                                                                          |
| "Live comments and moderation are not connected to a shared backend yet."                                                               | "Moderation activates when live chat is connected."                                                                                        |
| "A connected video URL does not start or verify the YouTube broadcast." (dev overview)                                                  | keep — this is a real safety fact                                                                                                          |
| "Connecting a URL does not start YouTube or confirm that it is live. The owner must start broadcasting separately on YouTube or PRISM." | "Connecting a link does not start the broadcast — the owner starts it on YouTube or PRISM."                                                    |
| "Customer names and claim updates will be listed here when live comments are connected."                                                | "Claims appear here during a live session."                                                                                                |
| "Customer joins, comments and claim updates will appear when session activity is connected."                                            | "Activity appears here during a live session."                                                                                             |
| "Business details will be available after account settings are connected."                                                              | "Add your business profile in Settings."                                                                                                   |
| "This temporary local demo sign-in is for development only; it is not production authentication."                                       | keep (safety-relevant), tighten: "Development demo sign-in — not production authentication."                                               |

## 3. Presets

### Page & section headings

- ≤3 words where possible: "Live Studio", "W Claims", "Announcements", "Audience", "Session History", "Settings", "System health", "Push test".
- No subtitles unless the heading alone is ambiguous. If a subtitle survives, ≤10 words.

### Buttons

- Verb-first, ≤3 words: "Connect video", "Save claim", "Send test", "Sign in", "Join the live room" (4 words ok), "End session".
- Async label = present participle: "Connecting…", "Saving…", "Signing in…". Never "Please wait".
- Destructive buttons name the object: "Delete comment", "Run cleanup" (never "Yes"/"Confirm").

### Input labels

- Noun + qualifier only: "TikTok name", "YouTube Live link", "Username", "Password", "Garment label", "Notes".
- Placeholder = example, not instruction: "https://youtube.com/live/…" ✔; "Enter your TikTok name" ✔ (existing, instruction-as-placeholder is tolerated when the label is short); never repeat the label verbatim.

### Helper text

- One line, only if it prevents an error: "Use the same name you use on TikTok." (existing — keep).
- Drop helper text that repeats the label.

### Error messages

- Field: "Enter your password." / "Your TikTok name must be 80 characters or fewer."
- Request: "The comment could not be sent. Try again." + Retry action.
- System: "The backend is unavailable. Check your connection and try again."
- Never expose stack traces, HTTP codes, or backend error names in customer/owner surfaces (developer surfaces may show error names).

### Confirmations

- Past-tense result: "Live link copied." (existing), "Claim saved.", "Comment removed."
- Confirmation dialogs: title = consequence, body = one sentence, buttons "Cancel"/verb.

### Notifications (push)

- Title: "Premium Collections is NOW LIVE!" (fixed). Body: "The live shopping session has started. Tap to join." (existing body is fine — keep).

### Empty states

- Title = what is missing, no hedging: "No comments yet", "No claims yet", "No session history", "Audience data unavailable".
- Description only when it enables an action: "Comments appear here during a live session." — and never two sentences.
- Never fake data, never blame ("You have no X because…").

### Status pills

- "LIVE", "OFFLINE", "Checking", "Not connected", "Connected", "Saved", "Not configured" (existing set is nearly canonical; standardize casing: LIVE/OFFLINE uppercase, everything else sentence case).
