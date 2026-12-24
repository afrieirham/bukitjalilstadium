import {
  isBotUser,
  parseContributionBranch,
  parseContributionCommands,
  parseIssueCommentEvent,
  type CommandListParseResult,
  type IssueCommentEvent,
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

export type CommentClaimState = "new" | "in-progress" | "completed";

/** The GitHub reads needed to decide whether a comment is an actionable
 * reviewer command. Implemented by the real GitHub adapter and by test fakes. */
export interface ReviewerCommandGithub {
  getPullRequest(pullRequestNumber: number): Promise<ActionPullRequest>;
  getPermission(username: string): Promise<string>;
  getCommentState(commentId: number): Promise<CommentClaimState>;
}

export type ReviewerCommandGate =
  | { status: "ignored"; reason: string }
  | {
      status: "ready";
      event: IssueCommentEvent;
      parsed: Exclude<CommandListParseResult, { status: "ignored" }>;
      pr: ActionPullRequest;
      claimState: Exclude<CommentClaimState, "completed">;
    };

/**
 * The single authorization/eligibility gate shared by the dependency-free
 * workflow preflight and the authoritative action runner.
 */
export async function evaluateReviewerCommand(
  payload: unknown,
  github: ReviewerCommandGithub,
  repository: string,
): Promise<ReviewerCommandGate> {
  const event = parseIssueCommentEvent(payload);
  if (!event) return ignored("not-an-issue-comment");
  if (event.action !== "created") return ignored("not-created");
  if (!event.isPullRequest) return ignored("not-a-pull-request");
  if (
    isBotUser({ login: event.commentAuthor, type: event.commentAuthorType })
  ) {
    return ignored("bot");
  }

  const parsed = parseContributionCommands(event.commentBody);
  if (parsed.status === "ignored") return ignored("not-a-command");

  const pr = await github.getPullRequest(event.issueNumber);
  if (pr.state !== "open" || pr.merged) return ignored("not-open");
  if (!parseContributionBranch(pr.headRef)) {
    return ignored("not-a-contribution-pr");
  }
  if (
    pr.baseRepoFullName !== repository ||
    pr.headRepoFullName !== repository
  ) {
    return ignored("not-same-repo");
  }

  const actor = event.commentAuthor;
  const repoOwner = repository.split("/")[0] ?? "";
  const isOwner = actor.toLowerCase() === repoOwner.toLowerCase();
  if (!isOwner) {
    const permission = (await github.getPermission(actor)).toLowerCase();
    if (permission !== "admin" && permission !== "write") {
      return ignored("unauthorized");
    }
  }

  const claimState = await github.getCommentState(event.commentId);
  if (claimState === "completed") return ignored("already-processed");

  return { status: "ready", event, parsed, pr, claimState };
}

function ignored(reason: string): ReviewerCommandGate {
  return { status: "ignored", reason };
}
