import { expect, test } from "vitest";

import {
  pullRequestBody,
  pullRequestBodyHasPhotoCount,
  updatePullRequestBodyForDelete,
} from "../functions/lib/pull-request-body.ts";
import { parseContributionBody } from "./contribution-notification.ts";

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

test("links the live section page on its own line under the heading", () => {
  const body = pullRequestBody(
    {
      section: "321",
      photos: [KEY],
      date: "2026-08-29",
      caption: null,
      row: "12",
      seat: "8",
      contributor: null,
    },
    "c-test1234",
  );

  const lines = body.split("\n");
  expect(lines[0]).toBe(
    "Contribution `c-test1234` for **Section 321**, 1 photo(s).",
  );
  expect(lines[1]).toBe(
    "[Check Section 321 on bukitjalilstadium.com](https://bukitjalilstadium.com/321)",
  );
  expect(pullRequestBodyHasPhotoCount(body)).toBe(true);
  expect(parseContributionBody(body)).toMatchObject({
    contributionId: "c-test1234",
    section: "321",
    photoCount: 1,
  });

  const updated = updatePullRequestBodyForDelete(body, KEY, 0);
  expect(updated.split("\n")[0]).toContain("0 photo(s).");
  expect(updated.split("\n")[1]).toBe(lines[1]);
});

test("uses the hyphenated section slug in the live section link", () => {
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

  expect(body.split("\n")[1]).toBe(
    "[Check Section 201A/B on bukitjalilstadium.com](https://bukitjalilstadium.com/201A-B)",
  );
  expect(parseContributionBody(body)).toMatchObject({
    contributionId: "c-test1234",
    section: "201A/B",
    photoCount: 1,
  });
});
