import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("native publisher foundation contains the real RootEncoder pipeline", async () => {
  const [manifest, appGradle, service, plugin, bridge, mainActivity, strings] =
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
  assert.match(service, /startPreview\(previewView\)/);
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
  assert.match(plugin, /cameraPreviewPermissionResult/);
  assert.match(plugin, /ACTION_PREVIEW_STOP/);
});
