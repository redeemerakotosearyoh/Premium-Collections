import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { extractYouTubeVideoId } from "../src/youtubeLiveUrl.js";

const source = await readFile(
  new URL("../../src/features/live/youtubeLiveUrl.ts", import.meta.url),
  "utf8",
);
const policySource = await readFile(
  new URL(
    "../../src/features/live/youtubeLivePlaybackPolicy.js",
    import.meta.url,
  ),
  "utf8",
);
const policyModuleUrl = `data:text/javascript;base64,${Buffer.from(
  policySource,
).toString("base64")}`;
const compiled = ts.transpileModule(
  source.replace(
    '"./youtubeLivePlaybackPolicy.js"',
    `"${policyModuleUrl}"`,
  ),
  {
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
    },
  },
).outputText;
const {
  buildYouTubeEmbedUrl,
  getYouTubeVideoIdFromPlayerUrl,
  parseYouTubeLiveUrl,
} = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
);
const {
  getLiveEdgeEstimate,
  isRetryableYouTubePlayerState,
} = await import(policyModuleUrl);

test("backend URL validation extracts supported YouTube video identifiers", () => {
  const videoId = "dQw4w9WgXcQ";
  assert.equal(
    extractYouTubeVideoId(`https://www.youtube.com/watch?v=${videoId}&feature=share`),
    videoId,
  );
  assert.equal(
    extractYouTubeVideoId(`https://www.youtube.com/live/${videoId}?si=tracking`),
    videoId,
  );
  assert.equal(extractYouTubeVideoId(`https://youtu.be/${videoId}`), videoId);
  assert.equal(extractYouTubeVideoId(`https://m.youtube.com/embed/${videoId}`), videoId);
  assert.equal(extractYouTubeVideoId(`www.youtube.com/live/${videoId}`), videoId);
});

test("backend URL validation rejects missing IDs and unsupported URL forms", () => {
  assert.equal(extractYouTubeVideoId("https://www.youtube.com/watch?v="), null);
  assert.equal(extractYouTubeVideoId("https://youtu.be/dQw4w9WgXcQ/extra"), null);
  assert.equal(extractYouTubeVideoId("https://youtube.com/shorts/dQw4w9WgXcQ"), null);
  assert.equal(
    extractYouTubeVideoId("https://youtube.com.evil/watch?v=dQw4w9WgXcQ"),
    null,
  );
  assert.equal(extractYouTubeVideoId("http://youtu.be/dQw4w9WgXcQ"), null);
  assert.equal(
    extractYouTubeVideoId(
      "https://studio.youtube.com/video/dQw4w9WgXcQ/livestreaming",
    ),
    null,
  );
  assert.equal(extractYouTubeVideoId("not a URL"), null);
});

test("YouTube Live URL parser accepts supported URL forms and ignores tracking parameters", () => {
  const videoId = "dQw4w9WgXcQ";
  assert.equal(
    parseYouTubeLiveUrl(`https://www.youtube.com/watch?v=${videoId}&feature=share`),
    videoId,
  );
  assert.equal(parseYouTubeLiveUrl(`https://youtu.be/${videoId}?si=tracking`), videoId);
  assert.equal(parseYouTubeLiveUrl(`https://www.youtube.com/live/${videoId}`), videoId);
  assert.equal(parseYouTubeLiveUrl(`https://www.youtube.com/embed/${videoId}`), videoId);
  assert.equal(parseYouTubeLiveUrl(`youtube.com/live/${videoId}`), videoId);
});

test("YouTube Live URL parser rejects Shorts, invalid IDs, and untrusted URL forms", () => {
  assert.equal(
    parseYouTubeLiveUrl("https://www.youtube.com/shorts/dQw4w9WgXcQ"),
    null,
  );
  assert.equal(parseYouTubeLiveUrl("https://youtube.com/watch?v=short"), null);
  assert.equal(
    parseYouTubeLiveUrl("https://www.youtube.com.evil/watch?v=dQw4w9WgXcQ"),
    null,
  );
  assert.equal(parseYouTubeLiveUrl("http://youtu.be/dQw4w9WgXcQ"), null);
  assert.equal(
    parseYouTubeLiveUrl(
      "https://studio.youtube.com/video/dQw4w9WgXcQ/livestreaming",
    ),
    null,
  );
  assert.equal(parseYouTubeLiveUrl("not a URL"), null);
});

test("YouTube embed URL uses the privacy-enhanced player and app origin", () => {
  const embedUrl = new URL(
    buildYouTubeEmbedUrl("dQw4w9WgXcQ", "https://shop.example"),
  );
  assert.equal(embedUrl.origin, "https://www.youtube-nocookie.com");
  assert.equal(embedUrl.pathname, "/embed/dQw4w9WgXcQ");
  assert.equal(embedUrl.searchParams.get("enablejsapi"), "1");
  assert.equal(embedUrl.searchParams.get("origin"), "https://shop.example");
  assert.equal(embedUrl.searchParams.get("playsinline"), "1");
  assert.equal(embedUrl.searchParams.get("controls"), "0");
  assert.equal(embedUrl.searchParams.get("disablekb"), "1");
  assert.equal(embedUrl.searchParams.get("fs"), "0");
  assert.equal(embedUrl.searchParams.get("autoplay"), "1");
  assert.equal(embedUrl.searchParams.get("mute"), "0");
  assert.equal(embedUrl.searchParams.get("rel"), "0");
  assert.throws(() => buildYouTubeEmbedUrl("invalid", "https://shop.example"), {
    name: "TypeError",
  });
});

test("YouTube player URL validation only accepts supported video URL forms", () => {
  const videoId = "dQw4w9WgXcQ";
  assert.equal(
    getYouTubeVideoIdFromPlayerUrl(
      `https://www.youtube.com/watch?v=${videoId}`,
    ),
    videoId,
  );
  assert.equal(
    getYouTubeVideoIdFromPlayerUrl(
      `https://www.youtube-nocookie.com/embed/${videoId}`,
    ),
    null,
  );
  assert.equal(
    getYouTubeVideoIdFromPlayerUrl(
      `https://www.youtube.com/shorts/${videoId}`,
    ),
    null,
  );
  assert.equal(
    getYouTubeVideoIdFromPlayerUrl(
      `https://youtube.com.evil/watch?v=${videoId}`,
    ),
    null,
  );
  assert.equal(
    getYouTubeVideoIdFromPlayerUrl(
      `https://www.youtube.com:4443/watch?v=${videoId}`,
    ),
    null,
  );
});

test("live-edge estimate only recommends bounded recovery when materially behind", () => {
  assert.equal(getLiveEdgeEstimate(Number.NaN, 120), null);
  assert.equal(getLiveEdgeEstimate(120, 0), null);
  assert.equal(getLiveEdgeEstimate(100, 120)?.isBehind, false);
  assert.deepEqual(getLiveEdgeEstimate(50, 100), {
    driftSeconds: 50,
    isBehind: true,
    targetSeconds: 94,
  });
});

test("YouTube playback recovery handles autoplay-blocked unstarted players", () => {
  const playerStates = {
    UNSTARTED: -1,
    ENDED: 0,
    PLAYING: 1,
    PAUSED: 2,
    BUFFERING: 3,
    CUED: 5,
  };

  assert.equal(
    isRetryableYouTubePlayerState(playerStates.UNSTARTED, playerStates),
    true,
  );
  assert.equal(
    isRetryableYouTubePlayerState(playerStates.PAUSED, playerStates),
    true,
  );
  assert.equal(
    isRetryableYouTubePlayerState(playerStates.CUED, playerStates),
    true,
  );
  assert.equal(
    isRetryableYouTubePlayerState(playerStates.PLAYING, playerStates),
    false,
  );
  assert.equal(
    isRetryableYouTubePlayerState(playerStates.BUFFERING, playerStates),
    false,
  );
});
