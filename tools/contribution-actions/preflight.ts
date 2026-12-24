/**
 * Cheap gate run before installing the tool's dependencies. It uses the same
 * shared parser/authorization gate as the action runner so ordinary comments,
 * bots, non-Contribution PRs, unauthorized commenters and already-completed
 * comments skip `pnpm install`.
 */

import { evaluateReviewerCommand } from "../../scripts/contribution-actions-gate.ts";
import { messageFor } from "../../scripts/errors.ts";
import { readActionEnvironment, readEventPayload } from "./environment.ts";
import { GitHubClient } from "./github.ts";

async function shouldRun(): Promise<boolean> {
  const environment = readActionEnvironment();
  const payload = readEventPayload(environment.eventPath);
  const github = new GitHubClient({
    repository: environment.repository,
    token: environment.token,
    apiUrl: environment.apiUrl,
  });
  const gate = await evaluateReviewerCommand(
    payload,
    github,
    environment.repository,
  );
  return gate.status === "ready";
}

shouldRun()
  .then((run) => {
    process.stdout.write(`run=${run}\n`);
  })
  .catch((error: unknown) => {
    console.error(`contribution-actions preflight: ${messageFor(error)}`);
    process.exitCode = 1;
  });
