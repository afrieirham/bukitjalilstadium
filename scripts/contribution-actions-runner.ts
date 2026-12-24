/**
 * Orchestration for reviewer commands on Contribution pull requests. Every
 * side effect goes through an injected gateway so the flow can be exercised
 * with fakes; `tools/contribution-actions/contribution-actions.ts` supplies the
 * GitHub, R2, sharp and git implementations.
 */

import { updatePullRequestBodyForDelete } from "../functions/lib/pull-request-body.ts";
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
  hasProcessedComment(commentId: number): Promise<boolean>;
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
  close(): Promise<void>;
}

export interface PendingPhotoObject {
  bytes: Uint8Array;
  contentType: string | null;
}

export interface PendingPhotoStorage {
  get(key: string): Promise<PendingPhotoObject | null>;
  put(
    key: string,
    bytes: Uint8Array,
    options: { contentType: string; cacheControl: string },
  ): Promise<void>;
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
      photoKey: string;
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

  if (await deps.github.hasProcessedComment(event.commentId)) {
    return ignored("already-processed");
  }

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

  // Claim before any side effect. The reaction is our processed marker, so a
  // workflow rerun sees it and never rotates the pixels a second time.
  await deps.github.claimComment(event.commentId);

  if (parsed.status === "invalid") {
    await deps.github.postComment(
      pr.number,
      `Not a valid reviewer command. ${COMMAND_USAGE}`,
    );
    await bestEffort(() => deps.github.react(event.commentId, "confused"));
    return { status: "usage", reason: parsed.reason };
  }

  const workspace = await deps.openWorkspace(pr);
  try {
    const outcome = await applyCommand({
      command: parsed.command,
      submissionId,
      pr,
      eventCommentId: event.commentId,
      deps,
      workspace,
    });
    return outcome;
  } finally {
    await workspace.close();
  }
}

async function applyCommand({
  command,
  submissionId,
  pr,
  eventCommentId,
  deps,
  workspace,
}: {
  command: ContributionCommand;
  submissionId: string;
  pr: ActionPullRequest;
  eventCommentId: number;
  deps: ContributionActionDeps;
  workspace: BranchWorkspace;
}): Promise<ContributionActionResult> {
  const path = contributionPhotoPath(submissionId, command.photo);
  const contents = await workspace.readFile(path);
  if (contents === null) {
    await deps.github.postComment(
      pr.number,
      `Photo ${command.photo} was not found in this Contribution.`,
    );
    return { status: "rejected", reason: "photo-not-found" };
  }

  const photoKey = contributionPhotoKeyFromJson(contents);
  if (photoKey === null) {
    await deps.github.postComment(
      pr.number,
      `Photo ${command.photo} does not reference a pending upload.`,
    );
    return { status: "rejected", reason: "invalid-photo" };
  }

  if (command.kind === "rotate") {
    const plan = planRotation(photoKey, command.direction);
    const object = await deps.storage.get(photoKey);
    if (object === null) {
      await deps.github.postComment(
        pr.number,
        `Photo ${command.photo}'s pending upload was not found.`,
      );
      return { status: "rejected", reason: "upload-not-found" };
    }

    const rotated = await deps.images.rotate(object.bytes, plan);
    await deps.storage.put(photoKey, rotated, {
      contentType: object.contentType ?? plan.contentType,
      cacheControl: "no-store",
    });

    await deps.github.postComment(
      pr.number,
      `Rotated Photo ${command.photo} ${rotationLabel(command.direction)}. The preview updates because the photo key is unchanged.`,
    );
    await bestEffort(() => deps.github.react(eventCommentId, "rocket"));
    return {
      status: "rotated",
      photo: command.photo,
      direction: command.direction,
    };
  }

  const removed = await workspace.removeFile(path);
  const currentBody = pr.body ?? "";
  const updatedBody = updatePullRequestBodyForDelete(
    currentBody,
    photoKey,
    removed.remainingPhotoCount,
  );
  if (updatedBody !== currentBody) {
    await deps.github.updatePullRequestBody(pr.number, updatedBody);
  }

  await deps.github.postComment(
    pr.number,
    `Deleted Photo ${command.photo} and removed \`${path}\` from the pull request.`,
  );
  await bestEffort(() => deps.github.react(eventCommentId, "rocket"));
  return {
    status: "deleted",
    photo: command.photo,
    photoKey,
    remainingPhotoCount: removed.remainingPhotoCount,
  };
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
    // The action itself succeeded; a missing reaction should not fail the run.
  }
}
