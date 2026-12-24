import { expect, test } from "vitest";

import { pullRequestBody } from "../functions/lib/pull-request-body.ts";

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

test("embeds the generated photo as a linked Markdown image", () => {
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

  const url =
    "https://storage.bukitjalilstadium.com/pending/11111111-1111-4111-8111-111111111111.jpg";
  expect(body).toContain(`[![Photo 1](${url})](${url})`);
  expect(body).toContain(
    "Contribution `c-test1234` for **Section 201A/B**, 1 photo(s).",
  );
  expect(body).toContain("- Contributor: anonymous");
  expect(body).toContain(
    "Delete a photo's file to reject it, then squash-merge to publish the rest.",
  );
});

test("numbers each embedded photo in order and keeps the rest of the body", () => {
  const secondKey = "pending/22222222-2222-4222-8222-222222222222.jpg";
  const body = pullRequestBody(
    {
      section: "201A/B",
      photos: [KEY, secondKey],
      date: "2026-08-29",
      caption: "view from row 12",
      row: "12",
      seat: "8",
      contributor: { name: "Aisyah", href: null },
    },
    "c-test1234",
  );

  const firstUrl =
    "https://storage.bukitjalilstadium.com/pending/11111111-1111-4111-8111-111111111111.jpg";
  const secondUrl =
    "https://storage.bukitjalilstadium.com/pending/22222222-2222-4222-8222-222222222222.jpg";
  expect(body).toContain(`[![Photo 1](${firstUrl})](${firstUrl})`);
  expect(body).toContain(`[![Photo 2](${secondUrl})](${secondUrl})`);
  expect(body.indexOf("Photo 1")).toBeLessThan(body.indexOf("Photo 2"));
  expect(body).toContain(
    "Contribution `c-test1234` for **Section 201A/B**, 2 photo(s).",
  );
  expect(body).toContain("- Date: `2026-08-29`");
  expect(body).toContain("- Row: `12`");
  expect(body).toContain("- Seat: `8`");
  expect(body).toContain("- Contributor: `Aisyah`");
  expect(body).toContain("> `view from row 12`");
});
