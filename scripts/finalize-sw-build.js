import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";

const distributionDirectory = resolve("dist");
const workerPath = join(distributionDirectory, "sw.js");
const assetDirectory = join(distributionDirectory, "assets");
const assetNames = (await readdir(assetDirectory)).sort();
const hash = createHash("sha256");

for (const fileName of ["index.html", "manifest.webmanifest"]) {
  hash.update(fileName);
  hash.update(await readFile(join(distributionDirectory, fileName)));
}

for (const assetName of assetNames) {
  const assetPath = join(assetDirectory, assetName);
  hash.update(relative(distributionDirectory, assetPath));
  hash.update(await readFile(assetPath));
}

const worker = await readFile(workerPath, "utf8");
if (!worker.includes('"__BUILD_ID__"')) {
  throw new Error("The service-worker build ID placeholder is missing.");
}
hash.update(worker.replace('"__BUILD_ID__"', ""));
const buildId = hash.digest("hex").slice(0, 20);

await writeFile(
  workerPath,
  worker.replace('"__BUILD_ID__"', JSON.stringify(buildId)),
);
console.log(`Finalized service worker for build ${buildId}.`);
