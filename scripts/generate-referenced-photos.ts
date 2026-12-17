#!/usr/bin/env node
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

/**
 * The photo fields this build helper needs from a committed Contribution.
 */
export interface ContributionRecord {
  photo: string;
}

/**
 * Every photo object that a set of Contributions points at.
 *
 * Standalone TypeScript with no app or tool imports: this runs as a build step
 * directly under Node 22.18+ type stripping.
 */
export function collectReferencedPhotos(
  contributions: readonly ContributionRecord[],
): string[] {
  return [...new Set(contributions.map((contribution) => contribution.photo))];
}

export function readContributions(dataRoot: string): ContributionRecord[] {
  if (!statSync(dataRoot, { throwIfNoEntry: false })?.isDirectory()) return [];

  return readdirSync(dataRoot).flatMap((submissionId) => {
    const submissionPath = path.join(dataRoot, submissionId);
    if (!statSync(submissionPath).isDirectory()) return [];

    return readdirSync(submissionPath)
      .filter((file) => file.endsWith(".json"))
      .map(
        (file) =>
          JSON.parse(
            readFileSync(path.join(submissionPath, file), "utf8"),
          ) as ContributionRecord,
      );
  });
}

/**
 * Publishes the list of photo objects that committed Contributions point at, so
 * the cleanup endpoint can tell a photo that is merely awaiting review from one
 * whose Contribution was rejected.
 *
 * It is generated on every build rather than committed, so it always matches
 * the Contributions that this deployment is actually publishing.
 */
export function generateReferencedPhotos({
  dataRoot,
  outFile,
}: {
  dataRoot: string;
  outFile: string;
}): number {
  const contributions = readContributions(dataRoot);

  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(
    outFile,
    `${JSON.stringify({ photos: collectReferencedPhotos(contributions) }, null, 2)}\n`,
  );

  return contributions.length;
}

const isMain =
  process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMain) {
  const appRoot = path.resolve(import.meta.dirname, "..");
  const outFile = path.resolve(
    process.argv[2] ??
      path.join(appRoot, "build/client/referenced-photos.json"),
  );

  const count = generateReferencedPhotos({
    dataRoot: path.join(appRoot, "data/contributions"),
    outFile,
  });

  console.log(
    `generate-referenced-photos: ${count} contributions → ${path.relative(process.cwd(), outFile)}`,
  );
}
