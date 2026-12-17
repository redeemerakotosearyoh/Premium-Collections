import type { CapacitorConfig } from "@capacitor/cli";

const serverUrl = process.env.CAPACITOR_SERVER_URL?.trim();
if (serverUrl) {
  const parsedServerUrl = new URL(serverUrl);
  if (
    parsedServerUrl.protocol !== "https:" ||
    parsedServerUrl.username ||
    parsedServerUrl.password
  ) {
    throw new Error("CAPACITOR_SERVER_URL must be an HTTPS application URL.");
  }
}

const config: CapacitorConfig = {
  appId: "gh.premiumcollections.live",
  appName: "Premium Collections",
  webDir: "dist",
  server: {
    androidScheme: "https",
    ...(serverUrl ? { url: serverUrl } : {}),
  },
};

export default config;
