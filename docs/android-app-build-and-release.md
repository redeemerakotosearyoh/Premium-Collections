# Android app build and release

Premium Collections uses the existing Capacitor Android project and the native
RootEncoder publisher. The application ID is `gh.premiumcollections.live`.
Android builds load the hosted application from
`https://premium-collections.onrender.com`; this keeps the app and its `/api`
requests on the same production origin. OAuth secrets and YouTube refresh
tokens remain on the backend and are not packaged in the app.

## Build a production-connected debug APK

From the repository root in PowerShell:

```powershell
npm run android:build:production
```

This runs the frontend build, syncs Capacitor with the production HTTPS origin,
sets both the frontend API base URL and Capacitor app origin explicitly to
`https://premium-collections.onrender.com`, and invokes the Android Gradle
wrapper. Before building, it checks the production liveness and readiness
endpoints using read-only GET requests. It requires Node.js, npm, JDK 21, and an
Android SDK with the configured compile SDK installed. The build script detects
the standard Android SDK location; for a custom location, set `ANDROID_HOME`.
The APK is written to:

`android/app/build/outputs/apk/debug/app-debug.apk`

Before deploying backend changes that use durable broadcast-attempt fencing,
apply the approved, checksum-verified compatibility migration
`supabase/migrations/20261222062450_youtube_streaming_compatibility.sql` through
the gated production runner. It adds the nullable UUID `attempt_id` column the
backend requires. The standalone
`supabase/migrations/20261221211500_youtube_broadcast_attempt_id.sql` remains
deferred and must not be applied or marked as applied. Do not deploy the
backend ahead of the compatibility migration.

## Build an integration-test debug APK

Use this separate pipeline to point the Android app and its API requests at a
dedicated HTTPS origin that serves the integration frontend and routes `/api`
to the integration backend. The backend must be reachable before the build;
the pipeline checks `/api/health/live`. A trusted HTTPS tunnel to an isolated
local integration instance is suitable. Do not use the production Render
origin or production data.

Set the origin explicitly in PowerShell and run:

```powershell
$env:ANDROID_TEST_APP_ORIGIN = "https://your-dedicated-test-origin.example"
npm run android:build:test
```

This command runs the frontend build, Capacitor Android sync, Android unit
tests, and `assembleDebug`. It sets both `CAPACITOR_SERVER_URL` and
`VITE_API_BASE_URL` to that exact origin, then inspects the APK to confirm the
package ID, Capacitor server configuration, web entry point, JavaScript,
stylesheets, referenced assets, and embedded API origin. It fails rather than
defaulting to Render or a localhost backend. The test APK is written to the
same debug output path; running the production and test commands replaces that
file with a build for the respective explicit target.

The integration-test command rejects the production Render host; use the
production-connected debug build above when testing with production accounts.

The Gradle wrapper is inside `android`, not the repository root. To run Gradle
directly, use:

```powershell
Set-Location android
.\gradlew.bat assembleDebug
```

If PowerShell says the wrapper is not recognized, first confirm the current
directory is `android`. If Gradle instead reports that Java is unavailable, set
`JAVA_HOME` to a JDK 21 installation and add its `bin` folder to `PATH`.

Install the debug APK by transferring it to the phone and opening it, or with
USB debugging enabled:

```powershell
adb install -r android\app\build\outputs\apk\debug\app-debug.apk
```

Android may require the user to allow installation from that file manager or
browser. This is a debug build for testing, not a Play Store release.

## Signed release APK and Android App Bundle

Release builds require a private upload keystore stored outside this repository.
Create and safeguard that keystore locally; losing it can prevent updates to an
app distributed under the same Play identity. Supply these environment
variables through a local secrets manager or protected build environment:

- `ANDROID_KEYSTORE_PATH`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Do not add the keystore or passwords to source control, project files, or chat.
Set a new monotonically increasing `ANDROID_VERSION_CODE` for each public
release; `ANDROID_VERSION_NAME` can set its user-facing version label.

Then run:

```powershell
npm run android:build:release
```

The script refuses to make a release when signing variables or the external
keystore are missing. It produces:

- `android/app/build/outputs/apk/release/app-release.apk`
- `android/app/build/outputs/bundle/release/app-release.aab`

No Google Play Console application, signing identity, store listing, review, or
release track is configured by this repository. Publishing the AAB to Google
Play requires the owner to configure those items. Until then, a signed APK can
be distributed directly, but users must install updates manually. A Render
website deployment updates the web content served by installed apps; it does
not install a new native APK or update native Android code.

## Device test checklist

Automated checks cover TypeScript/production bundling, camera candidate
selection, the native publisher contract, Android unit tests, and APK building.
They do not grant real camera access or verify a live YouTube ingest.

On a physical Android phone, install the debug APK and verify:

1. The APK installs and launches as Premium Collections.
2. The Business Owner can log in and reach the live studio.
3. Camera and microphone permission grants work; denial and later re-grant
   produce clear, recoverable states.
4. The front camera opens, shows natural colour, and updates rather than
   freezing.
5. The rear camera opens; check a red garment and skin tones under normal
   lighting.
6. Flip between front and rear cameras repeatedly. A failed switch must restore
   the working preview, and its temporary error message must clear in about
   two seconds.
7. Android Back exits the appropriate screen without starting or ending a
   broadcast unexpectedly.
8. In the Developer Dashboard, verify the real YouTube channel connection.
9. From the Android app, start one test broadcast and confirm YouTube receives
   the camera and microphone before the live session becomes active.
10. From a separate device, watch the correct broadcast in the existing PWA,
    then verify comments and session end behavior.

Use an Unlisted test broadcast where possible. Do not treat the browser-only
camera preview as a publisher or claim the broadcast works until these device
checks pass.

## Distribution status

The Android install controls now direct Android visitors to the native APK asset
hosted at:

`https://github.com/redeemerakotosearyoh/Premium-Collections/releases/latest/download/premium-collections.apk`

The asset must be uploaded by the signed-release owner process under exactly
that filename. The existing PWA installation flow remains available for
viewers, and the PWA banner remains dismissible. iOS visitors continue to use
PWA/Add-to-Home-Screen guidance until a native iOS project and store route exist.

The [Android validation workflow](../.github/workflows/android-validation.yml)
builds and uploads a short-lived debug APK artifact for code changes. It does
not publish a GitHub Release or create a signed distributable. The
[signed Android release workflow](../.github/workflows/android-release.yml) is
manual and builds only a release APK/AAB; it does not publish or distribute
them. Configure these repository secrets before running it:

- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`

Supply a monotonically increasing `version_code` and user-facing `version_name`
for each run. Download the signed APK artifact, verify it, rename or attach it
to a GitHub Release as `premium-collections.apk`, and publish the Release only
after the owner approves public distribution. Never add the keystore or
password values to the repository.

Render continues to serve shared web/backend updates, but a Render deployment
cannot update native Android or iOS binaries. Direct APK updates require the
user to install or confirm a newer signed APK manually.

There is no iOS native project in this repository. iPhone users currently use
the PWA installation guidance; a native iOS app requires a Capacitor iOS
project, Apple signing, and an App Store or TestFlight distribution setup.

## Verification limits

Builds and automated tests do not verify device camera output, microphone
capture, Android permission-denial UX, native preview framing, RTMP ingest,
YouTube playback, or network recovery. Those require physical Android-device
testing and, for publishing, a real test broadcast. The app must not be
represented as having passed those checks until they are completed.
