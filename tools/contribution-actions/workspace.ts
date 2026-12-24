/**
 * A temporary worktree of the pull request head. Workflow code stays on the
 * trusted default branch; only this directory's git tree is touched, and the
 * tool never executes files from it.
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";

import { CONTRIBUTIONS_DIR } from "../../app/lib/submission.ts";
import type { ActionPullRequest } from "../../scripts/contribution-actions-gate.ts";
import type { BranchWorkspace } from "../../scripts/contribution-actions-runner.ts";
import { parseContributionBranch } from "../../scripts/contribution-actions.ts";
import { messageFor } from "../../scripts/errors.ts";

const BOT_EMAIL = "41898282+github-actions[bot]@users.noreply.github.com";

export class GitBranchWorkspace implements BranchWorkspace {
  private readonly directory: string;
  private readonly contributionId: string;
  private readonly headRef: string;

  private constructor(
    directory: string,
    contributionId: string,
    headRef: string,
  ) {
    this.directory = directory;
    this.contributionId = contributionId;
    this.headRef = headRef;
  }

  static open(pr: ActionPullRequest): GitBranchWorkspace {
    const contributionId = parseContributionBranch(pr.headRef);
    if (!contributionId) {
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

    return new GitBranchWorkspace(directory, contributionId, pr.headRef);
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

  async removeFile(
    path: string,
    actionMarker: string,
  ): Promise<{ remainingPhotoCount: number }> {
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
      `Remove ${path}\n\nContribution-Action: ${actionMarker}`,
    ]);
    git([
      "-C",
      this.directory,
      "push",
      "origin",
      `HEAD:refs/heads/${this.headRef}`,
    ]);

    return { remainingPhotoCount: await this.countContributionPhotos() };
  }

  async countContributionPhotos(): Promise<number> {
    const contributionDirectory = join(
      this.directory,
      CONTRIBUTIONS_DIR,
      this.contributionId,
    );
    let entries: string[] = [];
    try {
      entries = readdirSync(contributionDirectory);
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }

    return entries.filter((name) => /^photo-[1-9][0-9]*\.json$/.test(name))
      .length;
  }

  async fileRemovalOrdinal(
    path: string,
    commentId: number,
  ): Promise<number | null> {
    this.safePath(path);
    const output = git([
      "-C",
      this.directory,
      "log",
      "--diff-filter=D",
      "--format=%ae%x00%B",
      "-1",
      "--",
      path,
    ]).trim();
    const separator = output.indexOf("\0");
    if (separator === -1) return null;
    if (output.slice(0, separator).trim() !== BOT_EMAIL) return null;

    for (const line of output.slice(separator + 1).split("\n")) {
      const match = /^Contribution-Action: (\d+):([1-9][0-9]*)$/.exec(
        line.trim(),
      );
      if (match && Number(match[1]) === commentId) return Number(match[2]);
    }
    return null;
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

function git(args: string[]): string {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: gitEnvironment(),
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

/**
 * Pass the workflow token to git for this process only, rather than leaving it
 * persisted in `.git/config` while dependency install scripts run.
 */
function gitEnvironment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env };
  const token = process.env.GITHUB_TOKEN;
  if (!token) return env;

  const basic = Buffer.from(`x-access-token:${token}`).toString("base64");
  env.GIT_CONFIG_COUNT = "1";
  env.GIT_CONFIG_KEY_0 = "http.https://github.com/.extraheader";
  env.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: basic ${basic}`;
  return env;
}

function isEnoent(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "ENOENT"
  );
}
