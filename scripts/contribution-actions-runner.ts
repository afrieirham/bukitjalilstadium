/**
 * Orchestration for reviewer commands on Contribution pull requests. Every
 * side effect goes through an injected gateway so the flow can be exercised
 * with fakes; `tools/contribution-actions/` supplies the GitHub, R2, sharp and
 * git implementations.
 */

import {
  photoKeyFromPullRequestBody,
  pullRequestBodyHasPhotoCount,
  updatePullRequestBodyForDelete,
} from "../functions/lib/pull-request-body.ts";
import {
  evaluateReviewerCommand,
  type ActionPullRequest,
  type ReviewerCommandGithub,
} from "./contribution-actions-gate.ts";
import {
  COMMAND_USAGE,
  contributionPhotoKeyFromJson,
  contributionPhotoPath,
  parseContributionBranch,
  planRotation,
  type ContributionCommand,
  type RotationDirection,
  type RotationPlan,
} from "./contribution-actions.ts";

export type {
  ActionPullRequest,
  CommentClaimState,
} from "./contribution-actions-gate.ts";

/** Object metadata recording which reviewer comments produced the current
 * pending-photo pixels, so retried or re-applied commands are no-ops. */
export const ACTION_METADATA_KEY = "contribution-action-comment";

export interface GitHubActionGateway extends ReviewerCommandGithub {
  claimComment(commentId: number): Promise<void>;
  react(commentId: number, content: "rocket" | "confused"): Promise<void>;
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

interface ActionContext {
  command: ContributionCommand;
  contributionId: string;
  pr: ActionPullRequest;
  eventCommentId: number;
  deps: ContributionActionDeps;
  workspace: BranchWorkspace;
}

export async function runContributionAction(
  payload: unknown,
  deps: ContributionActionDeps,
): Promise<ContributionActionResult> {
  const gate = await evaluateReviewerCommand(
    payload,
    deps.github,
    deps.repository,
  );
  if (gate.status === "ignored") return ignored(gate.reason);

  const { event, parsed, pr, claimState } = gate;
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
        "Could not read the latest head of this pull request; no changes were made. Re-run the workflow or comment the command again to retry.",
      ),
    );
    throw error;
  }

  const contributionId = parseContributionBranch(pr.headRef);
  if (!contributionId) {
    throw new Error(`not a Contribution branch: ${pr.headRef}`);
  }

  try {
    return await applyCommand({
      command: parsed.command,
      contributionId,
      pr,
      eventCommentId: event.commentId,
      deps,
      workspace,
    });
  } finally {
    await workspace.close();
  }
}

async function applyCommand(
  context: ActionContext,
): Promise<ContributionActionResult> {
  const { command, contributionId, pr, eventCommentId, deps, workspace } =
    context;
  const path = contributionPhotoPath(contributionId, command.photo);
  const contents = await workspace.readFile(path);

  if (contents === null) {
    if (command.kind === "delete" && (await workspace.fileWasRemoved(path))) {
      return reconcileDelete(context, path);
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
    return rotatePhoto(context, photoKey);
  }

  return deletePhoto(context, path, photoKey);
}

async function rotatePhoto(
  context: ActionContext,
  photoKey: string,
): Promise<ContributionActionResult> {
  const { command, pr, eventCommentId, deps } = context;
  if (command.kind !== "rotate") throw new Error("expected a rotate command");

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

  const appliedIds = appliedCommentIds(object.metadata?.[ACTION_METADATA_KEY]);
  if (!appliedIds.includes(String(eventCommentId))) {
    const rotated = await deps.images.rotate(object.bytes, plan);
    await deps.storage.put(photoKey, rotated, {
      contentType: object.contentType ?? plan.contentType,
      cacheControl: "no-store",
      metadata: {
        ...(object.metadata ?? {}),
        [ACTION_METADATA_KEY]: [...appliedIds, String(eventCommentId)].join(
          ",",
        ),
      },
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

async function deletePhoto(
  context: ActionContext,
  path: string,
  photoKey: string,
): Promise<ContributionActionResult> {
  const { deps, workspace } = context;

  const removed = await workspace.removeFile(path);
  await deps.storage.delete(photoKey);
  return finishDelete(context, path, photoKey, removed.remainingPhotoCount);
}

async function reconcileDelete(
  context: ActionContext,
  path: string,
): Promise<ContributionActionResult> {
  const { command, pr, deps, workspace } = context;
  if (command.kind !== "delete") throw new Error("expected a delete command");

  const freshPr = await deps.github.getPullRequest(pr.number);
  const body = freshPr.body ?? "";
  const previewKey = photoKeyFromPullRequestBody(body, command.photo);
  if (previewKey !== null) {
    await deps.storage.delete(previewKey);
  }

  const remainingPhotoCount = await workspace.countContributionPhotos();
  return finishDelete(context, path, previewKey, remainingPhotoCount, body);
}

async function finishDelete(
  context: ActionContext,
  path: string,
  photoKey: string | null,
  remainingPhotoCount: number,
  knownBody?: string,
): Promise<ContributionActionResult> {
  const { command, pr, eventCommentId, deps } = context;

  // Fetch the body after pushing so a retry sees the current body rather than
  // the copy read before the side effect.
  const currentBody =
    knownBody ?? (await deps.github.getPullRequest(pr.number)).body ?? "";
  const hadPhotoCount = pullRequestBodyHasPhotoCount(currentBody);
  const updatedBody = updatePullRequestBodyForDelete(
    currentBody,
    photoKey,
    remainingPhotoCount,
  );
  if (updatedBody !== currentBody) {
    await deps.github.updatePullRequestBody(pr.number, updatedBody);
  }

  const countNote = hadPhotoCount
    ? ""
    : " The PR body no longer has a photo count line; update it manually.";
  await deps.github.postComment(
    pr.number,
    `Deleted Photo ${command.photo} and removed \`${path}\` from the pull request.${countNote}`,
  );
  await deps.github.react(eventCommentId, "rocket");
  return {
    status: "deleted",
    photo: command.photo,
    photoKey,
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

function appliedCommentIds(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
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
