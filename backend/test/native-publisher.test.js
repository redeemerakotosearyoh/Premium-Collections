import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("native publisher foundation contains the real RootEncoder pipeline", async () => {
  const [
    manifest,
    appGradle,
    service,
    plugin,
    previewUiThread,
    bridge,
    mainActivity,
    strings,
  ] = await Promise.all([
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
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/PreviewUiThread.java",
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
  assert.match(service, /MAIN_THREAD_HANDLER\.post\(\(\) -> setPreviewViewOnMainThread\(view\)\)/);
  assert.match(service, /view\.setSurfaceTextureListener/);
  assert.match(service, /startPreview\(\s*surface\.surfaceTexture/);
  assert.doesNotMatch(service, /startPreview\(previewView\)/);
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
  assert.match(plugin, /activity::runOnUiThread/);
  assert.match(plugin, /previewLifecycleLock/);
  assert.match(plugin, /activity\.isDestroyed\(\)/);
  assert.match(plugin, /previewViewExecutor/);
  assert.match(plugin, /synchronized \(previewLifecycleLock\)/);
  assert.match(plugin, /updatePreviewBoundsOnUiThread\(/);
  assert.match(plugin, /PreviewUiThread\.capture\(/);
  assert.match(plugin, /webView\.getUrl\(\)/);
  assert.doesNotMatch(plugin, /getWebView\(\)\.getUrl\(\)/);
  assert.match(plugin, /publisherStartExecutor/);
  assert.match(plugin, /oldPreview\.getParent\(\) == oldParent/);
  assert.match(previewUiThread, /uiDispatcher\.accept/);
  assert.match(previewUiThread, /whenUnavailable\.run\(\)/);
  assert.match(plugin, /cameraPreviewPermissionResult/);
  assert.match(plugin, /ACTION_PREVIEW_STOP/);
});

test("native publisher shutdown is confirmed before Owner session cleanup", async () => {
  const [plugin, service, ownerWorkspace, liveBroadcast] = await Promise.all([
    readFile(
      new URL(
        "../../android/app/src/main/java/gh/premiumcollections/live/PremiumPublisherPlugin.java",
        import.meta.url,
      ),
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
        "../../src/features/business/dashboard/LiveStudioWorkspace.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
    readFile(
      new URL("../../src/features/live/nativeLiveBroadcast.ts", import.meta.url),
      "utf8",
    ),
  ]);

  assert.match(plugin, /PUBLISHER_STOP_TIMEOUT_MS = 15_000/);
  assert.match(plugin, /publisherStopCoordinator\.add\(requestId, pendingStop\)/);
  assert.match(plugin, /publisherStopCoordinator\.onStatusChanged\(/);
  assert.match(plugin, /EXTRA_STOP_REQUEST_ID/);
  assert.match(plugin, /"idle"\.equals\(currentStatus\.optString\("status"\)\)\s*&& !publisherStartRequested/);
  assert.match(plugin, /call\.resolve\(\);\s*}\s*else\s*{\s*call\.reject\(errorMessage\)/);
  assert.match(plugin, /publisherStopCoordinator\.shutdown\(/);
  const stopMethod = plugin.slice(
    plugin.indexOf("public void stopPublishing(PluginCall call)"),
    plugin.indexOf("@PluginMethod", plugin.indexOf("public void stopPublishing(PluginCall call)")),
  );
  assert.match(
    stopMethod,
    /if \("idle"\.equals\(currentStatus\.optString\("status"\)\)\s*&& !publisherStartRequested\) \{\s*call\.resolve\(\);/,
  );
  assert.doesNotMatch(
    stopMethod,
    /startService\(intent\);\s*call\.resolve\(\);/,
  );

  assert.match(service, /if \(ACTION_STOP\.equals\(intent\.getAction\(\)\)\) \{\s*enqueueStop\(intent\.getStringExtra\(EXTRA_STOP_REQUEST_ID\)\);/);
  assert.match(service, /private void stopPublishing\(String stopRequestId\) \{\s*releaseStream\(\);[^}]*publishStatus\("idle", "Publisher stopped\.", stopRequestId\)/);
  assert.match(service, /catch \(RuntimeException error\) \{\s*android\.util\.Log\.e\(TAG, "Failed to stop the native publisher\."/);

  assert.match(
    ownerWorkspace,
    /await stopNativePublishing\(\);\s*}\s*const ended = await liveSession\.endSession\(/,
  );
  assert.match(liveBroadcast, /await stopNativePublishing\(\);/);
  assert.match(
    liveBroadcast,
    /if \(shouldEndBroadcast && nativeShutdownConfirmed\)/,
  );
  assert.match(
    liveBroadcast,
    /left open because native shutdown could not be confirmed/,
  );
});
