import { expect, test } from "vitest";

import { pullRequestBody } from "../functions/api/contribute.ts";

const KEY = "pending/11111111-1111-4111-8111-111111111111.jpg";

test("keeps contributor-supplied fields inert in the pull request body", () => {
  const body = pullRequestBody(
    {
      section: "201A/B",
      photos: [KEY],
      date: "2026-08-29",
      caption: "hello\n# heading\n[link](https://evil.test) @someone",
      row: "12",
      seat: "8",
      contributor: {
        name: "**Mallory**",
        href: "https://example.com/me",
      },
    },
    "c-test1234",
  );

  expect(body).toMatch(
    /- Contributor: `\*\*Mallory\*\*` \(`https:\/\/example\.com\/me`\)/,
  );
  expect(body).toMatch(
    /> `hello # heading \[link\]\(https:\/\/evil\.test\) @someone`/,
  );
  expect(body.includes("\n# heading")).toBe(false);
});

test("includes the generated photo preview link", () => {
  const body = pullRequestBody(
    {
      section: "201A/B",
      photos: [KEY],
      date: null,
      caption: null,
      row: null,
      seat: null,
      contributor: null,
    },
    "c-test1234",
  );

  expect(body).toMatch(
    /https:\/\/storage\.bukitjalilstadium\.com\/pending\/11111111-1111-4111-8111-111111111111\.jpg/,
  );
  expect(body).toMatch(/- Contributor: anonymous/);
});
