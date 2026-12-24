/**
 * Cheap gate run before installing the tool's dependencies. It repeats the
 * pure command parsing and GitHub authorization checks so ordinary comments,
 * bots, non-Contribution PRs and unauthorized commenters skip `pnpm install`.
 * The action tool still performs its own authoritative checks.
 */

import { readFileSync } from "node:fs";

import {
  isBotUser,
  parseContributionBranch,
  parseContributionCommand,
  parseIssueCommentEvent,
} from "../../scripts/contribution-actions.ts";
import { GitHubClient } from "./github.ts";

async function shouldRun(): Promise<boolean> {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;

  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is not set");
  if (!repository) throw new Error("GITHUB_REPOSITORY is not set");
  if (!token) throw new Error("GITHUB_TOKEN is not set");

  let payload: unknown;
  try {
    payload = JSON.parse(readFileSync(eventPath, "utf8")) as unknown;
  } catch (error) {
    throw new Error(`could not read the event payload: ${messageFor(error)}`, {
      cause: error,
    });
  }

  const event = parseIssueCommentEvent(payload);
  if (!event || event.action !== "created" || !event.isPullRequest) {
    return false;
  }
  if (
    isBotUser({ login: event.commentAuthor, type: event.commentAuthorType })
  ) {
    return false;
  }

  const parsed = parseContributionCommand(event.commentBody);
  if (parsed.status === "ignored") return false;

  const github = new GitHubClient({
    repository,
    token,
    apiUrl: process.env.GITHUB_API_URL,
  });
  const pr = await github.getPullRequest(event.issueNumber);
  if (pr.state !== "open" || pr.merged) return false;
  if (!parseContributionBranch(pr.headRef)) return false;
  if (
    pr.baseRepoFullName !== repository ||
    pr.headRepoFullName !== repository
  ) {
    return false;
  }

  const owner = repository.split("/")[0] ?? "";
  if (event.commentAuthor.toLowerCase() !== owner.toLowerCase()) {
    const permission = (
      await github.getPermission(event.commentAuthor)
    ).toLowerCase();
    if (permission !== "admin" && permission !== "write") return false;
  }

  const state = await github.getCommentState(event.commentId);
  return state !== "completed";
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

shouldRun()
  .then((run) => {
    process.stdout.write(`run=${run}\n`);
  })
  .catch((error: unknown) => {
    console.error(`contribution-actions preflight: ${messageFor(error)}`);
    process.exitCode = 1;
  });
