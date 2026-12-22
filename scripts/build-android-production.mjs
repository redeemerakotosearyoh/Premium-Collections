import { spawnSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { delimiter, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const androidRoot = join(projectRoot, "android");
const productionOrigin = "https://premium-collections.onrender.com";
const mode = process.argv[2] ?? "debug";
const signingVariables = [
  "ANDROID_KEYSTORE_PATH",
  "ANDROID_KEYSTORE_PASSWORD",
  "ANDROID_KEY_ALIAS",
  "ANDROID_KEY_PASSWORD",
];

if (mode !== "debug" && mode !== "release") {
  fail("Choose either the debug or release build.");
}

const environment = { ...process.env };
environment.CAPACITOR_SERVER_URL = productionOrigin;
environment.VITE_API_BASE_URL = productionOrigin;
delete environment.ANDROID_TEST_APP_ORIGIN;
environment.JAVA_HOME = resolveJavaHome(environment.JAVA_HOME);
environment.PATH = `${join(environment.JAVA_HOME, "bin")}${delimiter}${environment.PATH ?? ""}`;
environment.ANDROID_HOME = resolveAndroidSdk(
  environment.ANDROID_HOME ?? environment.ANDROID_SDK_ROOT,
);
environment.ANDROID_SDK_ROOT = environment.ANDROID_HOME;

if (mode === "release") {
  const missingSigningVariables = signingVariables.filter(
    (name) => !environment[name]?.trim(),
  );
  if (missingSigningVariables.length > 0) {
    fail(
      `A signed release requires these environment variable names: ${missingSigningVariables.join(", ")}.`,
    );
  }

  const keystorePath = resolve(environment.ANDROID_KEYSTORE_PATH);
  const relativeKeystorePath = relative(projectRoot, keystorePath);
  const keystoreIsInsideProject =
    relativeKeystorePath === "" ||
    (relativeKeystorePath !== ".." &&
      !relativeKeystorePath.startsWith(`..${sep}`) &&
      !isAbsolute(relativeKeystorePath));
  if (keystoreIsInsideProject) {
    fail("Keep the Android release keystore outside the project directory.");
  }
  if (!existsSync(keystorePath) || !statSync(keystorePath).isFile()) {
    fail("The configured Android release keystore file was not found.");
  }
}

await assertProductionBackendReady();
run("Build the React application", process.execPath, [
  process.env.npm_execpath,
  "run",
  "build",
]);
verifyBuiltProductionApiOrigin();
run("Sync the Android app to the production Render origin", process.execPath, [
  join(projectRoot, "node_modules", "@capacitor", "cli", "bin", "capacitor"),
  "sync",
  "android",
]);
verifySyncedProductionConfiguration();

const gradleTasks =
  mode === "release"
    ? [
        ":app:testDebugUnitTest",
        ":app:assembleRelease",
        ":app:bundleRelease",
      ]
    : [":app:testDebugUnitTest", ":app:assembleDebug"];
const gradleOptions = [
  "--no-daemon",
  "--max-workers=1",
  "-Dorg.gradle.jvmargs=-Xmx768m",
];
const gradleWrapper =
  process.platform === "win32" ? "gradlew.bat" : "./gradlew";
const gradleCommand =
  process.platform === "win32"
    ? process.env.ComSpec || "cmd.exe"
    : gradleWrapper;
const gradleArguments =
  process.platform === "win32"
    ? [
        "/d",
        "/s",
        "/c",
        `${gradleWrapper} ${gradleTasks.join(" ")} ${gradleOptions.join(" ")}`,
      ]
    : [...gradleTasks, ...gradleOptions];
run("Build the Android package", gradleCommand, gradleArguments, androidRoot);

console.log(`Capacitor Android app configured for ${productionOrigin}.`);
if (mode === "debug") {
  console.log("Debug APK: android/app/build/outputs/apk/debug/app-debug.apk");
} else {
  console.log("Signed release APK: android/app/build/outputs/apk/release/app-release.apk");
  console.log("Signed release bundle: android/app/build/outputs/bundle/release/app-release.aab");
}

async function assertProductionBackendReady() {
  for (const [path, expectedStatus] of [
    ["/api/health/live", "alive"],
    ["/api/health/ready", "ready"],
  ]) {
    const url = `${productionOrigin}${path}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 90_000);
    try {
      const response = await fetch(url, {
        method: "GET",
        cache: "no-store",
        redirect: "manual",
        signal: controller.signal,
      });
      if (
        response.status !== 200 ||
        response.redirected ||
        (response.url && new URL(response.url).origin !== productionOrigin)
      ) {
        fail(`Production health check failed at ${url} (HTTP ${response.status}).`);
      }
      const payload = await response.json();
      if (payload?.status !== expectedStatus) {
        fail(`Production health check at ${url} returned an unexpected response.`);
      }
      console.log(`Verified ${url}: ${expectedStatus}.`);
    } finally {
      clearTimeout(timeout);
    }
  }
}

function verifyBuiltProductionApiOrigin() {
  const assetsPath = join(projectRoot, "dist", "assets");
  if (!existsSync(assetsPath)) {
    fail("The frontend build did not create its assets directory.");
  }
  const javascriptFiles = readdirSync(assetsPath).filter((name) =>
    name.endsWith(".js"),
  );
  if (javascriptFiles.length === 0) {
    fail("The frontend build did not create JavaScript application assets.");
  }

  const javascript = javascriptFiles
    .map((name) => readFileSync(join(assetsPath, name), "utf8"))
    .join("\n");
  if (!javascript.includes(productionOrigin)) {
    fail("The frontend bundle does not contain the explicit production API origin.");
  }
  if (javascript.includes(".trycloudflare.com")) {
    fail("The frontend bundle still contains a temporary Cloudflare test origin.");
  }
  console.log(`Verified frontend API origin: ${productionOrigin}.`);
}

function verifySyncedProductionConfiguration() {
  const configPath = join(
    androidRoot,
    "app",
    "src",
    "main",
    "assets",
    "capacitor.config.json",
  );
  if (!existsSync(configPath)) {
    fail("Capacitor sync did not create its Android configuration.");
  }

  let config;
  try {
    config = JSON.parse(readFileSync(configPath, "utf8"));
  } catch {
    fail("Capacitor sync produced an invalid Android configuration.");
  }
  if (
    config?.appId !== "gh.premiumcollections.live" ||
    config?.server?.url !== productionOrigin ||
    config?.server?.androidScheme !== "https"
  ) {
    fail("Capacitor sync did not configure the expected production app origin.");
  }
}

function run(label, command, args, cwd = projectRoot) {
  if (!command) {
    fail("Run this command through the project npm script.");
  }
  console.log(`${label}...`);
  const result = spawnSync(command, args, {
    cwd,
    env: environment,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) {
    fail(`${label} could not start: ${result.error.message}`);
  }
  if (result.status !== 0) {
    process.exit(result.status ?? 1);
  }
}

function resolveJavaHome(configuredJavaHome) {
  const candidates = [
    configuredJavaHome,
    ...findUserJdks(),
    process.platform === "win32"
      ? join(process.env.ProgramFiles ?? "C:\\Program Files", "Android", "Android Studio", "jbr")
      : "",
  ].filter(Boolean);

  for (const candidate of candidates) {
    const javaExecutable = join(candidate, "bin", process.platform === "win32" ? "java.exe" : "java");
    const compilerExecutable = join(
      candidate,
      "bin",
      process.platform === "win32" ? "javac.exe" : "javac",
    );
    if (!existsSync(javaExecutable) || !existsSync(compilerExecutable)) {
      continue;
    }
    const versionResult = spawnSync(javaExecutable, ["-version"], {
      encoding: "utf8",
      windowsHide: true,
    });
    const versionOutput = `${versionResult.stdout ?? ""}\n${versionResult.stderr ?? ""}`;
    if (versionResult.status === 0 && /version "21(?:\.|")/.test(versionOutput)) {
      return resolve(candidate);
    }
  }

  fail("Install JDK 21 or set JAVA_HOME to a JDK 21 installation.");
}

function findUserJdks() {
  const jdksDirectory = join(process.env.USERPROFILE ?? process.env.HOME ?? "", ".jdks");
  if (!existsSync(jdksDirectory)) {
    return [];
  }
  return readdirSync(jdksDirectory)
    .filter((name) => /^jdk-21(?:[.-]|$)/.test(name))
    .map((name) => join(jdksDirectory, name));
}

function resolveAndroidSdk(configuredSdkPath) {
  const homeDirectory = process.env.USERPROFILE ?? process.env.HOME ?? "";
  const candidates = [
    configuredSdkPath,
    process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "Android", "Sdk")
      : "",
    process.platform === "win32"
      ? join(homeDirectory, "AppData", "Local", "Android", "Sdk")
      : join(homeDirectory, "Android", "Sdk"),
  ].filter(Boolean);

  const sdkPath = candidates.find(
    (candidate) =>
      existsSync(join(candidate, "platforms")) &&
      existsSync(join(candidate, "build-tools")),
  );
  if (!sdkPath) {
    fail(
      "Install the Android SDK or set ANDROID_HOME to its SDK directory.",
    );
  }
  return resolve(sdkPath);
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
