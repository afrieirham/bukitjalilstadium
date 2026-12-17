import assert from "node:assert/strict";
import test from "node:test";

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

  assert.match(
    body,
    /- Contributor: `\*\*Mallory\*\*` \(`https:\/\/example\.com\/me`\)/,
  );
  assert.match(
    body,
    /> `hello # heading \[link\]\(https:\/\/evil\.test\) @someone`/,
  );
  assert.equal(body.includes("\n# heading"), false);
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

  assert.match(
    body,
    /https:\/\/storage\.bukitjalilstadium\.com\/pending\/11111111-1111-4111-8111-111111111111\.jpg/,
  );
  assert.match(body, /- Contributor: anonymous/);
});
