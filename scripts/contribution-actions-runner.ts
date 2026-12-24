/**
 * Orchestration for reviewer commands on Contribution pull requests. Every
 * side effect goes through an injected gateway so the flow can be exercised
 * with fakes; `tools/contribution-actions/` supplies the GitHub, R2, sharp and
 * git implementations.
 */

import {
  photoKeyFromPullRequestBody,
  updatePullRequestBodyForDelete,
} from "../functions/lib/pull-request-body.ts";
import {
  COMMAND_USAGE,
  contributionPhotoKeyFromJson,
  contributionPhotoPath,
  isBotUser,
  parseContributionBranch,
  parseContributionCommand,
  parseIssueCommentEvent,
  planRotation,
  type ContributionCommand,
  type RotationDirection,
  type RotationPlan,
} from "./contribution-actions.ts";

/** Object metadata recording which reviewer comment produced the current
 * pending-photo pixels, so a retried rotation is a no-op. */
export const ACTION_METADATA_KEY = "contribution-action-comment";

export type CommentClaimState = "new" | "in-progress" | "completed";

export interface ActionPullRequest {
  number: number;
  state: string;
  merged: boolean;
  body: string | null;
  headRef: string;
  headSha: string;
  headRepoFullName: string | null;
  baseRepoFullName: string | null;
}

export interface GitHubActionGateway {
  getCommentState(commentId: number): Promise<CommentClaimState>;
  claimComment(commentId: number): Promise<void>;
  react(commentId: number, content: "rocket" | "confused"): Promise<void>;
  getPullRequest(pullRequestNumber: number): Promise<ActionPullRequest>;
  getPermission(username: string): Promise<string>;
  updatePullRequestBody(pullRequestNumber: number, body: string): Promise<void>;
  postComment(pullRequestNumber: number, body: string): Promise<void>;
}

export interface BranchWorkspace {
  readFile(path: string): Promise<string | null>;
  removeFile(path: string): Promise<{ remainingPhotoCount: number }>;
  countContributionPhotos(): Promise<number>;
  fileWasRemoved(path: string): Promise<boolean>;
  close(): Promise<void>;
}

export interface PendingPhotoObject {
  bytes: Uint8Array;
  contentType: string | null;
  metadata: Record<string, string> | null;
}

export interface PendingPhotoStorage {
  get(key: string): Promise<PendingPhotoObject | null>;
  put(
    key: string,
    bytes: Uint8Array,
    options: {
      contentType: string;
      cacheControl: string;
      metadata: Record<string, string>;
    },
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface ImageRotator {
  rotate(bytes: Uint8Array, plan: RotationPlan): Promise<Uint8Array>;
}

export interface ContributionActionDeps {
  /** Full repository name, e.g. `afrieirham/bukitjalilstadium`. */
  repository: string;
  github: GitHubActionGateway;
  storage: PendingPhotoStorage;
  images: ImageRotator;
  openWorkspace(pr: ActionPullRequest): Promise<BranchWorkspace>;
}

export type ContributionActionResult =
  | { status: "ignored"; reason: string }
  | { status: "usage"; reason: string }
  | { status: "rotated"; photo: number; direction: RotationDirection }
  | {
      status: "deleted";
      photo: number;
      photoKey: string | null;
      remainingPhotoCount: number;
    }
  | { status: "rejected"; reason: string };

export async function runContributionAction(
  payload: unknown,
  deps: ContributionActionDeps,
): Promise<ContributionActionResult> {
  const event = parseIssueCommentEvent(payload);
  if (!event) return ignored("not-an-issue-comment");
  if (event.action !== "created") return ignored("not-created");
  if (!event.isPullRequest) return ignored("not-a-pull-request");
  if (
    isBotUser({ login: event.commentAuthor, type: event.commentAuthorType })
  ) {
    return ignored("bot");
  }

  const parsed = parseContributionCommand(event.commentBody);
  if (parsed.status === "ignored") return ignored("not-a-command");

  const pr = await deps.github.getPullRequest(event.issueNumber);
  if (pr.state !== "open" || pr.merged) return ignored("not-open");

  const submissionId = parseContributionBranch(pr.headRef);
  if (!submissionId) return ignored("not-a-contribution-pr");
  if (
    pr.baseRepoFullName !== deps.repository ||
    pr.headRepoFullName !== deps.repository
  ) {
    return ignored("not-same-repo");
  }

  const actor = event.commentAuthor;
  const repoOwner = deps.repository.split("/")[0] ?? "";
  const isOwner = actor.toLowerCase() === repoOwner.toLowerCase();
  if (!isOwner) {
    const permission = (await deps.github.getPermission(actor)).toLowerCase();
    if (permission !== "admin" && permission !== "write") {
      return ignored("unauthorized");
    }
  }

  const claimState = await deps.github.getCommentState(event.commentId);
  if (claimState === "completed") return ignored("already-processed");
  if (claimState === "new") {
    // The eyes reaction marks work in progress, so workflow reruns can tell
    // an attempt that never finished from one that already completed.
    await deps.github.claimComment(event.commentId);
  }

  if (parsed.status === "invalid") {
    await deps.github.postComment(
      pr.number,
      `Not a valid reviewer command. ${COMMAND_USAGE}`,
    );
    await deps.github.react(event.commentId, "confused");
    return { status: "usage", reason: parsed.reason };
  }

  let workspace: BranchWorkspace;
  try {
    workspace = await deps.openWorkspace(pr);
  } catch (error) {
    await bestEffort(() =>
      deps.github.postComment(
        pr.number,
        "Could not read the latest head of this pull request; no changes were made. Comment the command again to retry.",
      ),
    );
    throw error;
  }

  try {
    return await applyCommand({
      command: parsed.command,
      submissionId,
      pr,
      eventCommentId: event.commentId,
      isRetry: claimState === "in-progress",
      deps,
      workspace,
    });
  } finally {
    await workspace.close();
  }
}

async function applyCommand({
  command,
  submissionId,
  pr,
  eventCommentId,
  isRetry,
  deps,
  workspace,
}: {
  command: ContributionCommand;
  submissionId: string;
  pr: ActionPullRequest;
  eventCommentId: number;
  isRetry: boolean;
  deps: ContributionActionDeps;
  workspace: BranchWorkspace;
}): Promise<ContributionActionResult> {
  const path = contributionPhotoPath(submissionId, command.photo);
  const contents = await workspace.readFile(path);

  if (contents === null) {
    if (
      command.kind === "delete" &&
      isRetry &&
      (await workspace.fileWasRemoved(path))
    ) {
      return reconcileDelete({
        command,
        pr,
        eventCommentId,
        deps,
        workspace,
      });
    }
    return reject(
      deps,
      eventCommentId,
      pr.number,
      `Photo ${command.photo} was not found in this Contribution.`,
      "photo-not-found",
    );
  }

  const photoKey = contributionPhotoKeyFromJson(contents);
  if (photoKey === null) {
    return reject(
      deps,
      eventCommentId,
      pr.number,
      `Photo ${command.photo} does not reference a pending upload.`,
      "invalid-photo",
    );
  }

  if (command.kind === "rotate") {
    return rotatePhoto({
      command,
      photoKey,
      pr,
      eventCommentId,
      deps,
    });
  }

  return deletePhoto({
    command,
    path,
    photoKey,
    pr,
    eventCommentId,
    deps,
    workspace,
  });
}

async function rotatePhoto({
  command,
  photoKey,
  pr,
  eventCommentId,
  deps,
}: {
  command: Extract<ContributionCommand, { kind: "rotate" }>;
  photoKey: string;
  pr: ActionPullRequest;
  eventCommentId: number;
  deps: ContributionActionDeps;
}): Promise<ContributionActionResult> {
  const plan = planRotation(photoKey, command.direction);
  const object = await deps.storage.get(photoKey);
  if (object === null) {
    return reject(
      deps,
      eventCommentId,
      pr.number,
      `Photo ${command.photo}'s pending upload was not found.`,
      "upload-not-found",
    );
  }

  const metadata = {
    ...(object.metadata ?? {}),
    [ACTION_METADATA_KEY]: String(eventCommentId),
  };
  if (object.metadata?.[ACTION_METADATA_KEY] !== String(eventCommentId)) {
    const rotated = await deps.images.rotate(object.bytes, plan);
    await deps.storage.put(photoKey, rotated, {
      contentType: object.contentType ?? plan.contentType,
      cacheControl: "no-store",
      metadata,
    });
  }

  await deps.github.postComment(
    pr.number,
    `Rotated Photo ${command.photo} ${rotationLabel(command.direction)}. The preview updates because the photo key is unchanged.`,
  );
  await deps.github.react(eventCommentId, "rocket");
  return {
    status: "rotated",
    photo: command.photo,
    direction: command.direction,
  };
}

async function deletePhoto({
  command,
  path,
  photoKey,
  pr,
  eventCommentId,
  deps,
  workspace,
}: {
  command: Extract<ContributionCommand, { kind: "delete" }>;
  path: string;
  photoKey: string;
  pr: ActionPullRequest;
  eventCommentId: number;
  deps: ContributionActionDeps;
  workspace: BranchWorkspace;
}): Promise<ContributionActionResult> {
  const removed = await workspace.removeFile(path);

  // Fetch the body after pushing so a retry sees the current body rather than
  // the copy read before the side effect.
  const freshPr = await deps.github.getPullRequest(pr.number);
  const currentBody = freshPr.body ?? "";
  const keyForCleanup =
    photoKeyFromPullRequestBody(currentBody, command.photo) ?? photoKey;

  await deps.storage.delete(keyForCleanup);

  const updatedBody = updatePullRequestBodyForDelete(
    currentBody,
    keyForCleanup,
    removed.remainingPhotoCount,
  );
  if (updatedBody !== currentBody) {
    await deps.github.updatePullRequestBody(pr.number, updatedBody);
  }

  await deps.github.postComment(
    pr.number,
    `Deleted Photo ${command.photo} and removed \`${path}\` from the pull request.`,
  );
  await deps.github.react(eventCommentId, "rocket");
  return {
    status: "deleted",
    photo: command.photo,
    photoKey: keyForCleanup,
    remainingPhotoCount: removed.remainingPhotoCount,
  };
}

async function reconcileDelete({
  command,
  pr,
  eventCommentId,
  deps,
  workspace,
}: {
  command: Extract<ContributionCommand, { kind: "delete" }>;
  pr: ActionPullRequest;
  eventCommentId: number;
  deps: ContributionActionDeps;
  workspace: BranchWorkspace;
}): Promise<ContributionActionResult> {
  const freshPr = await deps.github.getPullRequest(pr.number);
  const currentBody = freshPr.body ?? "";
  const previewKey = photoKeyFromPullRequestBody(currentBody, command.photo);
  if (previewKey !== null) {
    await deps.storage.delete(previewKey);
  }

  const remainingPhotoCount = await workspace.countContributionPhotos();
  const updatedBody = updatePullRequestBodyForDelete(
    currentBody,
    previewKey,
    remainingPhotoCount,
  );
  if (updatedBody !== currentBody) {
    await deps.github.updatePullRequestBody(pr.number, updatedBody);
  }

  await deps.github.postComment(
    pr.number,
    `Deleted Photo ${command.photo} from the pull request.`,
  );
  await deps.github.react(eventCommentId, "rocket");
  return {
    status: "deleted",
    photo: command.photo,
    photoKey: previewKey,
    remainingPhotoCount,
  };
}

async function reject(
  deps: ContributionActionDeps,
  commentId: number,
  pullRequestNumber: number,
  message: string,
  reason: string,
): Promise<ContributionActionResult> {
  await deps.github.postComment(pullRequestNumber, message);
  await deps.github.react(commentId, "confused");
  return { status: "rejected", reason };
}

function rotationLabel(direction: RotationDirection): string {
  return direction === "180" ? "180°" : `90° ${direction}`;
}

function ignored(reason: string): ContributionActionResult {
  return { status: "ignored", reason };
}

async function bestEffort(run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch {
    // Failure notification only; the original error still propagates.
  }
}
