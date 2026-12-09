import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { buildLiveRoomUrl } from "../../src/features/customer/liveRoomLinks.ts";
import { getCustomerNotificationTarget } from "../../src/features/live/customerAutoEntry.ts";

test("live invitation URLs use the active session and the current app origin", () => {
  const sessionId = "4bc018f1-2047-4f4a-9c0e-2b9d0206a145";
  const invitationUrl = new URL(
    buildLiveRoomUrl("abcDEF_1234", sessionId, "https://shop.example"),
  );

  assert.equal(invitationUrl.origin, "https://shop.example");
  assert.equal(invitationUrl.pathname, "/live/abcDEF_1234");
  assert.equal(invitationUrl.searchParams.get("sessionId"), sessionId);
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
