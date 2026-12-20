import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";
import {
  getBufferingRecoveryDelayMs,
  isRetryableYouTubePlayerState,
  shouldShowBufferingRecoveryStatus,
  shouldShowInitialPlaybackOverlay,
} from "../../src/features/live/youtubeLivePlaybackPolicy.js";
import {
  canCustomerEnterLiveSession,
  canCustomerRemainInLiveSession,
} from "../../src/features/live/sharedLiveSessionContext.ts";
import { buildYouTubeEmbedUrl } from "../../src/features/live/youtubeLiveUrl.ts";

const playerStates = {
  UNSTARTED: -1,
  PAUSED: 2,
  BUFFERING: 3,
  CUED: 5,
};

test("only initial states show the full connecting overlay", () => {
  assert.equal(shouldShowInitialPlaybackOverlay("checking"), true);
  assert.equal(shouldShowInitialPlaybackOverlay("ready"), true);
  assert.equal(shouldShowInitialPlaybackOverlay("buffering"), false);
  assert.equal(shouldShowInitialPlaybackOverlay("playing"), false);
  assert.equal(shouldShowBufferingRecoveryStatus("buffering"), true);
  assert.equal(shouldShowBufferingRecoveryStatus("playing"), false);
});

test("buffering is not interpreted as a retryable paused state", () => {
  assert.equal(
    isRetryableYouTubePlayerState(playerStates.BUFFERING, playerStates),
    false,
  );
  assert.equal(
    isRetryableYouTubePlayerState(playerStates.PAUSED, playerStates),
    true,
  );
  assert.equal(
    isRetryableYouTubePlayerState(playerStates.CUED, playerStates),
    true,
  );
});

test("sustained buffering triggers bounded recovery after its delay and cooldown", () => {
  assert.equal(getBufferingRecoveryDelayMs(0, 0, null), 30_000);
  assert.equal(getBufferingRecoveryDelayMs(0, 12_000, null), 18_000);
  assert.equal(getBufferingRecoveryDelayMs(1, 25_000, 10_000), 20_000);
  assert.equal(getBufferingRecoveryDelayMs(3, 60_000, 60_000), null);
});

test("verified buffering remains in the active live room", () => {
  const session = {
    sessionId: "61109029-4046-42fb-8447-3900856a8c1e",
    videoId: "dQw4w9WgXcQ",
    status: "live",
    readinessEpoch: 1,
    entryVerification: "youtube-confirmed",
    playbackStatus: "buffering",
    playbackReady: true,
    startedAt: "2026-12-10T00:00:00.000Z",
    endedAt: null,
    updatedAt: "2026-12-10T00:00:00.000Z",
    updatedBy: "business-owner",
  };

  assert.equal(canCustomerEnterLiveSession(session), true);
  assert.equal(canCustomerRemainInLiveSession(session), true);
  assert.equal(
    canCustomerEnterLiveSession({
      ...session,
      entryVerification: null,
    }),
    true,
  );
  assert.equal(
    canCustomerEnterLiveSession({
      ...session,
      status: "offline",
    }),
    false,
  );
});

test("embed configuration starts muted for stable browser autoplay", () => {
  const embedUrl = new URL(
    buildYouTubeEmbedUrl("dQw4w9WgXcQ", "https://premium.example"),
  );
  assert.equal(embedUrl.searchParams.get("mute"), "1");
  assert.equal(embedUrl.searchParams.get("autoplay"), "1");
  assert.equal(embedUrl.searchParams.get("playsinline"), "1");
  assert.equal(embedUrl.searchParams.get("controls"), "0");
  assert.equal(embedUrl.searchParams.get("disablekb"), "1");
  assert.equal(embedUrl.searchParams.get("fs"), "0");
});

test("stream appearance applies iframe saturation and contrast without recreating the player", async () => {
  const playerSource = await readFile(
    new URL("../../src/features/live/YouTubeLivePlayer.tsx", import.meta.url),
    "utf8",
  );
  assert.match(playerSource, /saturate\(\$\{appearance\.saturation \/ 100\}\)/);
  assert.match(playerSource, /contrast\(\$\{appearance\.clarity \/ 100\}\)/);
  assert.doesNotMatch(playerSource, /seekTo|loadVideoById|cueVideoById/);
});

test("individual comment entries and names have no translucent backgrounds", async () => {
  const css = await readFile(
    new URL("../../src/styles/index.css", import.meta.url),
    "utf8",
  );
  const commentEntryRules = [
    ...css.matchAll(/\.live-comments-feed li(?:\.live-comment-entry)?\s*\{[^}]*\}/g),
  ];
  assert.ok(commentEntryRules.length >= 2);
  for (const match of commentEntryRules) {
    assert.doesNotMatch(match[0], /backdrop-filter:\s*blur/i);
    assert.doesNotMatch(match[0], /background:\s*(?:rgb|linear-gradient|#)/i);
  }
  assert.doesNotMatch(
    css,
    /\.live-comment-entry__name\s*\{[^}]*background:\s*(?:rgb|linear-gradient|#)/,
  );
});

test("shared comment surfaces and live overlays have no panel backgrounds", async () => {
  const [css, component] = await Promise.all([
    readFile(
      new URL("../../src/styles/index.css", import.meta.url),
      "utf8",
    ),
    readFile(
      new URL(
        "../../src/features/customer/components/CustomerCommentsPanel.tsx",
        import.meta.url,
      ),
      "utf8",
    ),
  ]);
  const commentSurfaceRules = [
    ...css.matchAll(/\.live-comments-(?:overlay|feed)\s*\{([^}]*)\}/g),
  ];
  assert.ok(commentSurfaceRules.length > 0);
  for (const [, declarations] of commentSurfaceRules) {
    const backgrounds = declarations.match(/background(?:-color)?\s*:[^;]+;/g) ?? [];
    for (const background of backgrounds) {
      assert.match(background, /:\s*transparent\s*;/i);
    }
  }
  assert.doesNotMatch(
    css,
    /\.customer-live-info,\s*\.studio-comments-panel\s*\{[^}]*background:\s*linear-gradient/i,
  );
  assert.doesNotMatch(
    css,
    /\.customer-live-info,\s*\.studio-comments-panel,\s*\.developer-live-studio__side\s*\{[^}]*background:\s*linear-gradient/i,
  );
  assert.doesNotMatch(
    css,
    /\.developer-live-studio__side\s*\{[^}]*background:\s*linear-gradient/i,
  );
  assert.doesNotMatch(
    component,
    /className="live-comments-(?:overlay|feed)[^"]*\b(?:bg-charcoal|border-t|border-white\/15)\b/,
  );
});
