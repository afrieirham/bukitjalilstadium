import { execFile } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { expect, test } from "vitest";

const execFileAsync = promisify(execFile);
const preflightPath = fileURLToPath(
  new URL("../tools/contribution-actions/preflight.ts", import.meta.url),
);

function eventPayload(body: string): unknown {
  return {
    action: "created",
    issue: { number: 42, pull_request: { url: "pr" } },
    comment: {
      id: 9001,
      body,
      user: { login: "reviewer", type: "User" },
    },
  };
}

async function runPreflight(
  body: string,
  extraEnv: Record<string, string>,
): Promise<string> {
  const directory = mkdtempSync(join(tmpdir(), "preflight-test-"));
  const eventPath = join(directory, "event.json");
  writeFileSync(eventPath, JSON.stringify(eventPayload(body)));

  try {
    const { stdout } = await execFileAsync(process.execPath, [preflightPath], {
      env: {
        ...process.env,
        GITHUB_EVENT_PATH: eventPath,
        GITHUB_REPOSITORY: "owner/repo",
        GITHUB_TOKEN: "test-token",
        ...extraEnv,
      },
    });
    return stdout.trim();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("preflight ignores ordinary comments without calling GitHub", async () => {
  const output = await runPreflight("Looks good to me", {
    GITHUB_API_URL: "http://127.0.0.1:9",
  });
  expect(output).toBe("run=false");
});

test("preflight runs the multi-command gate against the GitHub API", async () => {
  let reactions: {
    content: string;
    user: { login: string };
  }[] = [];
  const requests: string[] = [];

  const server = createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    requests.push(url.pathname);

    const send = (body: unknown): void => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(body));
    };

    if (url.pathname === "/user") {
      send({ login: "review-bot" });
    } else if (url.pathname === "/repos/owner/repo/pulls/42") {
      send({
        number: 42,
        state: "open",
        body: null,
        head: {
          ref: "contribution/c-12345678",
          sha: "head-sha",
          repo: { full_name: "owner/repo" },
        },
        base: { repo: { full_name: "owner/repo" } },
      });
    } else if (
      url.pathname === "/repos/owner/repo/collaborators/reviewer/permission"
    ) {
      send({ permission: "write" });
    } else if (
      url.pathname === "/repos/owner/repo/issues/comments/9001/reactions"
    ) {
      send(reactions);
    } else {
      response.writeHead(404, { "content-type": "application/json" });
      response.end(JSON.stringify({ message: "not found" }));
    }
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("expected a TCP address");
    }
    const apiUrl = `http://127.0.0.1:${address.port}`;
    const body = "/rotate 1 right\n/delete 2";

    expect(await runPreflight(body, { GITHUB_API_URL: apiUrl })).toBe(
      "run=true",
    );
    expect(requests).toContain("/repos/owner/repo/pulls/42");
    expect(requests).toContain(
      "/repos/owner/repo/collaborators/reviewer/permission",
    );
    expect(requests).toContain(
      "/repos/owner/repo/issues/comments/9001/reactions",
    );

    reactions = [{ content: "rocket", user: { login: "review-bot" } }];
    expect(await runPreflight(body, { GITHUB_API_URL: apiUrl })).toBe(
      "run=false",
    );
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
});
