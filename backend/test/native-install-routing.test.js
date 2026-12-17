import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Android install controls use the native GitHub release APK URL", async () => {
  const [hookSource, landingSource, bannerSource] = await Promise.all([
    readFile("src/features/pwa/usePwaInstall.ts", "utf8"),
    readFile("src/features/customer/CustomerInstallLandingPage.tsx", "utf8"),
    readFile("src/features/pwa/PwaInstallBanner.tsx", "utf8"),
  ]);

  assert.match(hookSource, /Premium-Collections\/releases\/latest\/download\/premium-collections\.apk/);
  assert.match(landingSource, /pwa\.platform === "android"/);
  assert.match(landingSource, /window\.location\.assign\(pwa\.androidApkUrl\)/);
  assert.match(bannerSource, /pwa\.platform === "android"/);
  assert.match(bannerSource, /window\.location\.assign\(pwa\.androidApkUrl\)/);
});

test("iOS install flow remains PWA guidance and is not redirected to APK", async () => {
  const landingSource = await readFile(
    "src/features/customer/CustomerInstallLandingPage.tsx",
    "utf8",
  );

  assert.match(landingSource, /pwa\.platform === "ios"/);
  assert.match(landingSource, /Add to Home Screen/);
  assert.doesNotMatch(landingSource, /ios[\s\S]*premium-collections\.apk/i);
});
