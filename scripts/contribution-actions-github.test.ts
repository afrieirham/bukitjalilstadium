import { afterEach, expect, test, vi } from "vitest";

import { GitHubClient } from "../tools/contribution-actions/github.ts";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function stubFetch(handler: (url: string) => Response): string[] {
  const calls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      calls.push(url);
      return handler(url);
    }),
  );
  return calls;
}

function client(): GitHubClient {
  return new GitHubClient({ repository: "owner/repo", token: "token" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

test("getCommentState recognises our own terminal reaction", async () => {
  const calls = stubFetch((url) => {
    if (url.endsWith("/user")) return json({ login: "review-bot" });
    return json([{ content: "rocket", user: { login: "review-bot" } }]);
  });

  expect(await client().getCommentState(77)).toBe("completed");
  expect(
    calls.some((url) => url.includes("/issues/comments/77/reactions")),
  ).toBe(true);
});

test("getCommentState falls back to github-actions[bot] and follows pagination", async () => {
  const pageOne = Array.from({ length: 100 }, (_, index) =>
    index === 0
      ? { content: "eyes", user: { login: "github-actions[bot]" } }
      : { content: "rocket", user: { login: `human-${index}` } },
  );
  const calls = stubFetch((url) => {
    if (url.endsWith("/user"))
      return new Response("forbidden", { status: 403 });
    const page = new URL(url).searchParams.get("page");
    if (page === "1") return json(pageOne);
    if (page === "2") {
      return json([
        { content: "rocket", user: { login: "github-actions[bot]" } },
      ]);
    }
    throw new Error(`unexpected URL ${url}`);
  });

  expect(await client().getCommentState(77)).toBe("completed");
  expect(calls.filter((url) => url.includes("/reactions"))).toHaveLength(2);
  expect(calls.some((url) => url.includes("page=2"))).toBe(true);
});

test("getCommentState ignores other users and returns in-progress for own eyes", async () => {
  stubFetch((url) => {
    if (url.endsWith("/user")) return json({ login: "review-bot" });
    const page = new URL(url).searchParams.get("page");
    if (page === "1") {
      return json([
        { content: "rocket", user: { login: "someone-else" } },
        { content: "eyes", user: { login: "review-bot" } },
      ]);
    }
    throw new Error(`unexpected URL ${url}`);
  });

  expect(await client().getCommentState(77)).toBe("in-progress");
});

test("getCommentState follows more than ten pages before returning new", async () => {
  const hundred = Array.from({ length: 100 }, (_, index) => ({
    content: "rocket",
    user: { login: `human-${index}` },
  }));
  const calls = stubFetch((url) => {
    if (url.endsWith("/user")) return json({ login: "review-bot" });
    const page = Number(new URL(url).searchParams.get("page"));
    return json(page <= 11 ? hundred : []);
  });

  expect(await client().getCommentState(77)).toBe("new");
  expect(calls.filter((url) => url.includes("/reactions"))).toHaveLength(12);
});

test("getPermission maps a missing collaborator to none", async () => {
  stubFetch(() => new Response("not found", { status: 404 }));

  expect(await client().getPermission("nobody")).toBe("none");
});
