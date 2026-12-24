import { expect, test } from "vitest";

import {
  pullRequestBody,
  updatePullRequestBodyForDelete,
} from "../functions/lib/pull-request-body.ts";
import {
  runContributionAction,
  type ActionPullRequest,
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
  parseContributionPhotoPath,
  parseIssueCommentEvent,
  planRotation,
} from "./contribution-actions.ts";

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
    command: { kind: "rotate", photo: 1, direction: "left", degrees: 90 },
  });
  expect(parseContributionCommand("/rotate 2 right")).toEqual({
    status: "command",
    command: { kind: "rotate", photo: 2, direction: "right", degrees: 90 },
  });
  expect(parseContributionCommand("/rotate 12 180")).toEqual({
    status: "command",
    command: { kind: "rotate", photo: 12, direction: "180", degrees: 180 },
  });
  expect(parseContributionCommand("/delete 3")).toEqual({
    status: "command",
    command: { kind: "delete", photo: 3 },
  });
});

test("tolerates whitespace around and between command tokens", () => {
  expect(parseContributionCommand("  /rotate\t2   left \n")).toEqual({
    status: "command",
    command: { kind: "rotate", photo: 2, direction: "left", degrees: 90 },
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
  expect(parseContributionPhotoPath(PATH_2)).toEqual({
    submissionId: SUBMISSION,
    photoNumber: 2,
  });
  expect(
    parseContributionPhotoPath(PATH_2.replace("photo-2", "photo-0")),
  ).toBeNull();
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
    photoKey: KEY_A,
    clockwiseDegrees: 270,
    format: "jpeg",
    contentType: "image/jpeg",
  });
  expect(planRotation(KEY_A, "right").clockwiseDegrees).toBe(90);
  expect(planRotation(KEY_A, "180").clockwiseDegrees).toBe(180);
  expect(planRotation(KEY_B, "right")).toEqual({
    photoKey: KEY_B,
    clockwiseDegrees: 90,
    format: "png",
    contentType: "image/png",
  });
  expect(() => planRotation("seats/2J-2.jpg", "right")).toThrow();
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

test("delete body update removes only the preview, updates count, and is idempotent", () => {
  const body = pullRequestBody(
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
  processed = false;
  permission = "write";
  pr = pullRequest();
  comments: string[] = [];
  reactions: string[] = [];
  claimed = false;
  bodyUpdates: string[] = [];
  permissionLookups: string[] = [];

  async hasProcessedComment(): Promise<boolean> {
    return this.processed;
  }
  async claimComment(): Promise<void> {
    this.claimed = true;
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
  closed = false;
  remainingAfterDelete = 0;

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
    return { remainingPhotoCount: this.remainingAfterDelete };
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
    options: { contentType: string; cacheControl: string };
  }[] = [];

  async get(key: string): Promise<PendingPhotoObject | null> {
    return this.objects.get(key) ?? null;
  }
  async put(
    key: string,
    bytes: Uint8Array,
    options: { contentType: string; cacheControl: string },
  ): Promise<void> {
    this.puts.push({ key, bytes, options });
    this.objects.set(key, { bytes, contentType: options.contentType });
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
  processed = false,
}: {
  files?: Record<string, string>;
  pr?: ActionPullRequest;
  permission?: string;
  processed?: boolean;
} = {}) {
  const github = new FakeGitHub();
  github.pr = pr;
  github.permission = permission;
  github.processed = processed;
  const workspace = new FakeWorkspace(files);
  const storage = new FakeStorage();
  storage.objects.set(KEY_A, {
    bytes: new Uint8Array([1, 2, 3]),
    contentType: "image/jpeg",
  });
  storage.objects.set(KEY_B, {
    bytes: new Uint8Array([4, 5, 6]),
    contentType: "image/png",
  });
  const images = new FakeImages();
  let workspaceOpened = false;
  const deps: ContributionActionDeps = {
    repository: "owner/repo",
    github,
    storage,
    images,
    async openWorkspace() {
      workspaceOpened = true;
      return workspace;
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
  expect(fixture.storage.puts[0].options).toEqual({
    contentType: "image/jpeg",
    cacheControl: "no-store",
  });
  expect(Array.from(fixture.storage.puts[0].bytes)).toEqual([3, 2, 1]);
  expect(fixture.github.comments.join("\n")).toContain("Photo 1");
  expect(fixture.github.comments.join("\n")).toContain("90° right");
  expect(fixture.github.reactions).toEqual(["rocket"]);
  expect(fixture.workspace.closed).toBe(true);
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

test("ordinary comments and already-processed reruns do nothing", async () => {
  const normal = setup();
  expect(
    await runContributionAction(commentPayload("LGTM"), normal.deps),
  ).toEqual({ status: "ignored", reason: "not-a-command" });
  expect(normal.github.claimed).toBe(false);

  const rerun = setup({ processed: true });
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

test("delete removes the JSON file and updates the PR body preview and count", async () => {
  const body = pullRequestBody(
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
  const fixture = setup({ pr: pullRequest({ body }) });
  fixture.workspace.remainingAfterDelete = 1;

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
  expect(fixture.github.bodyUpdates.length).toBe(1);
  expect(fixture.github.bodyUpdates[0]).not.toContain(KEY_A);
  expect(fixture.github.bodyUpdates[0]).toContain(KEY_B);
  expect(fixture.github.bodyUpdates[0]).toContain("1 photo(s).");
  expect(fixture.github.comments[0]).toContain("Deleted Photo 1");
  expect(fixture.github.reactions).toEqual(["rocket"]);
  expect(fixture.storage.puts).toEqual([]);
  expect(fixture.workspace.closed).toBe(true);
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
  const fixture = setup({ pr: pullRequest({ body: alreadyUpdated }) });
  fixture.workspace.remainingAfterDelete = 0;

  await runContributionAction(commentPayload("/delete 1"), fixture.deps);

  expect(fixture.github.bodyUpdates).toEqual([]);
});
