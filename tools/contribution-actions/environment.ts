import { readFileSync } from "node:fs";

import { messageFor } from "../../scripts/errors.ts";
import { GitHubClient } from "./github.ts";

export interface ActionEnvironment {
  eventPath: string;
  repository: string;
  token: string;
  apiUrl: string | undefined;
}

export function readActionEnvironment(): ActionEnvironment {
  const eventPath = process.env.GITHUB_EVENT_PATH;
  const repository = process.env.GITHUB_REPOSITORY;
  const token = process.env.GITHUB_TOKEN;

  if (!eventPath) throw new Error("GITHUB_EVENT_PATH is not set");
  if (!repository) throw new Error("GITHUB_REPOSITORY is not set");
  if (!token) throw new Error("GITHUB_TOKEN is not set");

  return {
    eventPath,
    repository,
    token,
    apiUrl: process.env.GITHUB_API_URL,
  };
}

export function readEventPayload(eventPath: string): unknown {
  try {
    return JSON.parse(readFileSync(eventPath, "utf8")) as unknown;
  } catch (error) {
    throw new Error(`could not read the event payload: ${messageFor(error)}`, {
      cause: error,
    });
  }
}

export function githubClientFromEnvironment(
  environment: ActionEnvironment,
): GitHubClient {
  return new GitHubClient({
    repository: environment.repository,
    token: environment.token,
    apiUrl: environment.apiUrl,
  });
}
