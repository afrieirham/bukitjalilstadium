import { expect, test } from "vitest";

import {
  creditedContributors,
  photosBySection,
  populatedSections,
  type Contribution,
} from "../app/lib/contributions.ts";

function contribution(submissionId: string, section: string): Contribution {
  return {
    submissionId,
    section,
    photo: `seats/${submissionId}.jpg`,
    date: null,
    caption: null,
    row: null,
    seat: null,
    contributor: null,
  };
}

test("groups photos under the Section they were taken from", () => {
  const grouped = photosBySection([
    contribution("a", "104"),
    contribution("b", "101"),
    contribution("c", "104"),
  ]);

  expect([...grouped.keys()].sort()).toEqual(["101", "104"]);
  expect(grouped.get("104")?.length).toBe(2);
  expect(grouped.get("101")?.length).toBe(1);
});

test("a Section with no photos is simply absent, not present and empty", () => {
  const grouped = photosBySection([contribution("a", "104")]);

  expect(grouped.has("999")).toBe(false);
  expect(grouped.get("999") ?? []).toEqual([]);
});

test("populated Sections are the ones with at least one photo", () => {
  const populated = populatedSections([
    contribution("a", "104"),
    contribution("b", "104"),
    contribution("c", "301A/B"),
  ]);

  expect([...populated].sort()).toEqual(["104", "301A/B"]);
  expect(populated.has("101")).toBe(false);
});

function credited(
  submissionId: string,
  section: string,
  name: string,
  href: string | null = null,
): Contribution {
  return {
    ...contribution(submissionId, section),
    contributor: { name, href },
  };
}

test("a Contributor with several Contributions is listed once", () => {
  const credits = creditedContributors([
    credited("a", "105", "Emily Yeo"),
    credited("b", "104", "Emily Yeo"),
  ]);

  expect(credits.length).toBe(1);
  expect(credits[0]).toEqual({
    name: "Emily Yeo",
    href: null,
    sections: ["104", "105"],
  });
});

test("a Contributor keeps a link when they gave one", () => {
  const credits = creditedContributors([
    credited(
      "a",
      "104",
      "@violetzero_94",
      "https://www.tiktok.com/@violetzero_94",
    ),
    credited("b", "116", "Anon"),
  ]);
  const hrefs = Object.fromEntries(
    credits.map((credit): [string, string | null] => [
      credit.name,
      credit.href,
    ]),
  );

  expect(hrefs["@violetzero_94"]).toBe("https://www.tiktok.com/@violetzero_94");
  expect(hrefs.Anon).toBeNull();
});

test("Contributors are ordered by name and list Sections in map order", () => {
  const credits = creditedContributors([
    credited("a", "303", "Zed"),
    credited("b", "301A/B", "Ana"),
    credited("c", "104", "Zed"),
  ]);

  expect(credits.map((credit) => [credit.name, credit.sections])).toEqual([
    ["Ana", ["301A/B"]],
    ["Zed", ["104", "303"]],
  ]);
});

test("photos with no credited person add nobody", () => {
  const credits = creditedContributors([
    contribution("a", "104"),
    contribution("b", "105"),
  ]);

  expect(credits).toEqual([]);
});

test("the same name with and without a link stays distinct", () => {
  const credits = creditedContributors([
    credited("a", "104", "Anon"),
    credited("b", "105", "Anon", "https://example.com/anon"),
  ]);

  expect(credits.length).toBe(2);
});
