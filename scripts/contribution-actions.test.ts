import { expect, test } from "vitest";

import {
  photoKeyFromPullRequestBody,
  pullRequestBody,
  updatePullRequestBodyForDelete,
} from "../functions/lib/pull-request-body.ts";
import type {
  ActionPullRequest,
  CommentClaimState,
} from "./contribution-actions-gate.ts";
import {
  ACTION_METADATA_KEY,
  runContributionAction,
  type BranchWorkspace,
  type ContributionActionDeps,
  type GitHubActionGateway,
  type ImageRotator,
  type PendingPhotoObject,
  type PendingPhotoStorage,
} from "./contribution-actions-runner.ts";
import {
  COMMAND_USAGE,
  contributionPhotoKeyFromJson,
  contributionPhotoPath,
  isBotUser,
  parseContributionBranch,
  parseContributionCommand,
  parseIssueCommentEvent,
  planRotation,
} from "./contribution-actions.ts";
import { requireR2Environment } from "./r2.ts";

const KEY_A = "pending/11111111-1111-4111-8111-111111111111.jpg";
const KEY_B = "pending/22222222-2222-4222-8222-222222222222.png";
const SUBMISSION = "c-12345678";
const PATH_1 = `data/contributions/${SUBMISSION}/photo-1.json`;
const PATH_2 = `data/contributions/${SUBMISSION}/photo-2.json`;

function photoJson(key: string): string {
  return JSON.stringify({ submissionId: SUBMISSION, photo: key });
}

test("parses valid reviewer commands", () => {
  expect(parseContributionCommand("/rotate 1 left")).toEqual({
    status: "command",
    command: { kind: "rotate", photo: 1, direction: "left" },
  });
  expect(parseContributionCommand("/rotate 2 right")).toEqual({
    status: "command",
    command: { kind: "rotate", photo: 2, direction: "right" },
  });
  expect(parseContributionCommand("/rotate 12 180")).toEqual({
    status: "command",
    command: { kind: "rotate", photo: 12, direction: "180" },
  });
  expect(parseContributionCommand("/delete 3")).toEqual({
    status: "command",
    command: { kind: "delete", photo: 3 },
  });
});

test("tolerates whitespace around and between command tokens", () => {
  expect(parseContributionCommand("  /rotate\t2   left \n")).toEqual({
    status: "command",
    command: { kind: "rotate", photo: 2, direction: "left" },
  });
  expect(parseContributionCommand("\n\t/delete   1\n")).toEqual({
    status: "command",
    command: { kind: "delete", photo: 1 },
  });
});

test("ignores ordinary comments instead of replying to them", () => {
  expect(parseContributionCommand("")).toEqual({ status: "ignored" });
  expect(parseContributionCommand("  Looks good to me  ")).toEqual({
    status: "ignored",
  });
  expect(parseContributionCommand("Thanks! /rotate 1 left would work")).toEqual(
    { status: "ignored" },
  );
});

test("rejects malformed, multiple and injection-shaped commands", () => {
  const invalid = [
    "/rotate 1",
    "/rotate 0 left",
    "/rotate -1 left",
    "/rotate 01 left",
    "/rotate 1 up",
    "/rotate 1 90",
    "/rotate 1 left extra",
    "/rotate $(id) left",
    "/rotate 1 left; rm -rf /",
    "/delete",
    "/delete 0",
    "/delete 1 extra",
    "/delete 1 && echo pwned",
    "/help",
    "/rotate 1 left\n/delete 2",
    "/rotate 1 left\nrm -rf /",
  ];

  for (const body of invalid) {
    expect(parseContributionCommand(body), body).toMatchObject({
      status: "invalid",
    });
  }
});

test("maps a Contribution branch and photo index to a safe file path", () => {
  expect(parseContributionBranch(`contribution/${SUBMISSION}`)).toBe(
    SUBMISSION,
  );
  expect(parseContributionBranch("main")).toBeNull();
  expect(parseContributionBranch("contribution/")).toBeNull();
  expect(parseContributionBranch("contribution/../escape")).toBeNull();
  expect(
    parseContributionBranch(`contribution/${SUBMISSION}/extra`),
  ).toBeNull();

  expect(contributionPhotoPath(SUBMISSION, 2)).toBe(PATH_2);
  expect(() => contributionPhotoPath(SUBMISSION, 0)).toThrow();
  expect(() => contributionPhotoPath("../escape", 1)).toThrow();
});

test("reads only pending photo keys from contribution JSON", () => {
  expect(contributionPhotoKeyFromJson(photoJson(KEY_A))).toBe(KEY_A);
  expect(
    contributionPhotoKeyFromJson(JSON.stringify({ photo: "seats/2J-2.jpg" })),
  ).toBeNull();
  expect(contributionPhotoKeyFromJson("not json")).toBeNull();
  expect(contributionPhotoKeyFromJson("null")).toBeNull();
});

test("plans clockwise sharp rotation angles from reviewer directions", () => {
  expect(planRotation(KEY_A, "left")).toEqual({
    clockwiseDegrees: 270,
    format: "jpeg",
    contentType: "image/jpeg",
  });
  expect(planRotation(KEY_A, "right").clockwiseDegrees).toBe(90);
  expect(planRotation(KEY_A, "180").clockwiseDegrees).toBe(180);
  expect(planRotation(KEY_B, "right")).toEqual({
    clockwiseDegrees: 90,
    format: "png",
    contentType: "image/png",
  });
  expect(() => planRotation("seats/2J-2.jpg", "right")).toThrow();
});

test("requires a complete R2 environment and names anything missing", () => {
  expect(() => requireR2Environment({})).toThrow(
    /R2_ACCOUNT_ID.*R2_ACCESS_KEY_ID.*R2_SECRET_ACCESS_KEY.*R2_BUCKET/,
  );
  expect(
    requireR2Environment({
      R2_ACCOUNT_ID: "account",
      R2_ACCESS_KEY_ID: "key",
      R2_SECRET_ACCESS_KEY: "secret",
      R2_BUCKET: "bucket",
    }),
  ).toEqual({
    accountId: "account",
    accessKeyId: "key",
    secretAccessKey: "secret",
    bucket: "bucket",
  });
});

test("parses issue_comment payloads defensively and detects bots", () => {
  const event = parseIssueCommentEvent({
    action: "created",
    issue: { number: 42, pull_request: { url: "https://example.test" } },
    comment: {
      id: 9001,
      body: "/delete 1",
      user: { login: "reviewer", type: "User" },
    },
  });
  expect(event).toEqual({
    action: "created",
    issueNumber: 42,
    isPullRequest: true,
    commentId: 9001,
    commentBody: "/delete 1",
    commentAuthor: "reviewer",
    commentAuthorType: "User",
  });
  expect(parseIssueCommentEvent(null)).toBeNull();
  expect(parseIssueCommentEvent({ action: "created" })).toBeNull();

  expect(isBotUser({ login: "github-actions[bot]", type: "Bot" })).toBe(true);
  expect(isBotUser({ login: "dependabot[bot]", type: "User" })).toBe(true);
  expect(isBotUser({ login: "reviewer", type: "User" })).toBe(false);
});

function previewUrl(key: string): string {
  return `https://storage.bukitjalilstadium.com/${key}`;
}

function bodyForTwoPhotos(): string {
  return pullRequestBody(
    {
      section: "107",
      photos: [KEY_A, KEY_B],
      date: "2026-12-13",
      caption: null,
      row: "CC",
      seat: "24",
      contributor: null,
    },
    SUBMISSION,
  );
}

test("delete body update removes only the preview, updates count, and is idempotent", () => {
  const body = bodyForTwoPhotos();

  const once = updatePullRequestBodyForDelete(body, KEY_A, 1);
  expect(once).not.toContain("https://storage.bukitjalilstadium.com/" + KEY_A);
  expect(once).toContain(
    "[![Photo 2](https://storage.bukitjalilstadium.com/" + KEY_B + ")]",
  );
  expect(once).toContain("1 photo(s).");
  expect(once).toContain("- Seat: `24`");
  expect(once).not.toContain("Photo 1]");

  const twice = updatePullRequestBodyForDelete(once, KEY_A, 1);
  expect(twice).toBe(once);

  const none = updatePullRequestBodyForDelete(twice, KEY_B, 0);
  expect(none).toContain("0 photo(s).");
  expect(none).not.toContain("Photo 2]");

  const countOnly = updatePullRequestBodyForDelete(body, null, 1);
  expect(countOnly).toContain("1 photo(s).");
  expect(countOnly).toContain("Photo 1]");
});

test("reads a deleted photo's key back from its PR body preview line", () => {
  expect(photoKeyFromPullRequestBody(bodyForTwoPhotos(), 1)).toBe(KEY_A);
  expect(photoKeyFromPullRequestBody(bodyForTwoPhotos(), 2)).toBe(KEY_B);
  expect(photoKeyFromPullRequestBody(bodyForTwoPhotos(), 3)).toBeNull();

  const afterDelete = updatePullRequestBodyForDelete(
    bodyForTwoPhotos(),
    KEY_A,
    1,
  );
  expect(photoKeyFromPullRequestBody(afterDelete, 1)).toBeNull();
  expect(photoKeyFromPullRequestBody(afterDelete, 2)).toBe(KEY_B);
});

function commentPayload(
  body: string,
  overrides: {
    login?: string;
    type?: string;
    issueNumber?: number;
    commentId?: number;
    isPullRequest?: boolean;
  } = {},
): unknown {
  return {
    action: "created",
    issue: {
      number: overrides.issueNumber ?? 42,
      pull_request:
        overrides.isPullRequest === false ? undefined : { url: "pr" },
    },
    comment: {
      id: overrides.commentId ?? 9001,
      body,
      user: {
        login: overrides.login ?? "reviewer",
        type: overrides.type ?? "User",
      },
    },
  };
}

function pullRequest(
  overrides: Partial<ActionPullRequest> = {},
): ActionPullRequest {
  return {
    number: 42,
    state: "open",
    merged: false,
    body: null,
    headRef: `contribution/${SUBMISSION}`,
    headSha: "head-sha",
    headRepoFullName: "owner/repo",
    baseRepoFullName: "owner/repo",
    ...overrides,
  };
}

class FakeGitHub implements GitHubActionGateway {
  claimState: CommentClaimState = "new";
  permission = "write";
  pr = pullRequest();
  comments: string[] = [];
  reactions: string[] = [];
  claimed = false;
  bodyUpdates: string[] = [];
  permissionLookups: string[] = [];

  async getCommentState(): Promise<CommentClaimState> {
    return this.claimState;
  }
  async claimComment(): Promise<void> {
    this.claimed = true;
    if (this.claimState === "new") this.claimState = "in-progress";
  }
  async react(
    _commentId: number,
    content: "rocket" | "confused",
  ): Promise<void> {
    this.reactions.push(content);
  }
  async getPullRequest(): Promise<ActionPullRequest> {
    return this.pr;
  }
  async getPermission(username: string): Promise<string> {
    this.permissionLookups.push(username);
    return this.permission;
  }
  async updatePullRequestBody(_number: number, body: string): Promise<void> {
    this.bodyUpdates.push(body);
  }
  async postComment(_number: number, body: string): Promise<void> {
    this.comments.push(body);
  }
}

class FakeWorkspace implements BranchWorkspace {
  files: Map<string, string>;
  removed: string[] = [];
  removedHistory = new Set<string>();
  closed = false;

  constructor(files: Record<string, string>) {
    this.files = new Map(Object.entries(files));
  }
  async readFile(path: string): Promise<string | null> {
    return this.files.get(path) ?? null;
  }
  async removeFile(path: string): Promise<{ remainingPhotoCount: number }> {
    if (!this.files.has(path)) throw new Error("missing file");
    this.files.delete(path);
    this.removed.push(path);
    this.removedHistory.add(path);
    return { remainingPhotoCount: await this.countContributionPhotos() };
  }
  async countContributionPhotos(): Promise<number> {
    return [...this.files.keys()].filter((path) =>
      /^data\/contributions\/[^/]+\/photo-[1-9][0-9]*\.json$/.test(path),
    ).length;
  }
  async fileWasRemoved(path: string): Promise<boolean> {
    return this.removedHistory.has(path);
  }
  async close(): Promise<void> {
    this.closed = true;
  }
}

class FakeStorage implements PendingPhotoStorage {
  objects = new Map<string, PendingPhotoObject>();
  puts: {
    key: string;
    bytes: Uint8Array;
    options: {
      contentType: string;
      cacheControl: string;
      metadata: Record<string, string>;
    };
  }[] = [];
  deletes: string[] = [];

  async get(key: string): Promise<PendingPhotoObject | null> {
    return this.objects.get(key) ?? null;
  }
  async put(
    key: string,
    bytes: Uint8Array,
    options: {
      contentType: string;
      cacheControl: string;
      metadata: Record<string, string>;
    },
  ): Promise<void> {
    this.puts.push({ key, bytes, options });
    this.objects.set(key, {
      bytes,
      contentType: options.contentType,
      metadata: options.metadata,
    });
  }
  async delete(key: string): Promise<void> {
    this.deletes.push(key);
    this.objects.delete(key);
  }
}

class FakeImages implements ImageRotator {
  calls: { bytes: Uint8Array; plan: ReturnType<typeof planRotation> }[] = [];
  async rotate(
    bytes: Uint8Array,
    plan: ReturnType<typeof planRotation>,
  ): Promise<Uint8Array> {
    this.calls.push({ bytes, plan });
    return new Uint8Array([...bytes].reverse());
  }
}

function setup({
  files = {
    [PATH_1]: photoJson(KEY_A),
    [PATH_2]: photoJson(KEY_B),
  },
  pr = pullRequest(),
  permission = "write",
  claimState = "new" as CommentClaimState,
}: {
  files?: Record<string, string>;
  pr?: ActionPullRequest;
  permission?: string;
  claimState?: CommentClaimState;
} = {}) {
  const github = new FakeGitHub();
  github.pr = pr;
  github.permission = permission;
  github.claimState = claimState;
  const workspace = new FakeWorkspace(files);
  const storage = new FakeStorage();
  storage.objects.set(KEY_A, {
    bytes: new Uint8Array([1, 2, 3]),
    contentType: "image/jpeg",
    metadata: null,
  });
  storage.objects.set(KEY_B, {
    bytes: new Uint8Array([4, 5, 6]),
    contentType: "image/png",
    metadata: null,
  });
  const images = new FakeImages();
  let workspaceOpened = false;
  let workspaceFactory: (
    pr: ActionPullRequest,
  ) => Promise<BranchWorkspace> = async () => workspace;
  const deps: ContributionActionDeps = {
    repository: "owner/repo",
    github,
    storage,
    images,
    async openWorkspace(pr) {
      workspaceOpened = true;
      return workspaceFactory(pr);
    },
  };
  return {
    deps,
    github,
    workspace,
    storage,
    images,
    get workspaceOpened() {
      return workspaceOpened;
    },
    setWorkspaceFactory(factory: typeof workspaceFactory) {
      workspaceFactory = factory;
    },
  };
}

test("a write-permission reviewer rotates the pending photo in place", async () => {
  const fixture = setup();
  const result = await runContributionAction(
    commentPayload("/rotate 1 right"),
    fixture.deps,
  );

  expect(result).toEqual({
    status: "rotated",
    photo: 1,
    direction: "right",
  });
  expect(fixture.github.claimed).toBe(true);
  expect(fixture.images.calls.length).toBe(1);
  expect(fixture.images.calls[0].plan.clockwiseDegrees).toBe(90);
  expect(fixture.storage.puts.length).toBe(1);
  expect(fixture.storage.puts[0].key).toBe(KEY_A);
  expect(fixture.storage.puts[0].options).toMatchObject({
    contentType: "image/jpeg",
    cacheControl: "no-store",
    metadata: { [ACTION_METADATA_KEY]: "9001" },
  });
  expect(Array.from(fixture.storage.puts[0].bytes)).toEqual([3, 2, 1]);
  expect(fixture.github.comments.join("\n")).toContain("Photo 1");
  expect(fixture.github.comments.join("\n")).toContain("90° right");
  expect(fixture.github.reactions).toEqual(["rocket"]);
  expect(fixture.workspace.closed).toBe(true);
});

test("a retried rotation sees its R2 marker and never rotates twice", async () => {
  const fixture = setup({ claimState: "in-progress" });
  fixture.storage.objects.set(KEY_A, {
    bytes: new Uint8Array([9, 8, 7]),
    contentType: "image/jpeg",
    metadata: { [ACTION_METADATA_KEY]: "9001" },
  });

  const result = await runContributionAction(
    commentPayload("/rotate 1 right"),
    fixture.deps,
  );

  expect(result.status).toBe("rotated");
  expect(fixture.github.claimed).toBe(false);
  expect(fixture.images.calls).toEqual([]);
  expect(fixture.storage.puts).toEqual([]);
  expect(fixture.github.comments.join("\n")).toContain("Rotated Photo 1");
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("rotation marker keeps earlier comment IDs when later comments rotate", async () => {
  const fixture = setup();
  fixture.storage.objects.set(KEY_A, {
    bytes: new Uint8Array([9, 8, 7]),
    contentType: "image/jpeg",
    metadata: { [ACTION_METADATA_KEY]: "1111" },
  });

  await runContributionAction(
    commentPayload("/rotate 1 right", { commentId: 9001 }),
    fixture.deps,
  );
  expect(fixture.images.calls.length).toBe(1);
  expect(fixture.storage.puts[0].options.metadata).toEqual({
    [ACTION_METADATA_KEY]: "1111,9001",
  });

  fixture.images.calls = [];
  fixture.storage.puts = [];
  fixture.github.comments = [];
  fixture.github.reactions = [];
  fixture.github.claimState = "in-progress";

  const result = await runContributionAction(
    commentPayload("/rotate 1 left", { commentId: 1111 }),
    fixture.deps,
  );

  expect(result.status).toBe("rotated");
  expect(fixture.images.calls).toEqual([]);
  expect(fixture.storage.puts).toEqual([]);
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("the exact repository owner may act without a permission hit", async () => {
  const fixture = setup({ permission: "none" });
  const result = await runContributionAction(
    commentPayload("/rotate 2 180", { login: "OWNER" }),
    fixture.deps,
  );

  expect(result.status).toBe("rotated");
  expect(fixture.github.permissionLookups).toEqual([]);
});

test("read-only and unauthorized reviewers are ignored without side effects", async () => {
  for (const permission of ["read", "none", "triage", "maintain"]) {
    const fixture = setup({ permission });
    const result = await runContributionAction(
      commentPayload("/rotate 1 right"),
      fixture.deps,
    );

    expect(result).toEqual({ status: "ignored", reason: "unauthorized" });
    expect(fixture.github.claimed).toBe(false);
    expect(fixture.workspaceOpened).toBe(false);
    expect(fixture.storage.puts).toEqual([]);
    expect(fixture.github.comments).toEqual([]);
  }
});

test("bots, non-Contribution PRs, fork heads and closed PRs are ignored", async () => {
  const bot = setup();
  expect(
    await runContributionAction(
      commentPayload("/rotate 1 right", {
        login: "github-actions[bot]",
        type: "Bot",
      }),
      bot.deps,
    ),
  ).toEqual({ status: "ignored", reason: "bot" });
  expect(bot.github.claimed).toBe(false);

  const devPr = setup({
    pr: pullRequest({ headRef: "feat/contribution-review-actions" }),
  });
  expect(
    await runContributionAction(commentPayload("/delete 1"), devPr.deps),
  ).toEqual({ status: "ignored", reason: "not-a-contribution-pr" });
  expect(devPr.github.claimed).toBe(false);

  const forkPr = setup({
    pr: pullRequest({ headRepoFullName: "someone/fork" }),
  });
  expect(
    await runContributionAction(commentPayload("/delete 1"), forkPr.deps),
  ).toEqual({ status: "ignored", reason: "not-same-repo" });

  const closed = setup({ pr: pullRequest({ state: "closed" }) });
  expect(
    await runContributionAction(commentPayload("/delete 1"), closed.deps),
  ).toEqual({ status: "ignored", reason: "not-open" });
});

test("ordinary comments and completed reruns do nothing", async () => {
  const normal = setup();
  expect(
    await runContributionAction(commentPayload("LGTM"), normal.deps),
  ).toEqual({ status: "ignored", reason: "not-a-command" });
  expect(normal.github.claimed).toBe(false);

  const rerun = setup({ claimState: "completed" });
  expect(
    await runContributionAction(commentPayload("/rotate 1 right"), rerun.deps),
  ).toEqual({ status: "ignored", reason: "already-processed" });
  expect(rerun.github.claimed).toBe(false);
  expect(rerun.storage.puts).toEqual([]);
});

test("malformed commands get a short usage reply and no side effects", async () => {
  const fixture = setup();
  const result = await runContributionAction(
    commentPayload("/rotate 1; rm -rf /"),
    fixture.deps,
  );

  expect(result).toEqual({ status: "usage", reason: "malformed-rotate" });
  expect(fixture.github.claimed).toBe(true);
  expect(fixture.github.comments).toEqual([
    `Not a valid reviewer command. ${COMMAND_USAGE}`,
  ]);
  expect(fixture.github.reactions).toEqual(["confused"]);
  expect(fixture.workspaceOpened).toBe(false);
  expect(fixture.storage.puts).toEqual([]);
  expect(fixture.github.bodyUpdates).toEqual([]);
});

test("missing photos and missing uploads are rejected without touching storage", async () => {
  const missingFile = setup({ files: {} });
  expect(
    await runContributionAction(
      commentPayload("/rotate 1 right"),
      missingFile.deps,
    ),
  ).toEqual({ status: "rejected", reason: "photo-not-found" });
  expect(missingFile.storage.puts).toEqual([]);
  expect(missingFile.github.comments[0]).toContain("Photo 1");
  expect(missingFile.github.reactions).toEqual(["confused"]);

  const fixture = setup();
  fixture.storage.objects.delete(KEY_A);
  expect(
    await runContributionAction(
      commentPayload("/rotate 1 right"),
      fixture.deps,
    ),
  ).toEqual({ status: "rejected", reason: "upload-not-found" });
  expect(fixture.storage.puts).toEqual([]);
});

test("workspace open failures notify the PR and stay retryable", async () => {
  const fixture = setup();
  fixture.setWorkspaceFactory(async () => {
    throw new Error("head moved");
  });

  await expect(
    runContributionAction(commentPayload("/rotate 1 right"), fixture.deps),
  ).rejects.toThrow("head moved");
  expect(fixture.github.claimed).toBe(true);
  expect(fixture.github.comments[0]).toContain("no changes were made");
  expect(fixture.github.reactions).toEqual([]);
  expect(fixture.storage.puts).toEqual([]);
});

test("delete removes the JSON file, pending upload, and PR body preview/count", async () => {
  const fixture = setup({ pr: pullRequest({ body: bodyForTwoPhotos() }) });

  const result = await runContributionAction(
    commentPayload("/delete 1"),
    fixture.deps,
  );

  expect(result).toEqual({
    status: "deleted",
    photo: 1,
    photoKey: KEY_A,
    remainingPhotoCount: 1,
  });
  expect(fixture.workspace.removed).toEqual([PATH_1]);
  expect(fixture.storage.deletes).toEqual([KEY_A]);
  expect(fixture.storage.objects.has(KEY_A)).toBe(false);
  expect(fixture.github.bodyUpdates.length).toBe(1);
  expect(fixture.github.bodyUpdates[0]).not.toContain(KEY_A);
  expect(fixture.github.bodyUpdates[0]).toContain(KEY_B);
  expect(fixture.github.bodyUpdates[0]).toContain("1 photo(s).");
  expect(fixture.github.comments[0]).toContain("Deleted Photo 1");
  expect(fixture.github.reactions).toEqual(["rocket"]);
  expect(fixture.workspace.closed).toBe(true);
});

test("delete trusts the contribution JSON key over an edited PR body", async () => {
  const body = bodyForTwoPhotos();
  const swappedBody = body
    .replace(`[![Photo 1](${previewUrl(KEY_A)})](${previewUrl(KEY_A)})`, "TEMP")
    .replace(
      `[![Photo 2](${previewUrl(KEY_B)})](${previewUrl(KEY_B)})`,
      `[![Photo 2](${previewUrl(KEY_A)})](${previewUrl(KEY_A)})`,
    )
    .replace(
      "TEMP",
      `[![Photo 1](${previewUrl(KEY_B)})](${previewUrl(KEY_B)})`,
    );
  const fixture = setup({
    files: { [PATH_1]: photoJson(KEY_B) },
    pr: pullRequest({ body: swappedBody }),
  });

  const result = await runContributionAction(
    commentPayload("/delete 1"),
    fixture.deps,
  );

  expect(result).toEqual({
    status: "deleted",
    photo: 1,
    photoKey: KEY_B,
    remainingPhotoCount: 0,
  });
  expect(fixture.storage.deletes).toEqual([KEY_B]);
  expect(fixture.storage.objects.has(KEY_A)).toBe(true);
});

test("delete skips the body PATCH when the fetched body is already updated", async () => {
  const originalBody = pullRequestBody(
    {
      section: "107",
      photos: [KEY_A],
      date: null,
      caption: null,
      row: null,
      seat: null,
      contributor: null,
    },
    SUBMISSION,
  );
  const alreadyUpdated = updatePullRequestBodyForDelete(originalBody, KEY_A, 0);
  const fixture = setup({
    files: { [PATH_1]: photoJson(KEY_A) },
    pr: pullRequest({ body: alreadyUpdated }),
  });

  await runContributionAction(commentPayload("/delete 1"), fixture.deps);

  expect(fixture.storage.deletes).toEqual([KEY_A]);
  expect(fixture.github.bodyUpdates).toEqual([]);
});

test("delete updates the count even when the PR body heading was edited", async () => {
  const editedHeading = bodyForTwoPhotos().replace(
    /^Contribution .*$/m,
    "Contribution for Section 107, 2 photo(s).",
  );
  const fixture = setup({
    pr: pullRequest({ body: editedHeading }),
  });

  await runContributionAction(commentPayload("/delete 1"), fixture.deps);

  expect(fixture.github.bodyUpdates.length).toBe(1);
  expect(fixture.github.bodyUpdates[0]).toContain("1 photo(s).");
  expect(fixture.github.bodyUpdates[0]).not.toContain(KEY_A);
});

test("delete does not rewrite a caption that looks like a photo count", async () => {
  const body = pullRequestBody(
    {
      section: "107",
      photos: [KEY_A, KEY_B],
      date: "2026-12-13",
      caption: "3 photo(s).",
      row: "CC",
      seat: "24",
      contributor: null,
    },
    SUBMISSION,
  )
    .replace(/^Contribution .*$/m, "Contribution for Section 107.")
    .replace(/^- .*$/gm, "");
  const fixture = setup({ pr: pullRequest({ body }) });

  await runContributionAction(commentPayload("/delete 1"), fixture.deps);

  expect(fixture.github.bodyUpdates.length).toBe(1);
  expect(fixture.github.bodyUpdates[0]).toContain("3 photo(s).");
  expect(fixture.github.bodyUpdates[0]).not.toContain(KEY_A);
  expect(fixture.github.comments[0]).toContain(
    "no longer has a photo count line",
  );
});

test("a retried delete reconciles the body after the push already happened", async () => {
  const fixture = setup({
    files: { [PATH_2]: photoJson(KEY_B) },
    pr: pullRequest({ body: bodyForTwoPhotos() }),
    claimState: "in-progress",
  });
  fixture.workspace.removedHistory.add(PATH_1);

  const result = await runContributionAction(
    commentPayload("/delete 1"),
    fixture.deps,
  );

  expect(result).toEqual({
    status: "deleted",
    photo: 1,
    photoKey: KEY_A,
    remainingPhotoCount: 1,
  });
  expect(fixture.workspace.removed).toEqual([]);
  expect(fixture.storage.deletes).toEqual([KEY_A]);
  expect(fixture.github.bodyUpdates.length).toBe(1);
  expect(fixture.github.bodyUpdates[0]).toContain("1 photo(s).");
  expect(fixture.github.bodyUpdates[0]).not.toContain(KEY_A);
  expect(fixture.github.comments[0]).toContain("Deleted Photo 1");
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("a retried delete with the body already updated finishes confirmation", async () => {
  const body = updatePullRequestBodyForDelete(bodyForTwoPhotos(), KEY_A, 1);
  const fixture = setup({
    files: { [PATH_2]: photoJson(KEY_B) },
    pr: pullRequest({ body }),
    claimState: "new",
  });
  fixture.workspace.removedHistory.add(PATH_1);

  const result = await runContributionAction(
    commentPayload("/delete 1"),
    fixture.deps,
  );

  expect(result).toEqual({
    status: "deleted",
    photo: 1,
    photoKey: null,
    remainingPhotoCount: 1,
  });
  expect(fixture.storage.deletes).toEqual([]);
  expect(fixture.github.bodyUpdates).toEqual([]);
  expect(fixture.github.comments[0]).toContain("Deleted Photo 1");
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("a retried delete for a never-existing file still reports not found", async () => {
  const fixture = setup({
    files: { [PATH_2]: photoJson(KEY_B) },
    claimState: "in-progress",
  });

  const result = await runContributionAction(
    commentPayload("/delete 1"),
    fixture.deps,
  );

  expect(result).toEqual({ status: "rejected", reason: "photo-not-found" });
  expect(fixture.storage.deletes).toEqual([]);
  expect(fixture.github.comments[0]).toContain("Photo 1 was not found");
  expect(fixture.github.reactions).toEqual(["confused"]);
});
