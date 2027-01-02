import { sectionSlug } from "../../app/lib/contributions.ts";
import { photoUrl, SITE_URL } from "../../app/lib/site.ts";
import {
  isPendingPhotoKey,
  type ValidatedSubmission,
} from "../../app/lib/submission.ts";
import { inlineCode } from "./markdown.ts";

const PHOTO_COUNT_PATTERN = /\b\d+ photo\(s\)\./;
const PHOTO_PREVIEW_LINE =
  /^\s*\[!\[Photo ([1-9][0-9]*)\]\(([^)]+)\)\]\(([^)]+)\)\s*$/;

export function pullRequestBody(
  submission: ValidatedSubmission,
  contributionId: string,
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

  const sectionUrl = `${SITE_URL}/${encodeURIComponent(sectionSlug(submission.section))}`;

  return [
    `Contribution \`${contributionId}\` for **Section ${submission.section}**, ${submission.photos.length} photo(s).`,
    `[Check Section ${submission.section} on bukitjalilstadium.com](${sectionUrl})`,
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
  for (const line of body.split("\n")) {
    const preview = parsePhotoPreviewLine(line);
    if (preview?.photoNumber === photoNumber) return preview.photoKey;
  }
  return null;
}

export function pullRequestBodyHasPhotoCount(body: string): boolean {
  return body
    .split("\n")
    .some(
      (line) =>
        line.startsWith("Contribution ") && PHOTO_COUNT_PATTERN.test(line),
    );
}

/**
 * Removes a rejected photo's preview line and updates the photo count in a
 * Contribution pull request body. Matching is by the exact parsed preview key
 * so a caption that happens to mention the key is untouched. Running it twice
 * with the same count is a no-op; a null key only updates the count.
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

  const lines = body.split("\n").filter((line) => {
    if (deletedPhotoKey === null) return true;
    return parsePhotoPreviewLine(line)?.photoKey !== deletedPhotoKey;
  });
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

  const fallback = /^(Contribution [^\n]*?)(\d+)( photo\(s\)\.)(\s*)$/m;
  if (!fallback.test(joined)) return joined;
  return joined.replace(
    fallback,
    (_, prefix: string, _old: string, suffix: string, trailing: string) =>
      `${prefix}${remainingCount}${suffix}${trailing}`,
  );
}

function parsePhotoPreviewLine(
  line: string,
): { photoNumber: number; photoKey: string } | null {
  const match = PHOTO_PREVIEW_LINE.exec(line);
  if (!match) return null;

  const url = match[2];
  const prefix = photoUrl("");
  if (!url.startsWith(prefix)) return null;

  const photoKey = url.slice(prefix.length);
  if (!isPendingPhotoKey(photoKey)) return null;

  return { photoNumber: Number(match[1]), photoKey };
}
