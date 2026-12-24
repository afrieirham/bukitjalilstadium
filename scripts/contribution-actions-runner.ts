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

/** Object metadata recording which command positions produced the current
 * pending-photo pixels, so retried multi-command comments are no-ops per
 * ordinal. Tokens look like `<commentId>:<ordinal>`. */
export const ACTION_METADATA_KEY = "contribution-action-comment";

export interface GitHubActionGateway extends ReviewerCommandGithub {
  claimComment(commentId: number): Promise<void>;
  react(commentId: number, content: "rocket" | "confused"): Promise<void>;
  updatePullRequestBody(pullRequestNumber: number, body: string): Promise<void>;
  postComment(pullRequestNumber: number, body: string): Promise<void>;
}

export interface BranchWorkspace {
  readFile(path: string): Promise<string | null>;
  removeFile(
    path: string,
    actionMarker: string,
  ): Promise<{ remainingPhotoCount: number }>;
  countContributionPhotos(): Promise<number>;
  fileRemovalOrdinal(path: string, commentId: number): Promise<number | null>;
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

export interface CommandReport {
  ordinal: number;
  command: ContributionCommand;
  status: "succeeded" | "failed" | "skipped";
  message: string;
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
  | { status: "applied"; reports: CommandReport[] }
  | { status: "failed"; reports: CommandReport[] }
  | { status: "rejected"; reason: string };

interface BaseContext {
  contributionId: string;
  pr: ActionPullRequest;
  eventCommentId: number;
  deps: ContributionActionDeps;
  workspace: BranchWorkspace;
}

interface ActionContext extends BaseContext {
  command: ContributionCommand;
  ordinal: number;
}

type RotateCommand = Extract<ContributionCommand, { kind: "rotate" }>;
type DeleteCommand = Extract<ContributionCommand, { kind: "delete" }>;
type ContextFor<Command extends ContributionCommand> = Omit<
  ActionContext,
  "command"
> & { command: Command };
type CommandPosition = Pick<ActionContext, "command" | "ordinal">;

interface CommandOutcomeSuccess {
  kind: "succeeded";
  report: CommandReport;
  rotate?: { photo: number; direction: RotationDirection };
  delete?: {
    photo: number;
    photoKey: string | null;
    remainingPhotoCount: number;
  };
}

type CommandOutcome =
  | CommandOutcomeSuccess
  | { kind: "failed"; report: CommandReport; reason: string }
  | { kind: "unexpected"; report: CommandReport; error: unknown }
  | { kind: "skipped"; report: CommandReport };

export async function runContributionAction(
  payload: unknown,
  deps: ContributionActionDeps,
): Promise<ContributionActionResult> {
  const gate = await evaluateReviewerCommand(
    payload,
    deps.github,
    deps.repository,
  );
  if (gate.status === "ignored")
    return { status: "ignored", reason: gate.reason };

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

  const contributionId = parseContributionBranch(pr.headRef);
  if (!contributionId) {
    throw new Error(`not a Contribution branch: ${pr.headRef}`);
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

  try {
    const base: BaseContext = {
      contributionId,
      pr,
      eventCommentId: event.commentId,
      deps,
      workspace,
    };
    const outcomes: CommandOutcome[] = [];
    let stopped = false;

    for (let index = 0; index < parsed.commands.length; index += 1) {
      const ordinal = index + 1;
      const command = parsed.commands[index];
      if (stopped) {
        outcomes.push(skipped({ command, ordinal }));
        continue;
      }

      let outcome: CommandOutcome;
      try {
        outcome = await executeCommand({ ...base, command, ordinal });
      } catch (error) {
        outcome = unexpected({ command, ordinal }, error);
      }
      outcomes.push(outcome);
      if (outcome.kind !== "succeeded") stopped = true;
    }

    // Unexpected infrastructure errors leave only the eyes claim so a workflow
    // rerun resumes from the per-ordinal markers instead of being terminal.
    const unexpectedOutcome = outcomes.find(
      (outcome) => outcome.kind === "unexpected",
    );
    if (unexpectedOutcome?.kind === "unexpected") {
      throw unexpectedOutcome.error;
    }

    const allSucceeded = outcomes.every(
      (outcome) => outcome.kind === "succeeded",
    );
    await deps.github.postComment(pr.number, formatResultComment(outcomes));
    await deps.github.react(
      event.commentId,
      allSucceeded ? "rocket" : "confused",
    );

    if (parsed.commands.length === 1) {
      const outcome = outcomes[0];
      if (outcome.kind === "succeeded" && outcome.rotate) {
        return { status: "rotated", ...outcome.rotate };
      }
      if (outcome.kind === "succeeded" && outcome.delete) {
        return { status: "deleted", ...outcome.delete };
      }
      return {
        status: "rejected",
        reason: outcome.kind === "failed" ? outcome.reason : "command-failed",
      };
    }

    if (allSucceeded) {
      return { status: "applied", reports: outcomes.map((o) => o.report) };
    }
    return { status: "failed", reports: outcomes.map((o) => o.report) };
  } finally {
    await workspace.close();
  }
}

async function executeCommand(context: ActionContext): Promise<CommandOutcome> {
  const { command, contributionId, eventCommentId, ordinal, workspace } =
    context;
  const path = contributionPhotoPath(contributionId, command.photo);
  const contents = await workspace.readFile(path);

  if (contents === null) {
    const removalOrdinal = await workspace.fileRemovalOrdinal(
      path,
      eventCommentId,
    );
    if (command.kind === "delete" && removalOrdinal === ordinal) {
      return reconcileDelete({ ...context, command }, path);
    }
    if (
      command.kind === "delete" &&
      removalOrdinal !== null &&
      removalOrdinal < ordinal
    ) {
      return succeeded(
        context,
        `Photo ${command.photo} was already deleted earlier in this comment.`,
      );
    }
    if (
      command.kind === "rotate" &&
      removalOrdinal !== null &&
      removalOrdinal > ordinal
    ) {
      return succeeded(
        context,
        `Photo ${command.photo} was rotated and then deleted later in this comment.`,
      );
    }
    return failed(
      context,
      `Photo ${command.photo} was not found in this Contribution.`,
      "photo-not-found",
    );
  }

  const photoKey = contributionPhotoKeyFromJson(contents);
  if (photoKey === null) {
    return failed(
      context,
      `Photo ${command.photo} does not reference a pending upload.`,
      "invalid-photo",
    );
  }

  if (command.kind === "rotate") {
    return rotatePhoto({ ...context, command }, photoKey);
  }
  return deletePhoto({ ...context, command }, path, photoKey);
}

async function rotatePhoto(
  context: ContextFor<RotateCommand>,
  photoKey: string,
): Promise<CommandOutcome> {
  const { command, ordinal, eventCommentId, deps } = context;

  const plan = planRotation(photoKey, command.direction);
  const object = await deps.storage.get(photoKey);
  if (object === null) {
    return failed(
      context,
      `Photo ${command.photo}'s pending upload was not found.`,
      "upload-not-found",
    );
  }

  const marker = actionMarker(eventCommentId, ordinal);
  const applied = appliedCommandTokens(object.metadata?.[ACTION_METADATA_KEY]);
  const alreadyApplied =
    applied.includes(marker) ||
    (ordinal === 1 && applied.includes(String(eventCommentId)));
  if (!alreadyApplied) {
    const rotated = await deps.images.rotate(object.bytes, plan);
    await deps.storage.put(photoKey, rotated, {
      contentType: object.contentType ?? plan.contentType,
      cacheControl: "no-store",
      metadata: {
        ...(object.metadata ?? {}),
        [ACTION_METADATA_KEY]: [...applied, marker].join(","),
      },
    });
  }

  const message = `Rotated Photo ${command.photo} ${rotationLabel(command.direction)}. The preview updates because the photo key is unchanged.`;
  return succeeded(context, message, {
    rotate: { photo: command.photo, direction: command.direction },
  });
}

async function deletePhoto(
  context: ContextFor<DeleteCommand>,
  path: string,
  photoKey: string,
): Promise<CommandOutcome> {
  const { eventCommentId, ordinal, pr, deps, workspace } = context;

  const removed = await workspace.removeFile(
    path,
    actionMarker(eventCommentId, ordinal),
  );
  await deps.storage.delete(photoKey);

  // Fetch the body after pushing so a retry sees the current body rather than
  // the copy read before the side effect.
  const body = (await deps.github.getPullRequest(pr.number)).body ?? "";
  return finishDelete(
    context,
    path,
    photoKey,
    removed.remainingPhotoCount,
    body,
  );
}

async function reconcileDelete(
  context: ContextFor<DeleteCommand>,
  path: string,
): Promise<CommandOutcome> {
  const { command, pr, deps, workspace } = context;

  const body = (await deps.github.getPullRequest(pr.number)).body ?? "";
  const previewKey = photoKeyFromPullRequestBody(body, command.photo);
  if (previewKey !== null) {
    await deps.storage.delete(previewKey);
  }

  const remainingPhotoCount = await workspace.countContributionPhotos();
  return finishDelete(context, path, previewKey, remainingPhotoCount, body);
}

async function finishDelete(
  context: ContextFor<DeleteCommand>,
  path: string,
  photoKey: string | null,
  remainingPhotoCount: number,
  currentBody: string,
): Promise<CommandOutcome> {
  const { command, pr, deps } = context;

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
  const message = `Deleted Photo ${command.photo} and removed \`${path}\` from the pull request.${countNote}`;
  return succeeded(context, message, {
    delete: {
      photo: command.photo,
      photoKey,
      remainingPhotoCount,
    },
  });
}

function succeeded(
  context: CommandPosition,
  message: string,
  data: Pick<CommandOutcomeSuccess, "rotate" | "delete"> = {},
): CommandOutcome {
  return {
    kind: "succeeded",
    report: {
      ordinal: context.ordinal,
      command: context.command,
      status: "succeeded",
      message,
    },
    ...data,
  };
}

function failed(
  context: CommandPosition,
  message: string,
  reason: string,
): CommandOutcome {
  return {
    kind: "failed",
    report: {
      ordinal: context.ordinal,
      command: context.command,
      status: "failed",
      message,
    },
    reason,
  };
}

function unexpected(position: CommandPosition, error: unknown): CommandOutcome {
  return {
    kind: "unexpected",
    report: {
      ordinal: position.ordinal,
      command: position.command,
      status: "failed",
      message: "The command failed unexpectedly; see the workflow logs.",
    },
    error,
  };
}

function skipped(position: CommandPosition): CommandOutcome {
  return {
    kind: "skipped",
    report: {
      ordinal: position.ordinal,
      command: position.command,
      status: "skipped",
      message: "Not run after an earlier command failed.",
    },
  };
}

function formatResultComment(outcomes: CommandOutcome[]): string {
  const reports = outcomes.map((outcome) => outcome.report);
  if (reports.length === 1) return reports[0].message;

  if (reports.every((report) => report.status === "succeeded")) {
    return [
      `Applied ${reports.length} commands:`,
      ...reports.map((report) => `- ${report.message}`),
    ].join("\n");
  }

  const succeededCount = reports.filter(
    (report) => report.status === "succeeded",
  ).length;
  const skippedCount = reports.filter(
    (report) => report.status === "skipped",
  ).length;
  const failedReport = reports.find((report) => report.status === "failed");
  const skippedClause =
    skippedCount > 0 ? " Remaining commands were skipped:" : "";
  return [
    `Applied ${succeededCount} of ${reports.length} commands; stopped at command ${failedReport?.ordinal ?? "?"}.${skippedClause}`,
    ...reports.map((report) => {
      const label = `${report.status === "succeeded" ? "Succeeded" : report.status === "failed" ? "Failed" : "Skipped"} (\`${commandLabel(report.command)}\`)`;
      return `- ${label}: ${report.message}`;
    }),
  ].join("\n");
}

function commandLabel(command: ContributionCommand): string {
  return command.kind === "rotate"
    ? `/rotate ${command.photo} ${command.direction}`
    : `/delete ${command.photo}`;
}

function actionMarker(commentId: number, ordinal: number): string {
  return `${commentId}:${ordinal}`;
}

function appliedCommandTokens(value: string | undefined): string[] {
  if (!value) return [];
  return value
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

function rotationLabel(direction: RotationDirection): string {
  return direction === "180" ? "180°" : `90° ${direction}`;
}

async function bestEffort(run: () => Promise<void>): Promise<void> {
  try {
    await run();
  } catch {
    // Failure notification only; the original error still propagates.
  }
}
