/**
 * Pure parsing and planning for reviewer commands handled by CI. Kept free of
 * sharp, S3, git and GitHub so it runs under `vitest run`; the IO half is
 * `scripts/contribution-actions-runner.ts` and
 * `tools/contribution-actions/contribution-actions.ts`.
 *
 * Plain TypeScript with no non-erasable syntax so it also runs directly under
 * Node 22.18+ type stripping.
 */

import { CONTRIBUTIONS_DIR } from "../app/lib/submission.ts";
import { isPendingPhotoKey } from "./pending-photo.ts";

export const COMMAND_USAGE =
  "Use `/rotate <n> left`, `/rotate <n> right`, `/rotate <n> 180`, or `/delete <n>`, one command per comment.";

export type RotationDirection = "left" | "right" | "180";

export type ContributionCommand =
  | {
      kind: "rotate";
      photo: number;
      direction: RotationDirection;
      degrees: 90 | 180;
    }
  | { kind: "delete"; photo: number };

export type CommandParseResult =
  | { status: "command"; command: ContributionCommand }
  | { status: "invalid"; reason: string }
  | { status: "ignored" };

const SUBMISSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const CONTRIBUTION_BRANCH = /^contribution\/([A-Za-z0-9][A-Za-z0-9_-]*)$/;
const PHOTO_NUMBER_TOKEN = /^[1-9][0-9]*$/;

/**
 * Strictly parses one reviewer command. Comment text is only ever read as
 * data: anything that is not a complete, recognised command is refused rather
 * than passed to a shell or interpolated into a message.
 */
export function parseContributionCommand(body: string): CommandParseResult {
  const trimmed = body.trim();
  if (!trimmed.startsWith("/")) return { status: "ignored" };

  if (/[\r\n]/.test(trimmed)) {
    return { status: "invalid", reason: "expected-one-command" };
  }

  const tokens = trimmed.split(/\s+/);

  if (tokens[0] === "/rotate") {
    if (tokens.length !== 3) {
      return { status: "invalid", reason: "malformed-rotate" };
    }
    const photo = parsePhotoNumber(tokens[1]);
    const direction = parseDirection(tokens[2]);
    if (photo === null || direction === null) {
      return { status: "invalid", reason: "malformed-rotate" };
    }
    return {
      status: "command",
      command: {
        kind: "rotate",
        photo,
        direction,
        degrees: direction === "180" ? 180 : 90,
      },
    };
  }

  if (tokens[0] === "/delete") {
    if (tokens.length !== 2) {
      return { status: "invalid", reason: "malformed-delete" };
    }
    const photo = parsePhotoNumber(tokens[1]);
    if (photo === null) {
      return { status: "invalid", reason: "malformed-delete" };
    }
    return { status: "command", command: { kind: "delete", photo } };
  }

  return { status: "invalid", reason: "unknown-command" };
}

function parsePhotoNumber(token: string | undefined): number | null {
  if (token === undefined || !PHOTO_NUMBER_TOKEN.test(token)) return null;
  const value = Number(token);
  return Number.isSafeInteger(value) ? value : null;
}

function parseDirection(token: string | undefined): RotationDirection | null {
  return token === "left" || token === "right" || token === "180"
    ? token
    : null;
}

/**
 * A Contribution pull request's branch is `contribution/<submissionId>`. The
 * returned id is safe to use as a single path segment.
 */
export function parseContributionBranch(ref: unknown): string | null {
  if (typeof ref !== "string") return null;
  const match = CONTRIBUTION_BRANCH.exec(ref);
  return match?.[1] ?? null;
}

export function contributionPhotoPath(
  submissionId: string,
  photoNumber: number,
): string {
  if (!SUBMISSION_ID.test(submissionId)) {
    throw new Error(`invalid contribution id: ${submissionId}`);
  }
  if (!Number.isSafeInteger(photoNumber) || photoNumber < 1) {
    throw new Error(`invalid photo number: ${photoNumber}`);
  }
  return `${CONTRIBUTIONS_DIR}/${submissionId}/photo-${photoNumber}.json`;
}

export function parseContributionPhotoPath(
  path: string,
): { submissionId: string; photoNumber: number } | null {
  const prefix = `${CONTRIBUTIONS_DIR}/`;
  if (!path.startsWith(prefix)) return null;
  const match = /^([A-Za-z0-9][A-Za-z0-9_-]*)\/photo-([1-9][0-9]*)\.json$/.exec(
    path.slice(prefix.length),
  );
  if (!match) return null;
  const photoNumber = Number(match[2]);
  if (!Number.isSafeInteger(photoNumber)) return null;
  return { submissionId: match[1], photoNumber };
}

/**
 * Reads the pending R2 key out of a contribution photo JSON file. Returns null
 * for malformed JSON, missing keys, or keys this tool must not touch (such as
 * legacy `seats/*` photos).
 */
export function contributionPhotoKeyFromJson(contents: string): string | null {
  try {
    const parsed: unknown = JSON.parse(contents);
    if (typeof parsed !== "object" || parsed === null) return null;
    const photo = (parsed as { photo?: unknown }).photo;
    return isPendingPhotoKey(photo) ? photo : null;
  } catch {
    return null;
  }
}

export interface RotationPlan {
  photoKey: string;
  /** Degrees clockwise, matching sharp's `rotate` argument. */
  clockwiseDegrees: 90 | 180 | 270;
  format: "jpeg" | "png";
  contentType: "image/jpeg" | "image/png";
}

export function planRotation(
  photoKey: string,
  direction: RotationDirection,
): RotationPlan {
  if (!isPendingPhotoKey(photoKey)) {
    throw new Error(`cannot rotate non-pending photo key: ${photoKey}`);
  }

  const format = photoKey.endsWith(".png") ? "png" : "jpeg";
  const clockwiseDegrees =
    direction === "left" ? 270 : direction === "right" ? 90 : 180;

  return {
    photoKey,
    clockwiseDegrees,
    format,
    contentType: format === "png" ? "image/png" : "image/jpeg",
  };
}

export interface GitHubUserLike {
  login?: unknown;
  type?: unknown;
}

export function isBotUser(user: GitHubUserLike): boolean {
  const type = typeof user.type === "string" ? user.type.toLowerCase() : "";
  const login = typeof user.login === "string" ? user.login.toLowerCase() : "";
  return type === "bot" || login.endsWith("[bot]");
}

export interface IssueCommentEvent {
  action: string;
  issueNumber: number;
  isPullRequest: boolean;
  commentId: number;
  commentBody: string;
  commentAuthor: string;
  commentAuthorType: string;
}

export function parseIssueCommentEvent(
  payload: unknown,
): IssueCommentEvent | null {
  const root = asRecord(payload);
  const issue = asRecord(root?.issue);
  const comment = asRecord(root?.comment);
  const user = asRecord(comment?.user);

  if (
    typeof root?.action !== "string" ||
    !issue ||
    !comment ||
    !user ||
    typeof issue.number !== "number" ||
    !Number.isSafeInteger(issue.number) ||
    issue.number < 1 ||
    typeof comment.id !== "number" ||
    !Number.isSafeInteger(comment.id) ||
    comment.id < 1 ||
    typeof comment.body !== "string" ||
    typeof user.login !== "string" ||
    user.login.length === 0
  ) {
    return null;
  }

  return {
    action: root.action,
    issueNumber: issue.number,
    isPullRequest: issue.pull_request != null,
    commentId: comment.id,
    commentBody: comment.body,
    commentAuthor: user.login,
    commentAuthorType: typeof user.type === "string" ? user.type : "User",
  };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}
