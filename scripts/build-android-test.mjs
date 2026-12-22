import { spawnSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  statSync,
} from "node:fs";
import { inflateRawSync } from "node:zlib";
import {
  delimiter,
  dirname,
  join,
  resolve,
} from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { normalizeTestOrigin } from "./androidTestOrigin.mjs";

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const androidRoot = join(projectRoot, "android");
const applicationId = "gh.premiumcollections.live";
const apkPath = join(
  androidRoot,
  "app",
  "build",
  "outputs",
  "apk",
  "debug",
  "app-debug.apk",
);

export async function assertIntegrationBackendReachable(
  origin,
  fetchImpl = fetch,
) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetchImpl(`${origin}/api/health/live`, {
      method: "GET",
      cache: "no-store",
      redirect: "manual",
      signal: controller.signal,
    });
    if (
      response.status !== 200 ||
      response.redirected ||
      (response.url &&
        new URL(response.url).origin !== new URL(origin).origin)
    ) {
      throw new Error(
        `The test backend health check failed at ${origin}/api/health/live (HTTP ${response.status}).`,
      );
    }
    const payload = await response.json();
    if (payload?.status !== "alive") {
      throw new Error(
        "The configured test origin did not return the integration backend liveness response.",
      );
    }
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith("The test backend") ||
        error.message.startsWith("The configured test origin"))
    ) {
      throw error;
    }
    throw new Error(
      `The integration backend at ${origin} could not be reached. Start the isolated integration backend and expose it at the configured HTTPS test origin.`,
      { cause: error },
    );
  } finally {
    clearTimeout(timeout);
  }
}

function readZipEntries(filePath) {
  const archive = readFileSync(filePath);
  const minimumEndOffset = Math.max(0, archive.length - 22 - 0xffff);
  let endOffset = -1;
  for (let offset = archive.length - 22; offset >= minimumEndOffset; offset -= 1) {
    if (archive.readUInt32LE(offset) === 0x06054b50) {
      endOffset = offset;
      break;
    }
  }
  if (endOffset < 0) {
    throw new Error("The generated Android APK is not a readable ZIP archive.");
  }

  const entryCount = archive.readUInt16LE(endOffset + 10);
  let offset = archive.readUInt32LE(endOffset + 16);
  const entries = new Map();
  for (let index = 0; index < entryCount; index += 1) {
    if (archive.readUInt32LE(offset) !== 0x02014b50) {
      throw new Error("The generated Android APK has an invalid ZIP directory.");
    }
    const compressionMethod = archive.readUInt16LE(offset + 10);
    const compressedSize = archive.readUInt32LE(offset + 20);
    const uncompressedSize = archive.readUInt32LE(offset + 24);
    const fileNameLength = archive.readUInt16LE(offset + 28);
    const extraLength = archive.readUInt16LE(offset + 30);
    const commentLength = archive.readUInt16LE(offset + 32);
    const localHeaderOffset = archive.readUInt32LE(offset + 42);
    const name = archive
      .subarray(offset + 46, offset + 46 + fileNameLength)
      .toString("utf8");
    entries.set(name, {
      archive,
      compressionMethod,
      compressedSize,
      uncompressedSize,
      localHeaderOffset,
    });
    offset += 46 + fileNameLength + extraLength + commentLength;
  }
  return entries;
}

function readZipEntry(entry, name) {
  const { archive, compressionMethod, compressedSize, localHeaderOffset } =
    entry;
  if (archive.readUInt32LE(localHeaderOffset) !== 0x04034b50) {
    throw new Error(`The APK entry ${name} has an invalid local header.`);
  }
  const fileNameLength = archive.readUInt16LE(localHeaderOffset + 26);
  const extraLength = archive.readUInt16LE(localHeaderOffset + 28);
  const dataOffset = localHeaderOffset + 30 + fileNameLength + extraLength;
  const compressed = archive.subarray(dataOffset, dataOffset + compressedSize);
  if (compressionMethod === 0) {
    return compressed;
  }
  if (compressionMethod === 8) {
    return inflateRawSync(compressed);
  }
  throw new Error(
    `The APK entry ${name} uses unsupported ZIP compression ${compressionMethod}.`,
  );
}

function runCapture(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      result.error?.message ||
        result.stderr ||
        `${command} exited with status ${result.status}.`,
    );
  }
  return result.stdout;
}

export function verifyAndroidTestApk(filePath, expectedOrigin, aaptPath) {
  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    throw new Error(`The Android debug APK was not created: ${filePath}`);
  }
  const entries = readZipEntries(filePath);
  const configName = "assets/capacitor.config.json";
  const indexName = "assets/public/index.html";
  const configEntry = entries.get(configName);
  const indexEntry = entries.get(indexName);
  if (!configEntry || !indexEntry) {
    throw new Error(
      "The APK is incomplete: it must contain Capacitor config and assets/public/index.html.",
    );
  }

  let capacitorConfig;
  try {
    capacitorConfig = JSON.parse(readZipEntry(configEntry, configName));
  } catch (error) {
    throw new Error("The APK Capacitor configuration is missing or invalid.", {
      cause: error,
    });
  }
  if (
    capacitorConfig?.appId !== applicationId ||
    capacitorConfig?.server?.androidScheme !== "https" ||
    normalizeTestOrigin(capacitorConfig?.server?.url) !== expectedOrigin
  ) {
    throw new Error(
      "The APK Capacitor configuration does not use the validated test app origin.",
    );
  }

  const webAssetNames = [...entries.keys()].filter((name) =>
    name.startsWith("assets/public/"),
  );
  const javascriptNames = webAssetNames.filter((name) =>
    name.endsWith(".js"),
  );
  const stylesheetNames = webAssetNames.filter((name) =>
    name.endsWith(".css"),
  );
  if (javascriptNames.length === 0 || stylesheetNames.length === 0) {
    throw new Error(
      "The APK is missing the compiled Premium Collections JavaScript or stylesheet assets.",
    );
  }

  const html = readZipEntry(indexEntry, indexName).toString("utf8");
  const referencedAssets = [
    ...html.matchAll(/(?:src|href)=["']([^"']+)["']/g),
  ]
    .map((match) => match[1])
    .filter((value) => value.startsWith("/assets/") || value.startsWith("assets/"))
    .map((value) => `assets/public/${value.replace(/^\/+/, "")}`);
  if (
    referencedAssets.length === 0 ||
    referencedAssets.some((name) => !entries.has(name))
  ) {
    throw new Error(
      "The APK index does not resolve to its packaged JavaScript and stylesheet assets.",
    );
  }

  let hasExplicitApiOrigin = false;
  for (const name of javascriptNames) {
    const contents = readZipEntry(entries.get(name), name).toString("utf8");
    if (contents.includes("premium-collections.onrender.com")) {
      throw new Error(
        "The APK web application contains the production Render origin.",
      );
    }
    if (contents.includes(expectedOrigin)) {
      hasExplicitApiOrigin = true;
    }
  }
  if (!hasExplicitApiOrigin) {
    throw new Error(
      "The APK JavaScript does not contain its explicit test API origin.",
    );
  }

  const badging = runCapture(aaptPath, ["dump", "badging", filePath], projectRoot);
  const packageName = badging.match(/^package: name='([^']+)'/m)?.[1];
  if (packageName !== applicationId) {
    throw new Error(
      `The APK package is ${packageName ?? "unknown"}; expected ${applicationId}.`,
    );
  }

  return {
    apkPath: filePath,
    packageName,
    backendOrigin: expectedOrigin,
    webAssetCount: webAssetNames.length,
    javascriptAssetCount: javascriptNames.length,
    stylesheetAssetCount: stylesheetNames.length,
  };
}

async function buildTestApk() {
  const environment = { ...process.env };
  const testOrigin = normalizeTestOrigin(environment.ANDROID_TEST_APP_ORIGIN);
  if (
    environment.CAPACITOR_SERVER_URL?.trim() &&
    normalizeTestOrigin(environment.CAPACITOR_SERVER_URL) !== testOrigin
  ) {
    throw new Error(
      "CAPACITOR_SERVER_URL conflicts with ANDROID_TEST_APP_ORIGIN. Clear the override and use only the test origin.",
    );
  }

  await assertIntegrationBackendReachable(testOrigin);
  environment.CAPACITOR_SERVER_URL = testOrigin;
  environment.VITE_API_BASE_URL = testOrigin;
  environment.JAVA_HOME = resolveJavaHome(environment.JAVA_HOME);
  environment.PATH = `${join(environment.JAVA_HOME, "bin")}${delimiter}${environment.PATH ?? ""}`;
  environment.ANDROID_HOME = resolveAndroidSdk(
    environment.ANDROID_HOME ?? environment.ANDROID_SDK_ROOT,
  );
  environment.ANDROID_SDK_ROOT = environment.ANDROID_HOME;

  const npmCli = environment.npm_execpath;
  if (!npmCli) {
    throw new Error("Run this command through npm: npm run android:build:test.");
  }
  run("Build frontend with the explicit test API origin", process.execPath, [
    npmCli,
    "run",
    "build",
  ], projectRoot, environment);
  run("Sync frontend and test origin into Capacitor Android", process.execPath, [
    join(projectRoot, "node_modules", "@capacitor", "cli", "bin", "capacitor"),
    "sync",
    "android",
  ], projectRoot, environment);

  const syncedConfigPath = join(
    androidRoot,
    "app",
    "src",
    "main",
    "assets",
    "capacitor.config.json",
  );
  const syncedWebRoot = join(
    androidRoot,
    "app",
    "src",
    "main",
    "assets",
    "public",
  );
  if (
    !existsSync(syncedConfigPath) ||
    !existsSync(join(syncedWebRoot, "index.html"))
  ) {
    throw new Error(
      "Capacitor sync did not create its Android config and web application assets.",
    );
  }
  const syncedConfig = JSON.parse(readFileSync(syncedConfigPath, "utf8"));
  if (
    normalizeTestOrigin(syncedConfig?.server?.url) !== testOrigin ||
    syncedConfig?.server?.androidScheme !== "https"
  ) {
    throw new Error(
      "Capacitor sync produced an Android config that does not match the test origin.",
    );
  }

  const gradleTasks = [
    ":app:testDebugUnitTest",
    ":app:assembleDebug",
  ];
  const gradleOptions = [
    "--no-daemon",
    "--max-workers=1",
    "-Dorg.gradle.jvmargs=-Xmx768m",
  ];
  const gradleWrapper =
    process.platform === "win32" ? "gradlew.bat" : "./gradlew";
  const gradleCommand =
    process.platform === "win32"
      ? environment.ComSpec || "cmd.exe"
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
  run(
    "Run Android unit tests and assemble test debug APK",
    gradleCommand,
    gradleArguments,
    androidRoot,
    environment,
  );

  const aaptPath = resolveAapt(environment.ANDROID_HOME);
  const result = verifyAndroidTestApk(apkPath, testOrigin, aaptPath);
  console.log("Verified integration-test APK:");
  console.log(JSON.stringify(result, null, 2));
}

function run(label, command, args, cwd, environment) {
  console.log(`${label}...`);
  const result = spawnSync(command, args, {
    cwd,
    env: environment,
    stdio: "inherit",
    windowsHide: true,
  });
  if (result.error) {
    throw new Error(`${label} could not start: ${result.error.message}`);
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
    const javaExecutable = join(
      candidate,
      "bin",
      process.platform === "win32" ? "java.exe" : "java",
    );
    const compilerExecutable = join(
      candidate,
      "bin",
      process.platform === "win32" ? "javac.exe" : "javac",
    );
    if (!existsSync(javaExecutable) || !existsSync(compilerExecutable)) {
      continue;
    }
    const result = spawnSync(javaExecutable, ["-version"], {
      encoding: "utf8",
      windowsHide: true,
    });
    const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
    if (result.status === 0 && /version "21(?:\.|")/.test(output)) {
      return resolve(candidate);
    }
  }
  throw new Error("Install JDK 21 or set JAVA_HOME to a JDK 21 installation.");
}

function findUserJdks() {
  const directory = join(
    process.env.USERPROFILE ?? process.env.HOME ?? "",
    ".jdks",
  );
  if (!existsSync(directory)) {
    return [];
  }
  return readdirSync(directory)
    .filter((name) => /^jdk-21(?:[.-]|$)/.test(name))
    .map((name) => join(directory, name));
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
    throw new Error("Install the Android SDK or set ANDROID_HOME.");
  }
  return resolve(sdkPath);
}

function resolveAapt(sdkPath) {
  const buildToolsRoot = join(sdkPath, "build-tools");
  const versions = readdirSync(buildToolsRoot)
    .filter((name) => existsSync(join(buildToolsRoot, name)))
    .sort((left, right) => right.localeCompare(left, undefined, { numeric: true }));
  const executableName = process.platform === "win32" ? "aapt.exe" : "aapt";
  const aaptPath = versions
    .map((version) => join(buildToolsRoot, version, executableName))
    .find(existsSync);
  if (!aaptPath) {
    throw new Error("Android SDK build-tools must include aapt.");
  }
  return aaptPath;
}

const invokedPath = process.argv[1]
  ? pathToFileURL(resolve(process.argv[1])).href
  : null;
if (invokedPath === import.meta.url) {
  buildTestApk().catch((error) => {
    console.error(error instanceof Error ? error.message : "Android test build failed.");
    process.exitCode = 1;
  });
}
