/**
 * Pure parsing and planning for reviewer commands handled by CI. Kept free of
 * sharp, S3, git and GitHub so it runs under `vitest run`; the IO half is
 * `scripts/contribution-actions-runner.ts` and
 * `tools/contribution-actions/contribution-actions.ts`.
 *
 * Plain TypeScript with no non-erasable syntax so it also runs directly under
 * Node 22.18+ type stripping.
 */

import { CONTRIBUTIONS_DIR, isPendingPhotoKey } from "../app/lib/submission.ts";

export const MAX_COMMANDS_PER_COMMENT = 10;

export const COMMAND_USAGE = `Use one command per line: \`/rotate <n> left\`, \`/rotate <n> right\`, \`/rotate <n> 180\`, or \`/delete <n>\` (up to ${MAX_COMMANDS_PER_COMMENT} commands).`;

export type RotationDirection = "left" | "right" | "180";

export type ContributionCommand =
  | { kind: "rotate"; photo: number; direction: RotationDirection }
  | { kind: "delete"; photo: number };

export type CommandParseResult =
  | { status: "command"; command: ContributionCommand }
  | { status: "invalid"; reason: string }
  | { status: "ignored" };

export type CommandListParseResult =
  | { status: "commands"; commands: ContributionCommand[] }
  | { status: "invalid"; reason: string }
  | { status: "ignored" };

const SUBMISSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;
const CONTRIBUTION_BRANCH = /^contribution\/([A-Za-z0-9][A-Za-z0-9_-]*)$/;
const PHOTO_NUMBER_TOKEN = /^[1-9][0-9]*$/;

/**
 * Strictly parses a comment containing one or more command lines. Blank and
 * whitespace-only lines are ignored; CRLF is normalised first. A comment whose
 * first non-empty line is not a slash command is an ordinary comment and is
 * ignored. Otherwise every non-empty line must be a complete, recognised
 * command or the whole comment is rejected. Comment text is only ever read as
 * data.
 */
export function parseContributionCommands(
  body: string,
): CommandListParseResult {
  const lines = body
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length === 0) return { status: "ignored" };
  if (!lines[0].startsWith("/")) return { status: "ignored" };
  if (lines.length > MAX_COMMANDS_PER_COMMENT) {
    return { status: "invalid", reason: "too-many-commands" };
  }

  const commands: ContributionCommand[] = [];
  for (const line of lines) {
    const parsed = parseCommandLine(line);
    if (!parsed.ok) return { status: "invalid", reason: parsed.reason };
    commands.push(parsed.command);
  }
  return { status: "commands", commands };
}

/**
 * Single-command compatibility wrapper. Multi-line comments with more than one
 * command are rejected here; the runner uses `parseContributionCommands`.
 */
export function parseContributionCommand(body: string): CommandParseResult {
  const parsed = parseContributionCommands(body);
  if (parsed.status !== "commands") return parsed;
  if (parsed.commands.length !== 1) {
    return { status: "invalid", reason: "expected-one-command" };
  }
  return { status: "command", command: parsed.commands[0] };
}

function parseCommandLine(
  line: string,
): { ok: true; command: ContributionCommand } | { ok: false; reason: string } {
  const tokens = line.split(/\s+/);

  if (tokens[0] === "/rotate") {
    if (tokens.length !== 3) {
      return { ok: false, reason: "malformed-rotate" };
    }
    const photo = parsePhotoNumber(tokens[1]);
    const direction = parseDirection(tokens[2]);
    if (photo === null || direction === null) {
      return { ok: false, reason: "malformed-rotate" };
    }
    return { ok: true, command: { kind: "rotate", photo, direction } };
  }

  if (tokens[0] === "/delete") {
    if (tokens.length !== 2) {
      return { ok: false, reason: "malformed-delete" };
    }
    const photo = parsePhotoNumber(tokens[1]);
    if (photo === null) {
      return { ok: false, reason: "malformed-delete" };
    }
    return { ok: true, command: { kind: "delete", photo } };
  }

  return { ok: false, reason: "unknown-command" };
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
  contributionId: string,
  photoNumber: number,
): string {
  if (!SUBMISSION_ID.test(contributionId)) {
    throw new Error(`invalid contribution id: ${contributionId}`);
  }
  if (!Number.isSafeInteger(photoNumber) || photoNumber < 1) {
    throw new Error(`invalid photo number: ${photoNumber}`);
  }
  return `${CONTRIBUTIONS_DIR}/${contributionId}/photo-${photoNumber}.json`;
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
