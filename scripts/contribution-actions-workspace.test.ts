import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { expect, test } from "vitest";

import { GitBranchWorkspace } from "../tools/contribution-actions/workspace.ts";

const BRANCH = "contribution/c-12345678";
const DIRECTORY = "data/contributions/c-12345678";
const PHOTO_1 = `${DIRECTORY}/photo-1.json`;
const PHOTO_2 = `${DIRECTORY}/photo-2.json`;
const KEY_1 = "pending/11111111-1111-4111-8111-111111111111.jpg";
const KEY_2 = "pending/22222222-2222-4222-8222-222222222222.png";

function git(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: { ...process.env, GIT_CONFIG_NOSYSTEM: "1" },
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

test("the real git workspace reads, removes, commits and pushes a photo file", async () => {
  const root = mkdtempSync(join(tmpdir(), "contribution-actions-test-"));
  const originalCwd = process.cwd();
  try {
    const origin = join(root, "origin.git");
    const work = join(root, "work");
    git(root, ["init", "--bare", origin]);
    git(root, ["init", work]);
    git(work, ["config", "user.name", "Test"]);
    git(work, ["config", "user.email", "test@example.com"]);
    git(work, ["checkout", "-b", BRANCH]);

    mkdirSync(join(work, DIRECTORY), { recursive: true });
    writeFileSync(
      join(work, PHOTO_1),
      JSON.stringify({ submissionId: "c-12345678", photo: KEY_1 }),
    );
    writeFileSync(
      join(work, PHOTO_2),
      JSON.stringify({ submissionId: "c-12345678", photo: KEY_2 }),
    );
    git(work, ["add", "."]);
    git(work, ["commit", "-m", "Add Contribution"]);
    git(work, ["remote", "add", "origin", origin]);
    git(work, ["push", "-u", "origin", BRANCH]);

    const headSha = git(work, ["rev-parse", "HEAD"]);
    process.chdir(work);

    const workspace = await GitBranchWorkspace.open({
      number: 42,
      state: "open",
      merged: false,
      body: null,
      headRef: BRANCH,
      headSha,
      headRepoFullName: "owner/repo",
      baseRepoFullName: "owner/repo",
    });
    try {
      expect(await workspace.readFile(PHOTO_1)).toContain(KEY_1);
      expect(await workspace.readFile(`${DIRECTORY}/photo-9.json`)).toBeNull();
      expect(await workspace.fileWasRemovedBy(PHOTO_1, "9001:1")).toBe(false);

      const removed = await workspace.removeFile(PHOTO_1, "9001:1");
      expect(removed.remainingPhotoCount).toBe(1);
      expect(await workspace.countContributionPhotos()).toBe(1);
      expect(await workspace.fileWasRemovedBy(PHOTO_1, "9001:1")).toBe(true);
      expect(await workspace.fileWasRemovedBy(PHOTO_1, "9001:2")).toBe(false);
    } finally {
      await workspace.close();
    }

    expect(() => git(origin, ["show", `${BRANCH}:${PHOTO_1}`])).toThrow();
    expect(git(origin, ["show", `${BRANCH}:${PHOTO_2}`])).toContain(KEY_2);
    const commitMessage = git(origin, ["log", "-1", "--format=%B", BRANCH]);
    expect(commitMessage).toContain(`Remove ${PHOTO_1}`);
    expect(commitMessage).toContain("Contribution-Action: 9001:1");
  } finally {
    process.chdir(originalCwd);
    rmSync(root, { recursive: true, force: true });
  }
});
