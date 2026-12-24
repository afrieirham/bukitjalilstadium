/**
 * GitHub REST adapter for reviewer commands. Kept free of R2, sharp and git so
 * the workflow preflight can use it before installing tool dependencies.
 */

import type {
  ActionPullRequest,
  CommentClaimState,
} from "../../scripts/contribution-actions-gate.ts";
import type { GitHubActionGateway } from "../../scripts/contribution-actions-runner.ts";

const DEFAULT_API = "https://api.github.com";

export interface GitHubOptions {
  repository: string;
  token: string;
  apiUrl?: string;
}

class GitHubRequestError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "GitHubRequestError";
    this.status = status;
  }
}

export class GitHubClient implements GitHubActionGateway {
  private readonly repository: string;
  private readonly token: string;
  private readonly apiUrl: string;
  private ownLogins: Set<string> | null = null;

  constructor(options: GitHubOptions) {
    this.repository = options.repository;
    this.token = options.token;
    this.apiUrl = (options.apiUrl ?? DEFAULT_API).replace(/\/+$/, "");
  }

  async getCommentState(commentId: number): Promise<CommentClaimState> {
    const ownLogins = await this.getOwnLogins();
    let inProgress = false;

    for (let page = 1; ; page += 1) {
      const reactions = await this.request<
        {
          content?: string;
          user?: { login?: string };
        }[]
      >(
        `/repos/${this.repoPath()}/issues/comments/${commentId}/reactions?per_page=100&page=${page}`,
      );

      for (const reaction of reactions) {
        if (
          typeof reaction.content !== "string" ||
          typeof reaction.user?.login !== "string" ||
          !ownLogins.has(reaction.user.login.toLowerCase())
        ) {
          continue;
        }
        if (reaction.content === "rocket" || reaction.content === "confused") {
          return "completed";
        }
        if (reaction.content === "eyes") inProgress = true;
      }

      if (reactions.length < 100) {
        return inProgress ? "in-progress" : "new";
      }
    }
  }

  async claimComment(commentId: number): Promise<void> {
    await this.postReaction(commentId, "eyes");
  }

  async react(
    commentId: number,
    content: "rocket" | "confused",
  ): Promise<void> {
    await this.postReaction(commentId, content);
  }

  async getPullRequest(pullRequestNumber: number): Promise<ActionPullRequest> {
    const pr = await this.request<{
      number?: number;
      state?: string;
      merged?: boolean;
      merged_at?: string | null;
      body?: string | null;
      head?: {
        ref?: string;
        sha?: string;
        repo?: { full_name?: string } | null;
      };
      base?: { repo?: { full_name?: string } | null };
    }>(`/repos/${this.repoPath()}/pulls/${pullRequestNumber}`);

    return {
      number: typeof pr.number === "number" ? pr.number : pullRequestNumber,
      state: typeof pr.state === "string" ? pr.state : "",
      merged: pr.merged === true || typeof pr.merged_at === "string",
      body: typeof pr.body === "string" ? pr.body : null,
      headRef: typeof pr.head?.ref === "string" ? pr.head.ref : "",
      headSha: typeof pr.head?.sha === "string" ? pr.head.sha : "",
      headRepoFullName:
        typeof pr.head?.repo?.full_name === "string"
          ? pr.head.repo.full_name
          : null,
      baseRepoFullName:
        typeof pr.base?.repo?.full_name === "string"
          ? pr.base.repo.full_name
          : null,
    };
  }

  async getPermission(username: string): Promise<string> {
    const data = await this.requestAllowNotFound<{ permission?: unknown }>(
      `/repos/${this.repoPath()}/collaborators/${encodeURIComponent(username)}/permission`,
    );
    if (data === null) return "none";
    return typeof data.permission === "string" ? data.permission : "none";
  }

  async updatePullRequestBody(
    pullRequestNumber: number,
    body: string,
  ): Promise<void> {
    await this.request(`/repos/${this.repoPath()}/pulls/${pullRequestNumber}`, {
      method: "PATCH",
      body: JSON.stringify({ body }),
    });
  }

  async postComment(pullRequestNumber: number, body: string): Promise<void> {
    await this.request(
      `/repos/${this.repoPath()}/issues/${pullRequestNumber}/comments`,
      {
        method: "POST",
        body: JSON.stringify({ body }),
      },
    );
  }

  private async postReaction(
    commentId: number,
    content: "eyes" | "rocket" | "confused",
  ): Promise<void> {
    await this.request(
      `/repos/${this.repoPath()}/issues/comments/${commentId}/reactions`,
      {
        method: "POST",
        body: JSON.stringify({ content }),
      },
    );
  }

  private async getOwnLogins(): Promise<Set<string>> {
    if (this.ownLogins) return this.ownLogins;

    const logins = new Set<string>(["github-actions[bot]"]);
    try {
      const user = await this.request<{ login?: string }>("/user");
      if (typeof user.login === "string") logins.add(user.login.toLowerCase());
    } catch {
      // Installation tokens (GITHUB_TOKEN) may not be allowed to call /user;
      // reactions they create are authored by github-actions[bot].
    }

    this.ownLogins = logins;
    return logins;
  }

  private repoPath(): string {
    return this.repository
      .split("/")
      .map((segment) => encodeURIComponent(segment))
      .join("/");
  }

  private headers(): Record<string, string> {
    return {
      authorization: `Bearer ${this.token}`,
      accept: "application/vnd.github+json",
      "content-type": "application/json",
      "user-agent": "bukitjalilstadium-contribution-actions",
    };
  }

  private async requestAllowNotFound<T>(
    path: string,
    init: RequestInit = {},
  ): Promise<T | null> {
    try {
      return await this.request<T>(path, init);
    } catch (error) {
      if (error instanceof GitHubRequestError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  private async request<T = unknown>(
    path: string,
    init: RequestInit = {},
  ): Promise<T> {
    const response = await fetch(`${this.apiUrl}${path}`, {
      ...init,
      headers: {
        ...this.headers(),
        ...(init.headers ?? {}),
      },
    });

    if (!response.ok) {
      const detail = await response.text();
      throw new GitHubRequestError(
        `GitHub ${response.status} for ${init.method ?? "GET"} ${path}: ${detail.slice(0, 200)}`,
        response.status,
      );
    }

    return (await response.json()) as T;
  }
}
