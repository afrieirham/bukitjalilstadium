/**
 * Reviewer commands for Contribution pull requests, run by GitHub Actions on
 * `issue_comment` (created).
 *
 * The comment body is read from the event JSON and only ever parsed as data by
 * the pure planner in `scripts/contribution-actions.ts`; it is never spliced
 * into a shell command. Git operations run against a temporary worktree of the
 * PR head, while the workflow itself stays on trusted default-branch code.
 */

import { readFileSync } from "node:fs";

import { runContributionAction } from "../../scripts/contribution-actions-runner.ts";
import { GitHubClient } from "./github.ts";
import { sharpRotator } from "./images.ts";
import { R2PendingStorage } from "./r2.ts";
import { GitBranchWorkspace } from "./workspace.ts";

async function main(): Promise<void> {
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

  const github = new GitHubClient({
    repository,
    token,
    apiUrl: process.env.GITHUB_API_URL,
  });

  const result = await runContributionAction(payload, {
    repository,
    github,
    storage: new R2PendingStorage(),
    images: sharpRotator,
    async openWorkspace(pr) {
      return GitBranchWorkspace.open(pr);
    },
  });

  console.log(`contribution-actions: ${JSON.stringify(result)}`);
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

main().catch((error: unknown) => {
  console.error(`contribution-actions: ${messageFor(error)}`);
  process.exitCode = 1;
});
