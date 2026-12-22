import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { normalizeTestOrigin } from "./scripts/androidTestOrigin.mjs";

export default defineConfig(({ mode }) => {
  const environment = loadEnv(mode, process.cwd(), "");
  const configuredBuildId = environment.APP_BUILD_ID?.trim();
  const buildId = configuredBuildId || randomUUID();
  if (!/^[A-Za-z0-9._-]{1,128}$/.test(buildId)) {
    throw new Error("APP_BUILD_ID must contain only letters, numbers, dots, underscores, or hyphens.");
  }
  const proxyTarget =
    environment.DEV_BACKEND_URL?.trim() || "http://127.0.0.1:3001";
  const testAppOrigin = process.env.ANDROID_TEST_APP_ORIGIN?.trim();
  const allowedTestHost = testAppOrigin
    ? new URL(normalizeTestOrigin(testAppOrigin)).hostname
    : null;
  const httpsPfxPath = environment.DEV_HTTPS_PFX?.trim();
  const httpsPfxPassphrase =
    environment.DEV_HTTPS_PFX_PASSPHRASE?.trim();
  const https =
    httpsPfxPath && httpsPfxPassphrase
      ? {
          pfx: readFileSync(httpsPfxPath),
          passphrase: httpsPfxPassphrase,
        }
      : undefined;

  const apiProxy: ProxyOptions = {
    target: proxyTarget,
    configure(proxy) {
      proxy.on("error", (_error, _request, response) => {
        if (!("setHeader" in response)) {
          return;
        }
        if (response.headersSent) {
          response.end();
          return;
        }
        response.statusCode = 502;
        response.setHeader("Content-Type", "application/json");
        response.setHeader("Cache-Control", "no-store");
        response.end(
          JSON.stringify({
            error:
              "The backend is unavailable. Start or restart the Premium Collections backend and try again.",
          }),
        );
      });
    },
  };
  const applicationVersionPlugin: Plugin = {
    name: "application-version",
    apply: "build",
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "version.json",
        source: JSON.stringify({ buildId }),
      });
    },
  };

  return {
    define: {
      __APP_BUILD_ID__: JSON.stringify(buildId),
    },
    plugins: [react(), tailwindcss(), applicationVersionPlugin],
    server: {
      host: "0.0.0.0",
      port: 4173,
      strictPort: true,
      allowedHosts: allowedTestHost ? [allowedTestHost] : [],
      https,
      proxy: {
        "/api": apiProxy,
      },
    },
  };
});
