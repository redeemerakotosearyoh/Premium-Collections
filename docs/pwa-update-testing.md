# PWA and browser update checks

Updates are detected from the no-cache `/version.json` endpoint in installed
PWAs and ordinary browsers. New service-worker assets are downloaded and
validated in the background. The worker activates automatically when every
open client is safe; no update prompt, approval, store visit, reinstall, or
manual refresh is required. Active sessions and pending actions defer reload
until a safe transition. Customer data and authentication storage are not
cleared.

Builds generate a unique ID automatically. If `APP_BUILD_ID` is supplied by a
build pipeline, it must change for each published build.

## Before testing

1. Publish a first build and open it on each test device.
2. Verify the app loads, then install it on Android or add it to the iPhone Home
   Screen. Also keep a separate ordinary browser tab open.
3. Publish a second build with a visible, harmless change.
4. Keep test data isolated. Do not use production customer or dashboard accounts
   for test comments, claims, or live sessions.

## Android

Test in current Chrome, both as an installed PWA and as a normal browser tab:

- Leave the app open after the second build is published. Confirm the new
  version downloads in the background and the app reloads automatically when
  there are no active sessions or pending actions.
- Repeat while a customer live session is open and while a comment or purchase
  claim is being submitted. Confirm the current page is not reloaded during the
  activity, then confirm the update applies automatically after leaving the
  live room or completing the action.
- Open a second tab with an active session. Confirm an update in another tab
  does not interrupt it, then confirm the update applies after the session is
  safely closed.
- Repeat in an ordinary Chrome tab, then test offline and reconnecting. The
  update should resume automatically after connectivity returns.
- Close the app during an update and reopen it later. Confirm it starts on the
  latest successfully published build.

## iPhone and iPad

Test in current Safari as both an ordinary browser tab and a Home Screen app:

- Publish the second build while each form of the app is open. Confirm it
  downloads and applies automatically when the app is safe to reload. iOS may
  suspend background pages, so allow the update to resume when Safari or the
  Home Screen app is reopened.
- Repeat during a live session and during comment or purchase-claim submission.
- Repeat with an ordinary Safari tab alongside the Home Screen app to verify
  that another active page delays the update without interrupting the session.
- Test offline/reconnect and a close/reopen cycle as on Android.

## Acceptance checks

- Installed and ordinary browser clients detect and automatically apply a
  different build ID when safe.
- API data, YouTube media/range requests, and `/version.json` are not served
  from the service-worker shell cache.
- A failed precache leaves the previous shell cache usable.
- All open clients are checked before worker activation, and update retries
  resume on visibility, reconnect, or a safety-state change.
- Physical-device testing is still required; automated tests do not establish
  iOS/Android browser compatibility or provider-specific playback behavior.
