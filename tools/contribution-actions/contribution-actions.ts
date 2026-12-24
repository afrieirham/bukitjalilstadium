/**
 * Reviewer commands for Contribution pull requests, run by GitHub Actions on
 * `issue_comment` (created).
 *
 * The comment body is read from the event JSON and only ever parsed as data by
 * the pure planner in `scripts/contribution-actions.ts`; it is never spliced
 * into a shell command. Git operations run against a temporary worktree of the
 * PR head, while the workflow itself stays on trusted default-branch code.
 */

import { runContributionAction } from "../../scripts/contribution-actions-runner.ts";
import { messageFor } from "../../scripts/errors.ts";
import { readActionEnvironment, readEventPayload } from "./environment.ts";
import { GitHubClient } from "./github.ts";
import { sharpRotator } from "./images.ts";
import { R2PendingStorage } from "./r2.ts";
import { GitBranchWorkspace } from "./workspace.ts";

async function main(): Promise<void> {
  const environment = readActionEnvironment();
  const payload = readEventPayload(environment.eventPath);
  const github = new GitHubClient({
    repository: environment.repository,
    token: environment.token,
    apiUrl: environment.apiUrl,
  });

  const result = await runContributionAction(payload, {
    repository: environment.repository,
    github,
    storage: new R2PendingStorage(),
    images: sharpRotator,
    async openWorkspace(pr) {
      return GitBranchWorkspace.open(pr);
    },
  });

  console.log(`contribution-actions: ${JSON.stringify(result)}`);
}

main().catch((error: unknown) => {
  console.error(`contribution-actions: ${messageFor(error)}`);
  process.exitCode = 1;
});
