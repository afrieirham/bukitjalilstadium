import { photoUrl } from "../../app/lib/site.ts";
import {
  isPendingPhotoKey,
  type ValidatedSubmission,
} from "../../app/lib/submission.ts";
import { inlineCode } from "./markdown.ts";

export function pullRequestBody(
  submission: ValidatedSubmission,
  submissionId: string,
): string {
  const photos = submission.photos
    .map((key, index) => {
      const url = photoUrl(key);
      return `[![Photo ${index + 1}](${url})](${url})`;
    })
    .join("\n");

  const details = [
    submission.date ? `- Date: ${inlineCode(submission.date)}` : null,
    submission.row ? `- Row: ${inlineCode(submission.row)}` : null,
    submission.seat ? `- Seat: ${inlineCode(submission.seat)}` : null,
    submission.contributor
      ? `- Contributor: ${inlineCode(submission.contributor.name)}${
          submission.contributor.href
            ? ` (${inlineCode(submission.contributor.href)})`
            : ""
        }`
      : "- Contributor: anonymous",
  ]
    .filter(Boolean)
    .join("\n");

  return [
    `Contribution \`${submissionId}\` for **Section ${submission.section}**, ${submission.photos.length} photo(s).`,
    "",
    "Preview before merging (these links are public but unguessable):",
    photos,
    "",
    details,
    submission.caption ? `\n> ${inlineCode(submission.caption)}` : "",
    "",
    "Delete a photo's file to reject it, then squash-merge to publish the rest.",
  ].join("\n");
}

/**
 * The pending photo key shown for `Photo <n>` in a Contribution pull request
 * body, if that preview line is still present. Used to reconcile a retried
 * delete after the JSON file has already been pushed away.
 */
export function photoKeyFromPullRequestBody(
  body: string,
  photoNumber: number,
): string | null {
  if (!Number.isSafeInteger(photoNumber) || photoNumber < 1) return null;
  const linePattern = new RegExp(
    `^\\s*\\[!\\[Photo ${photoNumber}\\]\\(([^)]+)\\)\\]\\(([^)]+)\\)\\s*$`,
    "m",
  );
  const match = linePattern.exec(body);
  if (!match) return null;

  const url = match[1];
  const prefix = photoUrl("");
  if (!url.startsWith(prefix)) return null;

  const key = url.slice(prefix.length);
  return isPendingPhotoKey(key) ? key : null;
}

export function pullRequestBodyHasPhotoCount(body: string): boolean {
  return /\b\d+ photo\(s\)\./.test(body);
}

/**
 * Removes a rejected photo's preview line and updates the photo count in a
 * Contribution pull request body. Matching is by the exact preview URL so a
 * caption that happens to mention the key is untouched. Running it twice with
 * the same count is a no-op; a null key only updates the count.
 */
export function updatePullRequestBodyForDelete(
  body: string,
  deletedPhotoKey: string | null,
  remainingCount: number,
): string {
  if (!Number.isSafeInteger(remainingCount) || remainingCount < 0) {
    throw new Error(
      `remaining photo count must be a non-negative integer, got ${remainingCount}`,
    );
  }

  const url = deletedPhotoKey === null ? null : photoUrl(deletedPhotoKey);
  const isDeletedPreviewLine = (line: string): boolean => {
    if (url === null) return false;
    const trimmed = line.trim();
    return (
      trimmed.startsWith("[![Photo ") &&
      trimmed.includes(url) &&
      trimmed.endsWith(`](${url})`)
    );
  };

  const lines = body.split("\n").filter((line) => !isDeletedPreviewLine(line));
  const joined = lines.join("\n");
  const heading =
    /^(Contribution `[^`]+` for \*\*Section [^*]+\*\*, )\d+( photo\(s\)\.)$/m;

  if (heading.test(joined)) {
    return joined.replace(
      heading,
      (_, prefix: string, suffix: string) =>
        `${prefix}${remainingCount}${suffix}`,
    );
  }

  if (!pullRequestBodyHasPhotoCount(joined)) return joined;
  return joined.replace(/\b\d+ photo\(s\)\./, `${remainingCount} photo(s).`);
}
