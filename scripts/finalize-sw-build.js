import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export async function finalizeServiceWorkerBuild(
  distributionDirectory = resolve("dist"),
) {
  const versionPath = resolve(distributionDirectory, "version.json");
  const workerPath = resolve(distributionDirectory, "sw.js");
  const version = JSON.parse(await readFile(versionPath, "utf8"));
  const buildId = version?.buildId;

  if (
    typeof buildId !== "string" ||
    !/^[A-Za-z0-9._-]{1,128}$/.test(buildId)
  ) {
    throw new Error("The application build ID is missing or invalid.");
  }

  const worker = await readFile(workerPath, "utf8");
  const placeholder = '"__BUILD_ID__"';
  if (!worker.includes(placeholder)) {
    throw new Error("The service-worker build ID placeholder is missing.");
  }

  await writeFile(workerPath, worker.replace(placeholder, JSON.stringify(buildId)));
  return buildId;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const buildId = await finalizeServiceWorkerBuild();
  console.log(`Finalized service worker for build ${buildId}.`);
}
