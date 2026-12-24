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
  MAX_COMMANDS_PER_COMMENT,
  parseContributionBranch,
  parseContributionCommands,
  parseIssueCommentEvent,
  planRotation,
} from "./contribution-actions.ts";
import { requireR2Environment } from "./r2.ts";

const KEY_A = "pending/11111111-1111-4111-8111-111111111111.jpg";
const KEY_B = "pending/22222222-2222-4222-8222-222222222222.png";
const KEY_C = "pending/33333333-3333-4333-8333-333333333333.jpg";
const SUBMISSION = "c-12345678";
const PATH_1 = `data/contributions/${SUBMISSION}/photo-1.json`;
const PATH_2 = `data/contributions/${SUBMISSION}/photo-2.json`;
const PATH_3 = `data/contributions/${SUBMISSION}/photo-3.json`;

function photoJson(key: string): string {
  return JSON.stringify({ submissionId: SUBMISSION, photo: key });
}

test("parses valid single and multi-line reviewer commands", () => {
  expect(parseContributionCommands("/rotate 1 left")).toEqual({
    status: "commands",
    commands: [{ kind: "rotate", photo: 1, direction: "left" }],
  });
  expect(parseContributionCommands("/rotate 2 right")).toEqual({
    status: "commands",
    commands: [{ kind: "rotate", photo: 2, direction: "right" }],
  });
  expect(parseContributionCommands("/rotate 12 180")).toEqual({
    status: "commands",
    commands: [{ kind: "rotate", photo: 12, direction: "180" }],
  });
  expect(parseContributionCommands("/delete 3")).toEqual({
    status: "commands",
    commands: [{ kind: "delete", photo: 3 }],
  });

  expect(
    parseContributionCommands("/rotate 1 right\n/rotate 3 right\n/delete 2"),
  ).toEqual({
    status: "commands",
    commands: [
      { kind: "rotate", photo: 1, direction: "right" },
      { kind: "rotate", photo: 3, direction: "right" },
      { kind: "delete", photo: 2 },
    ],
  });
});

test("normalises CRLF and ignores blank/whitespace-only lines", () => {
  expect(
    parseContributionCommands(
      "\n  /rotate 1 left \r\n\r\n\t/delete 2\t\r\n   \r\n",
    ),
  ).toEqual({
    status: "commands",
    commands: [
      { kind: "rotate", photo: 1, direction: "left" },
      { kind: "delete", photo: 2 },
    ],
  });
  expect(parseContributionCommands("  /rotate\t2   left \n")).toEqual({
    status: "commands",
    commands: [{ kind: "rotate", photo: 2, direction: "left" }],
  });
  expect(parseContributionCommands("\n\t/delete   1\n")).toEqual({
    status: "commands",
    commands: [{ kind: "delete", photo: 1 }],
  });
});

test("ignores ordinary comments instead of replying to them", () => {
  expect(parseContributionCommands("")).toEqual({ status: "ignored" });
  expect(parseContributionCommands(" \n \r\n")).toEqual({
    status: "ignored",
  });
  expect(parseContributionCommands("  Looks good to me  ")).toEqual({
    status: "ignored",
  });
  expect(
    parseContributionCommands("Thanks! /rotate 1 left would work"),
  ).toEqual({ status: "ignored" });
  expect(
    parseContributionCommands("You can use /rotate 1 right later"),
  ).toEqual({ status: "ignored" });
});

test("rejects malformed, multi-command single-line and injection-shaped commands", () => {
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
    "/rotate 1 left /delete 2",
  ];

  for (const body of invalid) {
    expect(parseContributionCommands(body), body).toMatchObject({
      status: "invalid",
    });
  }
});

test("rejects the whole comment if any command line is invalid", () => {
  expect(
    parseContributionCommands("/rotate 1 right\n/rotate 3 sideways\n/delete 2"),
  ).toEqual({ status: "invalid", reason: "malformed-rotate" });
  expect(
    parseContributionCommands("/rotate 1 right\nthanks!\n/delete 2"),
  ).toEqual({ status: "invalid", reason: "unknown-command" });
  expect(
    parseContributionCommands("Please apply:\n/rotate 1 right\n/delete 2"),
  ).toEqual({ status: "invalid", reason: "unknown-command" });
  expect(
    parseContributionCommands("/rotate 1 right\n/delete 2; rm -rf /"),
  ).toEqual({ status: "invalid", reason: "malformed-delete" });
});

test("caps the number of commands in one comment", () => {
  const atCap = Array.from(
    { length: MAX_COMMANDS_PER_COMMENT },
    (_, index) => `/rotate ${index + 1} right`,
  ).join("\n");
  expect(parseContributionCommands(atCap)).toMatchObject({
    status: "commands",
  });

  const overCap = `${atCap}\n/delete 1`;
  expect(parseContributionCommands(overCap)).toEqual({
    status: "invalid",
    reason: "too-many-commands",
  });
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

function bodyForPhotos(keys: string[], caption: string | null = null): string {
  return pullRequestBody(
    {
      section: "107",
      photos: keys,
      date: "2026-12-13",
      caption,
      row: "CC",
      seat: "24",
      contributor: null,
    },
    SUBMISSION,
  );
}

function bodyForTwoPhotos(): string {
  return bodyForPhotos([KEY_A, KEY_B]);
}

test("delete body update removes only the preview, updates count, and is idempotent", () => {
  const body = bodyForTwoPhotos();

  const once = updatePullRequestBodyForDelete(body, KEY_A, 1);
  expect(once).not.toContain(previewUrl(KEY_A));
  expect(once).toContain(
    `[![Photo 2](${previewUrl(KEY_B)})](${previewUrl(KEY_B)})`,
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
    this.pr = { ...this.pr, body };
  }
  async postComment(_number: number, body: string): Promise<void> {
    this.comments.push(body);
  }
}

class FakeWorkspace implements BranchWorkspace {
  files: Map<string, string>;
  removed: string[] = [];
  removedMarkers = new Map<string, Set<string>>();
  closed = false;
  events: string[];

  constructor(files: Record<string, string>, events: string[]) {
    this.files = new Map(Object.entries(files));
    this.events = events;
  }
  markRemoved(path: string, marker: string): void {
    const markers = this.removedMarkers.get(path) ?? new Set<string>();
    markers.add(marker);
    this.removedMarkers.set(path, markers);
  }
  async readFile(path: string): Promise<string | null> {
    return this.files.get(path) ?? null;
  }
  async removeFile(
    path: string,
    marker: string,
  ): Promise<{ remainingPhotoCount: number }> {
    if (!this.files.has(path)) throw new Error("missing file");
    this.files.delete(path);
    this.removed.push(path);
    this.markRemoved(path, marker);
    this.events.push(`remove:${path}`);
    return { remainingPhotoCount: await this.countContributionPhotos() };
  }
  async countContributionPhotos(): Promise<number> {
    return [...this.files.keys()].filter((path) =>
      /^data\/contributions\/[^/]+\/photo-[1-9][0-9]*\.json$/.test(path),
    ).length;
  }
  async fileRemovalOrdinal(
    path: string,
    commentId: number,
  ): Promise<number | null> {
    for (const marker of this.removedMarkers.get(path) ?? []) {
      const [markerComment, markerOrdinal] = marker.split(":");
      if (Number(markerComment) === commentId && markerOrdinal !== undefined) {
        return Number(markerOrdinal);
      }
    }
    return null;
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
  events: string[];

  constructor(events: string[]) {
    this.events = events;
  }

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
    this.events.push(`put:${key}`);
    this.objects.set(key, {
      bytes,
      contentType: options.contentType,
      metadata: options.metadata,
    });
  }
  async delete(key: string): Promise<void> {
    this.deletes.push(key);
    this.events.push(`delete:${key}`);
    this.objects.delete(key);
  }
}

class FakeImages implements ImageRotator {
  calls: { bytes: Uint8Array; plan: ReturnType<typeof planRotation> }[] = [];
  events: string[];
  failOnCall: number | null = null;

  constructor(events: string[]) {
    this.events = events;
  }

  async rotate(
    bytes: Uint8Array,
    plan: ReturnType<typeof planRotation>,
  ): Promise<Uint8Array> {
    if (this.failOnCall === this.calls.length + 1) {
      throw new Error("transient image failure");
    }
    this.calls.push({ bytes, plan });
    this.events.push(`rotate:${plan.clockwiseDegrees}`);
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
  const events: string[] = [];
  const github = new FakeGitHub();
  github.pr = pr;
  github.permission = permission;
  github.claimState = claimState;
  const workspace = new FakeWorkspace(files, events);
  const storage = new FakeStorage(events);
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
  storage.objects.set(KEY_C, {
    bytes: new Uint8Array([7, 8, 9]),
    contentType: "image/jpeg",
    metadata: null,
  });
  const images = new FakeImages(events);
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
    events,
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
    metadata: { [ACTION_METADATA_KEY]: "9001:1" },
  });
  expect(Array.from(fixture.storage.puts[0].bytes)).toEqual([3, 2, 1]);
  expect(fixture.github.comments.join("\n")).toContain("Photo 1");
  expect(fixture.github.comments.join("\n")).toContain("90° right");
  expect(fixture.github.reactions).toEqual(["rocket"]);
  expect(fixture.workspace.closed).toBe(true);
});

test("a retried rotation sees its per-ordinal R2 marker and never rotates twice", async () => {
  const fixture = setup({ claimState: "in-progress" });
  fixture.storage.objects.set(KEY_A, {
    bytes: new Uint8Array([9, 8, 7]),
    contentType: "image/jpeg",
    metadata: { [ACTION_METADATA_KEY]: "1111,9001:1" },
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

test("rotation markers are keyed by ordinal, not just comment ID", async () => {
  const fixture = setup();
  fixture.storage.objects.set(KEY_A, {
    bytes: new Uint8Array([9, 8, 7]),
    contentType: "image/jpeg",
    metadata: { [ACTION_METADATA_KEY]: "9001:2" },
  });

  const result = await runContributionAction(
    commentPayload("/rotate 1 right"),
    fixture.deps,
  );

  expect(result.status).toBe("rotated");
  expect(fixture.images.calls.length).toBe(1);
  expect(fixture.storage.puts[0].options.metadata).toEqual({
    [ACTION_METADATA_KEY]: "9001:2,9001:1",
  });
});

test("rotation marker keeps earlier tokens when later comments rotate", async () => {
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
    [ACTION_METADATA_KEY]: "1111,9001:1",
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

test("multi-line comments execute commands sequentially in written order", async () => {
  const fixture = setup({
    files: {
      [PATH_1]: photoJson(KEY_A),
      [PATH_2]: photoJson(KEY_B),
      [PATH_3]: photoJson(KEY_C),
    },
    pr: pullRequest({ body: bodyForPhotos([KEY_A, KEY_B, KEY_C]) }),
  });

  const result = await runContributionAction(
    commentPayload("/rotate 1 right\n/rotate 3 right\n/delete 2"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "applied",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "succeeded" },
      { ordinal: 3, status: "succeeded" },
    ],
  });
  expect(fixture.events).toEqual([
    "rotate:90",
    `put:${KEY_A}`,
    "rotate:90",
    `put:${KEY_C}`,
    `remove:${PATH_2}`,
    `delete:${KEY_B}`,
  ]);
  expect(fixture.storage.puts[0].options.metadata).toEqual({
    [ACTION_METADATA_KEY]: "9001:1",
  });
  expect(fixture.storage.puts[1].options.metadata).toEqual({
    [ACTION_METADATA_KEY]: "9001:2",
  });
  expect(fixture.github.bodyUpdates).toHaveLength(1);
  expect(fixture.github.bodyUpdates[0]).toContain("2 photo(s).");
  expect(fixture.github.bodyUpdates[0]).not.toContain(KEY_B);
  expect(fixture.github.bodyUpdates[0]).toContain(KEY_A);
  expect(fixture.github.bodyUpdates[0]).toContain(KEY_C);
  expect(fixture.github.comments[0]).toContain("Applied 3 commands:");
  expect(fixture.github.comments[0]).toContain("Rotated Photo 1");
  expect(fixture.github.comments[0]).toContain("Rotated Photo 3");
  expect(fixture.github.comments[0]).toContain("Deleted Photo 2");
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("a failed command stops the rest, reports each outcome, and reacts confused", async () => {
  const fixture = setup({
    files: {
      [PATH_1]: photoJson(KEY_A),
      [PATH_2]: photoJson(KEY_B),
      [PATH_3]: photoJson(KEY_C),
    },
    pr: pullRequest({ body: bodyForPhotos([KEY_A, KEY_B, KEY_C]) }),
  });
  fixture.storage.objects.delete(KEY_C);

  const result = await runContributionAction(
    commentPayload("/rotate 1 right\n/rotate 3 right\n/delete 2"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "failed",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "failed" },
      { ordinal: 3, status: "skipped" },
    ],
  });
  expect(fixture.storage.puts.map((put) => put.key)).toEqual([KEY_A]);
  expect(fixture.storage.deletes).toEqual([]);
  expect(fixture.workspace.removed).toEqual([]);
  const comment = fixture.github.comments[0];
  expect(comment).toContain("Applied 1 of 3 commands; stopped at command 2");
  expect(comment).toContain("Succeeded (`/rotate 1 right`)");
  expect(comment).toContain("Failed (`/rotate 3 right`)");
  expect(comment).toContain("pending upload was not found");
  expect(comment).toContain("Skipped (`/delete 2`)");
  expect(fixture.github.reactions).toEqual(["confused"]);
});

test("invalid line rejects the whole comment with usage and no side effects", async () => {
  const fixture = setup();
  const result = await runContributionAction(
    commentPayload("/rotate 1 right\n/rotate 3 sideways\n/delete 2"),
    fixture.deps,
  );

  expect(result).toEqual({ status: "usage", reason: "malformed-rotate" });
  expect(fixture.workspaceOpened).toBe(false);
  expect(fixture.storage.puts).toEqual([]);
  expect(fixture.storage.deletes).toEqual([]);
  expect(fixture.github.comments).toEqual([
    `Not a valid reviewer command. ${COMMAND_USAGE}`,
  ]);
  expect(fixture.github.reactions).toEqual(["confused"]);
});

test("the command cap rejects the whole comment before any side effect", async () => {
  const fixture = setup();
  const body = `${Array.from(
    { length: MAX_COMMANDS_PER_COMMENT + 1 },
    (_, index) => `/rotate ${index + 1} right`,
  ).join("\n")}`;
  const result = await runContributionAction(
    commentPayload(body),
    fixture.deps,
  );

  expect(result).toEqual({ status: "usage", reason: "too-many-commands" });
  expect(fixture.workspaceOpened).toBe(false);
  expect(fixture.storage.puts).toEqual([]);
  expect(fixture.github.reactions).toEqual(["confused"]);
});

test("a retried multi-command comment skips completed ordinals and runs the rest", async () => {
  const fixture = setup({
    files: {
      [PATH_1]: photoJson(KEY_A),
      [PATH_2]: photoJson(KEY_B),
    },
    claimState: "in-progress",
  });
  fixture.storage.objects.set(KEY_A, {
    bytes: new Uint8Array([9, 8, 7]),
    contentType: "image/jpeg",
    metadata: { [ACTION_METADATA_KEY]: "9001:1" },
  });

  const result = await runContributionAction(
    commentPayload("/rotate 1 right\n/rotate 2 right"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "applied",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "succeeded" },
    ],
  });
  expect(fixture.images.calls.length).toBe(1);
  expect(fixture.storage.puts.map((put) => put.key)).toEqual([KEY_B]);
  expect(fixture.storage.puts[0].options.metadata).toEqual({
    [ACTION_METADATA_KEY]: "9001:2",
  });
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("multiple deletes in one comment update previews and count sequentially", async () => {
  const fixture = setup({
    files: {
      [PATH_1]: photoJson(KEY_A),
      [PATH_2]: photoJson(KEY_B),
      [PATH_3]: photoJson(KEY_C),
    },
    pr: pullRequest({
      body: bodyForPhotos([KEY_A, KEY_B, KEY_C]),
    }),
  });

  const result = await runContributionAction(
    commentPayload("/delete 1\n/delete 2"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "applied",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "succeeded" },
    ],
  });
  expect(fixture.workspace.removed).toEqual([PATH_1, PATH_2]);
  expect(fixture.storage.deletes).toEqual([KEY_A, KEY_B]);
  expect(fixture.github.bodyUpdates).toHaveLength(2);
  expect(fixture.github.bodyUpdates[0]).toContain("2 photo(s).");
  expect(fixture.github.bodyUpdates[1]).toContain("1 photo(s).");
  const finalBody = fixture.github.bodyUpdates[1];
  expect(finalBody).not.toContain(KEY_A);
  expect(finalBody).not.toContain(KEY_B);
  expect(finalBody).toContain(KEY_C);
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("a retried rotate-then-delete of the same photo treats the rotation as superseded", async () => {
  const fixture = setup({
    files: {},
    pr: pullRequest({ body: bodyForPhotos([KEY_A]) }),
    claimState: "in-progress",
  });
  fixture.workspace.markRemoved(PATH_1, "9001:2");

  const result = await runContributionAction(
    commentPayload("/rotate 1 right\n/delete 1"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "applied",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "succeeded" },
    ],
  });
  expect(fixture.images.calls).toEqual([]);
  expect(fixture.storage.deletes).toEqual([KEY_A]);
  expect(fixture.github.bodyUpdates).toHaveLength(1);
  expect(fixture.github.bodyUpdates[0]).toContain("0 photo(s).");
  expect(fixture.github.comments[0]).toContain(
    "Photo 1 was rotated and then deleted later in this comment.",
  );
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("delete followed by rotate of the same photo reports the rotate failure", async () => {
  const fixture = setup();

  const result = await runContributionAction(
    commentPayload("/delete 1\n/rotate 1 right"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "failed",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "failed" },
    ],
  });
  expect(fixture.images.calls).toEqual([]);
  const comment = fixture.github.comments[0];
  expect(comment).toContain("Applied 1 of 2 commands; stopped at command 2.");
  expect(comment).not.toContain("Remaining commands were skipped");
  expect(comment).toContain("Failed (`/rotate 1 right`)");
  expect(fixture.github.reactions).toEqual(["confused"]);
});

test("an unexpected mid-list error leaves eyes and a rerun resumes from completed ordinals", async () => {
  const fixture = setup();
  fixture.images.failOnCall = 2;

  await expect(
    runContributionAction(
      commentPayload("/rotate 1 right\n/rotate 2 right"),
      fixture.deps,
    ),
  ).rejects.toThrow("transient image failure");
  expect(fixture.github.comments).toEqual([]);
  expect(fixture.github.reactions).toEqual([]);
  expect(fixture.github.claimState).toBe("in-progress");
  expect(fixture.storage.puts.map((put) => put.key)).toEqual([KEY_A]);

  fixture.images.failOnCall = null;
  const result = await runContributionAction(
    commentPayload("/rotate 1 right\n/rotate 2 right"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "applied",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "succeeded" },
    ],
  });
  expect(fixture.storage.puts.map((put) => put.key)).toEqual([KEY_A, KEY_B]);
  expect(fixture.storage.puts[1].options.metadata).toEqual({
    [ACTION_METADATA_KEY]: "9001:2",
  });
  expect(fixture.github.comments).toHaveLength(1);
  expect(fixture.github.comments[0]).toContain("Applied 2 commands:");
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("duplicate delete of the same photo in one comment succeeds idempotently", async () => {
  const fixture = setup({
    pr: pullRequest({ body: bodyForTwoPhotos() }),
  });

  const result = await runContributionAction(
    commentPayload("/delete 1\n/delete 1"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "applied",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "succeeded" },
    ],
  });
  expect(fixture.workspace.removed).toEqual([PATH_1]);
  expect(fixture.storage.deletes).toEqual([KEY_A]);
  expect(fixture.github.bodyUpdates).toHaveLength(1);
  expect(fixture.github.comments[0]).toContain(
    "Photo 1 was already deleted earlier in this comment.",
  );
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("delete reconciliation after a push resumes remaining commands and updates body once", async () => {
  const bodyAfterFirst = updatePullRequestBodyForDelete(
    bodyForPhotos([KEY_A, KEY_B]),
    KEY_A,
    1,
  );
  const fixture = setup({
    files: { [PATH_2]: photoJson(KEY_B) },
    pr: pullRequest({ body: bodyAfterFirst }),
    claimState: "in-progress",
  });
  fixture.workspace.markRemoved(PATH_1, "9001:1");

  const result = await runContributionAction(
    commentPayload("/delete 1\n/rotate 2 right"),
    fixture.deps,
  );

  expect(result).toMatchObject({
    status: "applied",
    reports: [
      { ordinal: 1, status: "succeeded" },
      { ordinal: 2, status: "succeeded" },
    ],
  });
  expect(fixture.workspace.removed).toEqual([]);
  expect(fixture.storage.deletes).toEqual([]);
  expect(fixture.storage.puts.map((put) => put.key)).toEqual([KEY_B]);
  expect(fixture.storage.puts[0].options.metadata).toEqual({
    [ACTION_METADATA_KEY]: "9001:2",
  });
  expect(fixture.github.bodyUpdates).toEqual([]);
  expect(fixture.github.reactions).toEqual(["rocket"]);
});

test("a fresh delete of a path removed by a different ordinal is reported not found", async () => {
  const fixture = setup({ files: {} });
  fixture.workspace.markRemoved(PATH_1, "9001:2");

  const result = await runContributionAction(
    commentPayload("/delete 1"),
    fixture.deps,
  );

  expect(result).toEqual({ status: "rejected", reason: "photo-not-found" });
  expect(fixture.storage.deletes).toEqual([]);
  expect(fixture.github.comments[0]).toContain("Photo 1 was not found");
  expect(fixture.github.reactions).toEqual(["confused"]);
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
  const originalBody = bodyForPhotos([KEY_A]);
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
  const body = bodyForPhotos([KEY_A, KEY_B], "3 photo(s).")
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

test("delete reconciliation after a push updates the body and finishes confirmation", async () => {
  const fixture = setup({
    files: { [PATH_2]: photoJson(KEY_B) },
    pr: pullRequest({ body: bodyForTwoPhotos() }),
    claimState: "in-progress",
  });
  fixture.workspace.markRemoved(PATH_1, "9001:1");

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
    claimState: "in-progress",
  });
  fixture.workspace.markRemoved(PATH_1, "9001:1");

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
