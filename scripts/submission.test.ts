import { expect, test } from "vitest";

import {
  buildContributionFiles,
  validateSubmission,
  type SubmissionDraft,
} from "../app/lib/submission.ts";

const KEY_A = "pending/11111111-1111-4111-8111-111111111111.jpg";
const KEY_B = "pending/22222222-2222-4222-8222-222222222222.png";

function draft(overrides: Partial<SubmissionDraft> = {}): SubmissionDraft {
  return {
    section: "201A/B",
    photos: [KEY_A],
    date: "",
    caption: "",
    row: "",
    seat: "",
    contributorName: "",
    contributorHref: "",
    ...overrides,
  };
}

const SECTIONS = ["101", "131A", "201A/B", "318A/B", "334"];

function errorsFor(
  overrides: Partial<SubmissionDraft>,
): Record<string, string> {
  return validateSubmission(draft(overrides), SECTIONS).errors;
}

test("accepts a submission with only the required fields", () => {
  const { errors, submission } = validateSubmission(draft(), SECTIONS);

  expect(errors).toEqual({});
  expect(submission).toEqual({
    section: "201A/B",
    photos: [KEY_A],
    date: null,
    caption: null,
    row: null,
    seat: null,
    contributor: null,
  });
});

test("requires a Section that exists on the map", () => {
  expect(errorsFor({ section: "" }).section).toMatch(/Choose the Section/);
  expect(errorsFor({ section: "not a section" }).section).toMatch(
    /not a Section/,
  );
  expect(errorsFor({ section: "999" }).section).toMatch(/not a Section/);
});

test("accepts every shape of Section id the map uses", () => {
  for (const section of ["101", "131A", "201A/B", "318A/B", "334"]) {
    expect(errorsFor({ section }).section, section).toBeUndefined();
  }
});

test("requires between one and six photos", () => {
  expect(errorsFor({ photos: [] }).photos).toMatch(/at least one/);
  expect(
    errorsFor({ photos: [KEY_A, KEY_B, KEY_A, KEY_B, KEY_A, KEY_B, KEY_A] })
      .photos,
  ).toMatch(/at most 6/);
});

test("rejects a photo key that did not come from an upload", () => {
  expect(errorsFor({ photos: ["../../etc/passwd"] }).photos).toMatch(
    /did not upload/,
  );
  expect(errorsFor({ photos: ["seats/C-104-1.jpg"] }).photos).toMatch(
    /did not upload/,
  );
});

test("rejects a date that is not a plain calendar date", () => {
  expect(errorsFor({ date: "29/08/2026" }).date).toMatch(/Use a date/);
  expect(errorsFor({ date: "2026-08-29" }).date).toBeUndefined();
});

test("rejects a contributor link that is not a web address", () => {
  expect(
    errorsFor({ contributorHref: "javascript:alert(1)" }).contributorHref,
  ).toMatch(/web address/);
  expect(errorsFor({ contributorHref: "not a url" }).contributorHref).toMatch(
    /web address/,
  );
  expect(
    errorsFor({ contributorHref: "https://example.com/me" }).contributorHref,
  ).toBeUndefined();
});

test("rejects fields that exceed their stored size limits", () => {
  const errors = errorsFor({
    caption: "a".repeat(281),
    contributorName: "a".repeat(61),
    contributorHref: `https://example.com/${"a".repeat(500)}`,
    row: "1".repeat(21),
    seat: "1".repeat(21),
  });

  expect(errors.caption).toMatch(/280/);
  expect(errors.contributorName).toMatch(/60/);
  expect(errors.contributorHref).toMatch(/too long/);
  expect(errors.row).toMatch(/20/);
  expect(errors.seat).toMatch(/20/);
});

test("keeps the optional details when they are given", () => {
  const { submission } = validateSubmission(
    draft({
      date: "2026-08-29",
      caption: "  Side stage view  ",
      row: "12",
      seat: "8",
      contributorName: "  Emily Yeo ",
      contributorHref: "https://example.com/me",
    }),
    SECTIONS,
  );

  expect(submission).toEqual({
    section: "201A/B",
    photos: [KEY_A],
    date: "2026-08-29",
    caption: "Side stage view",
    row: "12",
    seat: "8",
    contributor: { name: "Emily Yeo", href: "https://example.com/me" },
  });
});

test("a blank contributor becomes nobody rather than an empty person", () => {
  const { submission } = validateSubmission(
    draft({ contributorName: "   " }),
    SECTIONS,
  );

  expect(submission?.contributor).toBeNull();
});

test("reports every problem at once", () => {
  const errors = errorsFor({ section: "", photos: [], date: "nope" });

  expect(Object.keys(errors).sort()).toEqual(["date", "photos", "section"]);
});

test("writes one contribution file per photo, in order", () => {
  const { submission } = validateSubmission(
    draft({ photos: [KEY_A, KEY_B] }),
    SECTIONS,
  );
  expect(submission).not.toBeNull();
  if (!submission) throw new Error("Expected a valid submission");
  const files = buildContributionFiles(submission, "c-abc123");

  expect(files.map((file) => file.path)).toEqual([
    "data/contributions/c-abc123/photo-1.json",
    "data/contributions/c-abc123/photo-2.json",
  ]);

  expect(JSON.parse(files[0].contents)).toEqual({
    submissionId: "c-abc123",
    section: "201A/B",
    photo: KEY_A,
    date: null,
    caption: null,
    row: null,
    seat: null,
    contributor: null,
  });
});

test("field checks ignore photos so the browser can run them before upload", async () => {
  const { validateFields } = await import("../app/lib/submission.ts");

  expect(validateFields(draft({ photos: [] }), SECTIONS)).toEqual({});
  expect(
    validateFields(draft({ photos: [], date: "nope" }), SECTIONS).date,
  ).toMatch(/Use a date/);
});
