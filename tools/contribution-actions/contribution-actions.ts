/**
 * Reviewer commands for Contribution pull requests, run by GitHub Actions on
 * `issue_comment` (created).
 *
 * The comment body is read from the event JSON and only ever parsed as data by
 * the pure planner in `scripts/contribution-actions.ts`; it is never spliced
 * into a shell command. Git operations run against a temporary worktree of the
 * PR head, while the workflow itself stays on trusted default-branch code.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

import {
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import sharp from "sharp";

import { CONTRIBUTIONS_DIR } from "../../app/lib/submission.ts";
import {
  runContributionAction,
  type ActionPullRequest,
  type BranchWorkspace,
  type GitHubActionGateway,
  type ImageRotator,
  type PendingPhotoObject,
  type PendingPhotoStorage,
} from "../../scripts/contribution-actions-runner.ts";
import {
  parseContributionBranch,
  type RotationPlan,
} from "../../scripts/contribution-actions.ts";

const JPEG_QUALITY = 90;
const PROCESSED_REACTIONS = new Set(["eyes", "rocket", "confused"]);
const DEFAULT_API = "https://api.github.com";

interface GitHubOptions {
  repository: string;
  token: string;
  apiUrl: string;
}

class GitHubClient implements GitHubActionGateway {
  private readonly repository: string;
  private readonly token: string;
  private readonly apiUrl: string;
  private ownLogins: Set<string> | null = null;

  constructor(options: GitHubOptions) {
    this.repository = options.repository;
    this.token = options.token;
    this.apiUrl = options.apiUrl.replace(/\/+$/, "");
  }

  async hasProcessedComment(commentId: number): Promise<boolean> {
    const ownLogins = await this.getOwnLogins();
    const path = `/repos/${this.repoPath()}/issues/comments/${commentId}/reactions?per_page=100`;

    for (let page = 1; page <= 10; page += 1) {
      const reactions = await this.request<
        {
          content?: string;
          user?: { login?: string };
        }[]
      >(`${path}&page=${page}`);

      if (
        reactions.some(
          (reaction) =>
            typeof reaction.content === "string" &&
            PROCESSED_REACTIONS.has(reaction.content) &&
            typeof reaction.user?.login === "string" &&
            ownLogins.has(reaction.user.login.toLowerCase()),
        )
      ) {
        return true;
      }

      if (reactions.length < 100) return false;
    }

    return false;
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
    const response = await fetch(
      `${this.apiUrl}/repos/${this.repoPath()}/collaborators/${encodeURIComponent(username)}/permission`,
      { headers: this.headers() },
    );

    if (response.status === 404) return "none";
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(
        `GitHub ${response.status} checking permission for ${username}: ${detail.slice(0, 200)}`,
      );
    }

    const data = (await response.json()) as { permission?: unknown };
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
      throw new Error(
        `GitHub ${response.status} for ${init.method ?? "GET"} ${path}: ${detail.slice(0, 200)}`,
      );
    }

    return (await response.json()) as T;
  }
}

class R2PendingStorage implements PendingPhotoStorage {
  private client: S3Client | null = null;
  private bucket = "";

  async get(key: string): Promise<PendingPhotoObject | null> {
    const client = this.ensureClient();
    try {
      const object = await client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: key }),
      );
      if (!object.Body) throw new Error(`empty R2 object for ${key}`);

      return {
        bytes: await object.Body.transformToByteArray(),
        contentType:
          typeof object.ContentType === "string" ? object.ContentType : null,
      };
    } catch (error) {
      if (isS3NotFound(error)) return null;
      throw error;
    }
  }

  async put(
    key: string,
    bytes: Uint8Array,
    options: { contentType: string; cacheControl: string },
  ): Promise<void> {
    const client = this.ensureClient();
    await client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: Buffer.from(bytes),
        ContentType: options.contentType,
        CacheControl: options.cacheControl,
      }),
    );
  }

  private ensureClient(): S3Client {
    if (this.client) return this.client;

    const values = {
      R2_ACCOUNT_ID: process.env.R2_ACCOUNT_ID,
      R2_ACCESS_KEY_ID: process.env.R2_ACCESS_KEY_ID,
      R2_SECRET_ACCESS_KEY: process.env.R2_SECRET_ACCESS_KEY,
      R2_BUCKET: process.env.R2_BUCKET,
    };
    const missing = Object.entries(values)
      .filter(([, value]) => !value)
      .map(([name]) => name);

    if (missing.length > 0) {
      throw new Error(`missing R2 configuration: ${missing.join(", ")}`);
    }

    this.bucket = values.R2_BUCKET!;
    this.client = new S3Client({
      region: "auto",
      endpoint: `https://${values.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
      credentials: {
        accessKeyId: values.R2_ACCESS_KEY_ID!,
        secretAccessKey: values.R2_SECRET_ACCESS_KEY!,
      },
    });
    return this.client;
  }
}

class GitBranchWorkspace implements BranchWorkspace {
  private readonly directory: string;
  private readonly submissionId: string;
  private readonly headRef: string;

  private constructor(
    directory: string,
    submissionId: string,
    headRef: string,
  ) {
    this.directory = directory;
    this.submissionId = submissionId;
    this.headRef = headRef;
  }

  static open(pr: ActionPullRequest): GitBranchWorkspace {
    const submissionId = parseContributionBranch(pr.headRef);
    if (!submissionId) {
      throw new Error(`not a Contribution branch: ${pr.headRef}`);
    }

    git(["fetch", "--no-tags", "origin", `refs/heads/${pr.headRef}`]);
    const fetchedSha = git(["rev-parse", "FETCH_HEAD"]).trim();
    if (fetchedSha !== pr.headSha) {
      throw new Error(
        "the Contribution pull request head moved; retry the command",
      );
    }

    const directory = mkdtempSync(join(tmpdir(), "contribution-actions-"));
    try {
      git(["worktree", "add", "--detach", directory, fetchedSha]);
    } catch (error) {
      rmSync(directory, { recursive: true, force: true });
      throw error;
    }

    return new GitBranchWorkspace(directory, submissionId, pr.headRef);
  }

  async readFile(path: string): Promise<string | null> {
    const full = this.safePath(path);
    try {
      return readFileSync(full, "utf8");
    } catch (error) {
      if (isEnoent(error)) return null;
      throw error;
    }
  }

  async removeFile(path: string): Promise<{ remainingPhotoCount: number }> {
    this.safePath(path);

    git(["-C", this.directory, "rm", "--", path]);
    git([
      "-C",
      this.directory,
      "-c",
      "user.name=github-actions[bot]",
      "-c",
      "user.email=41898282+github-actions[bot]@users.noreply.github.com",
      "commit",
      "-m",
      `Remove ${path}`,
    ]);
    git([
      "-C",
      this.directory,
      "push",
      "origin",
      `HEAD:refs/heads/${this.headRef}`,
    ]);

    const contributionDirectory = join(
      this.directory,
      CONTRIBUTIONS_DIR,
      this.submissionId,
    );
    let entries: string[] = [];
    try {
      entries = readdirSync(contributionDirectory);
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }

    return {
      remainingPhotoCount: entries.filter((name) =>
        /^photo-[1-9][0-9]*\.json$/.test(name),
      ).length,
    };
  }

  async close(): Promise<void> {
    try {
      git(["worktree", "remove", "--force", this.directory]);
    } catch {
      rmSync(this.directory, { recursive: true, force: true });
      try {
        git(["worktree", "prune"]);
      } catch {
        // Best effort cleanup only.
      }
    }
  }

  private safePath(path: string): string {
    const root = resolve(this.directory) + sep;
    const full = resolve(this.directory, path);
    if (!full.startsWith(root)) {
      throw new Error(`refusing path outside the PR worktree: ${path}`);
    }
    return full;
  }
}

const sharpRotator: ImageRotator = {
  async rotate(bytes: Uint8Array, plan: RotationPlan): Promise<Uint8Array> {
    const pipeline = sharp(Buffer.from(bytes)).rotate(plan.clockwiseDegrees);
    const formatted =
      plan.format === "png"
        ? pipeline.toFormat("png")
        : pipeline.toFormat("jpeg", { quality: JPEG_QUALITY });
    return new Uint8Array(await formatted.toBuffer());
  },
};

function git(args: string[]): string {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    const stderr =
      typeof error === "object" && error !== null && "stderr" in error
        ? String((error as { stderr?: unknown }).stderr ?? "")
        : "";
    throw new Error(
      `git ${args[0] ?? ""} failed: ${stderr.trim() || messageFor(error)}`,
      { cause: error },
    );
  }
}

function isS3NotFound(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as {
    name?: string;
    $metadata?: { httpStatusCode?: number };
  };
  return (
    candidate.name === "NoSuchKey" ||
    candidate.name === "NotFound" ||
    candidate.$metadata?.httpStatusCode === 404
  );
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}

function messageFor(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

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
    apiUrl: process.env.GITHUB_API_URL ?? DEFAULT_API,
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

main().catch((error: unknown) => {
  console.error(`contribution-actions: ${messageFor(error)}`);
  process.exitCode = 1;
});
