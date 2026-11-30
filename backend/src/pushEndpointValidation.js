import { lookup as dnsLookup } from "node:dns/promises";
import { Agent } from "node:https";
import { BlockList, isIP } from "node:net";

const supportedPushHosts = new Set([
  "fcm.googleapis.com",
  "updates.push.services.mozilla.com",
  "push.services.mozilla.com",
  "web.push.apple.com",
]);

const blockedIpv4Ranges = new BlockList();
for (const [subnet, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
]) {
  blockedIpv4Ranges.addSubnet(subnet, prefix, "ipv4");
}

const globalIpv6Ranges = new BlockList();
globalIpv6Ranges.addSubnet("2000::", 3, "ipv6");

const blockedIpv6Ranges = new BlockList();
for (const [subnet, prefix] of [
  ["2001::", 23],
  ["2001:db8::", 32],
  ["2002::", 16],
  ["3fff::", 20],
]) {
  blockedIpv6Ranges.addSubnet(subnet, prefix, "ipv6");
}

export function isSupportedPushEndpoint(endpoint) {
  if (
    typeof endpoint !== "string" ||
    endpoint.length > 2048 ||
    endpoint !== endpoint.trim() ||
    /[\u0000-\u0020\\]/.test(endpoint)
  ) {
    return false;
  }

  let url;
  try {
    url = new URL(endpoint);
  } catch (error) {
    if (error instanceof TypeError) {
      return false;
    }
    throw error;
  }

  return (
    url.protocol === "https:" &&
    url.port === "" &&
    !url.username &&
    !url.password &&
    !url.hash &&
    url.pathname.length > 1 &&
    supportedPushHosts.has(url.hostname.toLowerCase())
  );
}

export function isValidPushSubscription(subscription) {
  if (
    typeof subscription !== "object" ||
    subscription === null ||
    !isSupportedPushEndpoint(subscription.endpoint) ||
    !isValidPushKey(subscription.keys?.p256dh, 65) ||
    !isValidPushKey(subscription.keys?.auth, 16) ||
    (subscription.expirationTime !== null &&
      subscription.expirationTime !== undefined &&
      (typeof subscription.expirationTime !== "number" ||
        !Number.isFinite(subscription.expirationTime) ||
        subscription.expirationTime < 0))
  ) {
    return false;
  }
  if (
    Object.keys(subscription).some(
      (key) => !["endpoint", "expirationTime", "keys"].includes(key),
    ) ||
    Object.keys(subscription.keys).some(
      (key) => !["p256dh", "auth"].includes(key),
    )
  ) {
    return false;
  }
  return true;
}

export function isPublicPushDestination(address) {
  const family = isIP(address);
  if (family === 4) {
    return !blockedIpv4Ranges.check(address, "ipv4");
  }
  if (family === 6) {
    return (
      globalIpv6Ranges.check(address, "ipv6") &&
      !blockedIpv6Ranges.check(address, "ipv6")
    );
  }
  return false;
}

export async function resolveTrustedPushAddresses(
  hostname,
  lookupAll = (host) => dnsLookup(host, { all: true, verbatim: true }),
) {
  if (!supportedPushHosts.has(hostname.toLowerCase())) {
    throw new Error("The push provider destination is not trusted.");
  }
  const addresses = await lookupAll(hostname);
  if (
    !Array.isArray(addresses) ||
    addresses.length === 0 ||
    addresses.some(
      (entry) =>
        !entry ||
        typeof entry.address !== "string" ||
        isIP(entry.address) !== entry.family ||
        !isPublicPushDestination(entry.address),
    )
  ) {
    throw new Error("The push provider destination is not public.");
  }
  return addresses;
}

export function createTrustedPushAgent({
  lookupAll = (hostname) => dnsLookup(hostname, { all: true, verbatim: true }),
} = {}) {
  return new Agent({
    keepAlive: false,
    lookup(hostname, options, callback) {
      if (!supportedPushHosts.has(hostname.toLowerCase())) {
        callback(new Error("The push provider destination is not trusted."));
        return;
      }

      resolveTrustedPushAddresses(hostname, lookupAll)
        .then((addresses) => {
          if (options?.all) {
            callback(null, addresses);
          } else {
            callback(null, addresses[0].address, addresses[0].family);
          }
        })
        .catch(() => {
          callback(new Error("The push provider destination could not be verified."));
        });
    },
  });
}

function isValidPushKey(value, expectedBytes) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]+$/.test(value)) {
    return false;
  }
  const decoded = Buffer.from(value, "base64url");
  return decoded.length === expectedBytes && decoded.toString("base64url") === value;
}
