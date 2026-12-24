import { photoUrl } from "../../app/lib/site.ts";
import type { ValidatedSubmission } from "../../app/lib/submission.ts";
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
 * Removes a rejected photo's preview line and updates the photo count in a
 * Contribution pull request body. Matching is by the exact preview URL so a
 * caption that happens to mention the key is untouched. Running it twice with
 * the same count is a no-op.
 */
export function updatePullRequestBodyForDelete(
  body: string,
  deletedPhotoKey: string,
  remainingCount: number,
): string {
  if (!Number.isSafeInteger(remainingCount) || remainingCount < 0) {
    throw new Error(
      `remaining photo count must be a non-negative integer, got ${remainingCount}`,
    );
  }

  const url = photoUrl(deletedPhotoKey);
  const isDeletedPreviewLine = (line: string): boolean => {
    const trimmed = line.trim();
    return (
      trimmed.startsWith("[![Photo ") &&
      trimmed.includes(url) &&
      trimmed.endsWith(`](${url})`)
    );
  };

  const lines = body.split("\n").filter((line) => !isDeletedPreviewLine(line));
  const joined = lines.join("\n");

  if (
    !/^Contribution `[^`]+` for \*\*Section [^*]+\*\*, \d+ photo\(s\)\.$/m.test(
      joined,
    )
  ) {
    return joined;
  }

  return joined.replace(
    /^(Contribution `[^`]+` for \*\*Section [^*]+\*\*, )\d+( photo\(s\)\.)$/m,
    (_, prefix: string, suffix: string) =>
      `${prefix}${remainingCount}${suffix}`,
  );
}
