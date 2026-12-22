import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("native publisher foundation contains the real RootEncoder pipeline", async () => {
  const [
    manifest,
    appGradle,
    service,
    plugin,
    bridge,
    mainActivity,
    strings,
    mainThreadDispatcher,
    previewUpdateQueue,
    previewSurfaceLifecycle,
    publisherAttemptFence,
    styles,
    liveBroadcastFrame,
    youtubePlayer,
  ] =
    await Promise.all([
    readFile(
      new URL("../../android/app/src/main/AndroidManifest.xml", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL("../../android/app/build.gradle", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/PublisherForegroundService.java",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/PremiumPublisherPlugin.java",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../../src/features/live/nativePublisher.ts", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/MainActivity.java",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../../android/app/src/main/res/values/strings.xml", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/MainThreadDispatcher.java",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/PreviewUpdateQueue.java",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/PreviewSurfaceLifecycle.java",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/PublisherAttemptFence.java",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../../src/styles/index.css", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../../src/features/live/LiveBroadcastFrame.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL(
        "../../src/features/live/YouTubeLivePlayer.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);

  assert.match(manifest, /android.permission.CAMERA/);
  assert.match(manifest, /android.permission.RECORD_AUDIO/);
  assert.match(manifest, /PublisherForegroundService/);
  assert.match(manifest, /foregroundServiceType="camera\|microphone"/);
  assert.match(appGradle, /RootEncoder:library:2\.8\.2/);
  assert.match(service, /new GenericStream/);
  assert.match(service, /new Camera2Source/);
  assert.match(service, /new MicrophoneSource/);
  assert.match(service, /ACTION_PREVIEW_START/);
  assert.match(service, /startCameraPreview/);
  assert.match(service, /Camera preview is ready\. YouTube is not receiving a broadcast\./);
  assert.match(service, /SaturationFilterRender/);
  assert.match(service, /ContrastFilterRender/);
  assert.match(service, /MAIN_THREAD\.runOnMainThreadAndWait/);
  assert.match(service, /expectedStream\.startPreview\(surface, width, height\)/);
  assert.match(service, /onSurfaceTextureAvailable/);
  assert.match(service, /onSurfaceTextureDestroyed/);
  assert.match(service, /setPreviewActivityResumed/);
  assert.match(service, /EXTRA_STOP_RESULT_RECEIVER/);
  assert.match(service, /matchesBroadcast\(/);
  assert.match(service, /PublisherConnectChecker/);
  assert.match(service, /pendingReleaseStream/);
  assert.match(service, /dispatchIfCurrent/);
  assert.match(plugin, /EXTRA_STOP_RESULT_RECEIVER/);
  assert.match(service, /private static void configurePortraitRendering/);
  assert.match(service, /setIsPortrait\(true\)/);
  assert.match(service, /setAspectRatioMode\(AspectRatioMode\.Fill\)/);
  assert.equal(
    (service.match(/configurePortraitRendering\(activeStream\)/g) ?? []).length,
    2,
  );
  const cameraSwitch = service.match(
    /public static void switchCamera\(\) \{([^]*?)\n    \}/,
  )?.[1];
  assert.ok(cameraSwitch);
  assert.match(cameraSwitch, /cameraSource\.switchCamera\(\)/);
  assert.doesNotMatch(
    cameraSwitch,
    /prepareVideo|setIsPortrait|setAspectRatioMode/,
  );
  assert.match(previewSurfaceLifecycle, /isCurrentSurface/);
  assert.match(previewSurfaceLifecycle, /isCurrentStream/);
  assert.match(previewSurfaceLifecycle, /setActivityResumed/);
  assert.match(previewSurfaceLifecycle, /activeSurface == surface/);
  assert.match(publisherAttemptFence, /matchesBroadcast/);
  assert.match(publisherAttemptFence, /generation\.incrementAndGet/);
  assert.match(
    styles,
    /\.owner-local-camera-preview\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;/s,
  );
  assert.match(
    styles,
    /\.customer-live-room \.customer-live-video-frame,\s*\.owner-live-studio--active \.studio-video-frame\s*\{[^}]*inset:\s*0;[^}]*width:\s*100%;[^}]*height:\s*100%;/s,
  );
  assert.match(
    liveBroadcastFrame,
    /className="absolute inset-0 size-full"/,
  );
  assert.match(
    youtubePlayer,
    /inset:\s*0,[\s\S]*width:\s*"100%",[\s\S]*height:\s*"100%"/,
  );
  assert.match(service, /MAIN_THREAD\.assertMainThread\(\)/);
  assert.doesNotMatch(service, /setStringExtra\([^]*streamName/);
  assert.match(service, /X-Premium-Collections-Publisher/);
  assert.match(bridge, /PremiumPublisher/);
  assert.match(appGradle, /applicationId "gh\.premiumcollections\.live"/);
  assert.match(strings, /<string name="app_name">Premium Collections<\/string>/);
  assert.ok(
    mainActivity.indexOf("registerPlugin(PremiumPublisherPlugin.class)") <
      mainActivity.indexOf("super.onCreate(savedInstanceState)"),
    "Register the custom publisher before Capacitor creates its bridge.",
  );
  assert.match(mainActivity, /OnBackPressedCallback/);
  assert.match(mainActivity, /getWebView\(\)\.canGoBack\(\)/);
  assert.match(mainActivity, /getWebView\(\)\.goBack\(\)/);
  assert.match(bridge, /requestCameraPreviewPermission/);
  assert.match(bridge, /startPreview/);
  assert.match(bridge, /stopPreview/);
  assert.match(bridge, /publishingStatus/);
  assert.match(bridge, /updatePreviewBounds/);
  assert.match(plugin, /TextureView/);
  assert.match(plugin, /updatePreviewBounds/);
  assert.match(plugin, /previewUpdateQueue\.postLatest/);
  assert.match(plugin, /previewUpdateQueue\.destroy/);
  assert.match(plugin, /mainThreadDispatcher\.assertMainThread\(\)/);
  assert.match(plugin, /cameraPreviewPermissionResult/);
  assert.match(plugin, /ACTION_PREVIEW_STOP/);
  assert.match(mainThreadDispatcher, /requireMainThread/);
  assert.match(mainThreadDispatcher, /runOnMainThreadAndWait/);
  assert.match(previewUpdateQueue, /latestGeneration/);
  assert.match(previewUpdateQueue, /destroyed/);
});
