import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildLiveInvitationUrl } from "../../src/features/customer/liveRoomLinks.ts";
import { getCustomerNotificationTarget } from "../../src/features/live/customerAutoEntry.ts";

test("the shared live invitation URL is canonical on the configured app origin", () => {
  const invitationUrl = new URL(buildLiveInvitationUrl());

  assert.equal(invitationUrl.origin, "https://premium-collections.onrender.com");
  assert.equal(invitationUrl.pathname, "/live");
  assert.equal(invitationUrl.search, "");
  assert.equal(
    getCustomerNotificationTarget(invitationUrl.pathname, invitationUrl.search)
      ?.invalid,
    false,
  );
});

test("the installed PWA launches at the invitation and prefers supported link capture", () => {
  const manifest = JSON.parse(
    readFileSync(
      new URL("../../public/manifest.webmanifest", import.meta.url),
      "utf8",
    ),
  );

  assert.equal(manifest.start_url, "/live");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.handle_links, "preferred");
});
