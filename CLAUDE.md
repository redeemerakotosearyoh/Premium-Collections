# Premium Collections — Permanent Project Instructions

These requirements govern all future planning and development in this project. Follow them together with the scope and restrictions of the current user-approved task.

## 1. Product vision

Premium Collections is an independent live-shopping platform for a Ghanaian clothing business. The business owner has sold clothing through TikTok LIVE for approximately five years and has experienced repeated restrictions on TikTok LIVE access. Premium Collections provides an independent channel where customers can watch clothing demonstrations, interact with the business owner, and submit purchase requests.

The application must comply with the policies of its video, hosting, and backend providers. It must not be designed to circumvent another platform's enforcement.

## 2. User experiences and roles

The product has three user experiences and exactly two administrative dashboards: one for the business owner and one for the developer. There is no helper dashboard or helper account.

### 2.1 Customer experience

Customers must be able to:

- Open the application through a website or installed PWA.
- Enter one TikTok name as their customer identity, without traditional registration.
- Watch the embedded live video, comment, see other comments, and send emoji reactions.
- View pinned announcements and payment information.
- Submit clothing purchase requests.
- See their TikTok name alongside their comments.
- Have their TikTok name remembered locally where practical.

Do not require TikTok login, account connection, username lookup, or username verification. Use the entered TikTok name as the customer's display identity. Accept reasonable non-empty names and allow duplicates. Internal customer IDs must distinguish customers who choose the same TikTok name.

### 2.2 Business-owner dashboard

One business owner operates the business. The owner must be able to:

- Preview the live broadcast.
- See customer comments and TikTok names, and comment and react.
- Manually remove inappropriate comments.
- Pin, edit, and remove announcements.
- Display the business's Mobile Money number, account name, and WhatsApp information.
- Track purchase requests, including the customer's TikTok name, requested product, size, colour, notes, and status.
- Monitor live-session status and available viewer information.
- Manage session history and close the Premium Collections session.

Closing a Premium Collections session must not be assumed to end the YouTube broadcast.

### 2.3 Developer dashboard

The developer must be able to manage the business-owner account, application and live-session configuration, system health, moderation and audit records, technical settings, and application administration.

Protect the developer dashboard with server-side authorization. Frontend route protection alone is insufficient.

## 3. Live video architecture

YouTube Live is the initial proposed video provider. The business owner broadcasts from the YouTube mobile application on one phone and accesses the Premium Collections business-owner dashboard from another phone. Customers watch the embedded YouTube broadcast inside Premium Collections.

Premium Collections has its own comments and reactions. YouTube chat is not the application's customer-comment system.

- Use the official YouTube embedded player.
- Do not cover, manipulate, or modify the player in ways that violate provider requirements.
- Test portrait-video behaviour, Android and iPhone browser compatibility, playback restrictions, and embedding permissions.
- Do not promise specific video latency without testing.
- Do not introduce paid streaming services such as Cloudflare Stream, LiveKit Cloud, Agora, Daily, Twilio, or Mux without explicit approval.

### YouTube DVR and latency requirements

- DVR is a broadcast setting, not an embed parameter. Hiding YouTube controls does not disable rewind. Disable DVR in YouTube Live Control Room where supported; YouTube does not support disabling DVR for mobile or webcam streams, so the current mobile-app workflow cannot guarantee rewind prevention.
- Latency is also configured at broadcast time, not by Premium Collections. YouTube mobile and webcam streams do not expose selectable latency modes. For supported encoder streams, choose a low or ultra-low latency mode when appropriate, accounting for increased buffering risk. Never promise zero latency.

## 4. Technical direction and operating constraints

The planned technical direction is:

- React, TypeScript, and Vite.
- Tailwind CSS, introduced at the appropriate development stage.
- Lucide icons where useful.
- Supabase for PostgreSQL, authentication, realtime functionality, and Row Level Security (RLS).
- YouTube Live as the initial video provider.
- Git and GitHub.
- PWA support for Android and iOS browsers.

The initial infrastructure budget is zero. Prefer free and open-source options, but never describe a free-tier service as unlimited. Verify service limits before relying on them.

### Initial operating targets

These are targets to test, not performance guarantees:

- Approximately 50 concurrent viewers.
- Broadcasts of approximately 4–6 hours.
- Preferred video quality of 720p, with 480p as a fallback.
- Initial market: Ghana.

## 5. Core application features

The planned feature set includes:

- Customer TikTok-name entry.
- Embedded live video.
- Realtime comments and emoji reactions.
- Pinned announcements.
- Mobile Money and WhatsApp information.
- Clothing purchase requests.
- Business-owner controls.
- Developer administration.
- Live-session history.
- PWA installation support.

Do not introduce an unnecessary shopping cart or payment-processing system without explicit approval.

## 6. Proposed data model

Review these proposed entities before implementation and adjust them where justified:

- `profiles`
- `businesses`
- `user_roles`
- `live_sessions`
- `live_messages`
- `live_reactions`
- `business_settings`
- `announcements`
- `purchase_requests`
- `moderation_actions`
- `audit_logs`

Protect sensitive operations with appropriate server-side authorization and Supabase RLS. Define and test policies for each relevant data operation before relying on backend access controls.

## 7. Design direction

The product should have a premium fashion-commerce identity. The proposed palette is:

| Colour | Hex |
| --- | --- |
| Charcoal | `#171717` |
| Cream | `#F8F6F0` |
| White | `#FFFFFF` |
| Muted grey | `#777777` |
| Restrained lime accent | `#B8E65C` |

Design mobile-first with a premium, polished feel, clear visual hierarchy, strong typography, consistent spacing, accessible controls, and smooth, purposeful motion. Usability takes priority over decoration. Avoid a generic AI-generated dashboard appearance.

## 8. Security and reliability

- Validate user input.
- Render customer comments safely.
- Protect business-owner and developer routes.
- Enforce authorization on the backend, not only in the frontend.
- Use Supabase RLS for Supabase data.
- Prevent comment flooding through reasonable rate limits.
- Do not silently discard legitimate customer comments.
- Keep appropriate audit records for administrative actions.
- Never expose private credentials or Supabase service-role keys in frontend code.

## 9. Development methodology

Development proceeds incrementally through individually approved tasks. For every task:

1. Explain the objective.
2. Inspect relevant existing files.
3. State exactly what will be created or changed.
4. Follow the task's numbered instructions and respect its scope.
5. Test the result.
6. Report all changed files, test results, and unresolved issues.
7. Stop and wait for approval before starting another development task.

Never independently jump to another development phase. Do not rebuild working functionality unnecessarily. Never delete or overwrite existing work without explicit authorization. Never create fake functionality and present it as working.

## 10. Development phases

Follow these phases in order, proceeding only with approval:

1. Project foundation.
2. Design system and visual foundation.
3. Customer experience.
4. Backend foundation and authentication.
5. Realtime comments and reactions.
6. Business-owner dashboard.
7. Developer dashboard.
8. PWA implementation.
9. Integration and compatibility testing.
10. Deployment and operational testing.
