# Android Publisher Proof of Concept

## Current implementation status

The Android project now contains a Capacitor bridge and a RootEncoder
foreground-service publisher. The Owner GO LIVE action starts a fresh YouTube
broadcast on Android, waits for the native RTMP connection and YouTube stream
readiness, then opens the Premium Collections session. Ending the app session
stops native publishing and asks YouTube to complete that broadcast.
The native camera preview is attached behind the existing Owner web controls
and uses RootEncoder's preview surface, so it shares the publishing filter
pipeline.

This implementation has only been build- and mock-tested. It has not been
verified on a physical Android device or against a real YouTube broadcast.
Do not describe real YouTube publishing as operational until the proof steps
below have passed.

## Candidate implementation

Use Capacitor for the existing React application and integrate an active Android
RTMP publisher library in the native Android module. RootEncoder
(`pedroSG94/RootEncoder`) is a maintained candidate because it supports Android
camera capture, AAC/H264 encoding, and RTMP, RTSP, SRT, and UDP output.

The app must use:

- Android API 26 or newer.
- A foreground service while publishing.
- Camera and microphone runtime permission handling.
- Android 14+ foreground-service and notification requirements.
- Device orientation and 9:16 preview handling without stretching.
- Retries that are visible to the Owner and never create a second active app
  session.

## Secure credential flow

Only the Developer dashboard may authorize or disconnect the YouTube channel.
The browser must not receive the YouTube stream key. The native Android app
calls the authenticated `/api/youtube/live/publisher-config` endpoint with
`X-Premium-Collections-Publisher: android-native`. The backend returns the
ingestion address and stream key only to that native request after validating
the signed Owner or Developer session.

The native app holds credentials only in process memory and must not write
them to logs, screenshots, shared preferences, analytics, or unencrypted files.
The native bridge reads the configured Capacitor server origin itself, checks
that the loaded WebView remains on that same HTTPS origin, and rejects local or
insecure origins. JavaScript cannot choose the destination to which the
dashboard session is sent. The publisher-configuration route also rejects
browser `Origin` and Fetch Metadata headers, including requests that spoof the
native-client header. This is a browser-request guard, not cryptographic Android
attestation; do not treat it as proof for arbitrary non-browser HTTP clients.

## Required Android application origin

The bundled Capacitor origin is local to the device and cannot reach the
application backend. The production-connected Android build command sets `CAPACITOR_SERVER_URL`
before syncing the Capacitor project:

```powershell
npm run android:build:production
```

This keeps the hosted React application and `/api` endpoints on the Render
origin and makes the native publisher's origin check reproducible. See
[Android app build and release](./android-app-build-and-release.md) for JDK,
installation, and signed release instructions.

## Proof-of-concept stop conditions

No real-device POC has been claimed. Verification is blocked until:

1. A Google OAuth account and test YouTube channel are configured.
2. A physical Android test device and Android Studio environment are available.
3. A test app is built with the Capacitor bridge and RootEncoder.
4. RTMP publishing succeeds to an Unlisted YouTube test broadcast.
5. Viewer playback is confirmed inside Premium Collections.
6. Network-loss, reconnect, permission-denial, app-backgrounding, and end-live
   behavior are tested.

Until those steps pass, the app must clearly report device, permission, and
provider errors and must not claim that a real YouTube broadcast was verified.
