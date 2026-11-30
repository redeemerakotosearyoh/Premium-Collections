import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";

const source = await readFile(
  new URL("../../src/features/live/youtubeLiveUrl.ts", import.meta.url),
  "utf8",
);
const compiled = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022,
  },
}).outputText;
const { parseYouTubeLiveUrl } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
);

test("YouTube Live URL parser accepts supported URL forms and ignores tracking parameters", () => {
  const videoId = "dQw4w9WgXcQ";
  assert.equal(
    parseYouTubeLiveUrl(`https://www.youtube.com/watch?v=${videoId}&feature=share`),
    videoId,
  );
  assert.equal(parseYouTubeLiveUrl(`https://youtu.be/${videoId}?si=tracking`), videoId);
  assert.equal(parseYouTubeLiveUrl(`https://www.youtube.com/live/${videoId}`), videoId);
  assert.equal(parseYouTubeLiveUrl(`https://www.youtube.com/embed/${videoId}`), videoId);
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
  assert.equal(parseYouTubeLiveUrl("not a URL"), null);
});
