import { expect, test } from "vitest";

import { inlineCode } from "../functions/lib/markdown.ts";

test("wraps ordinary text in an inline code span", () => {
  expect(inlineCode("Emily Yeo")).toBe("`Emily Yeo`");
});

test("keeps markdown and newlines inert inside one code span", () => {
  const value = "hello\n# heading\n[link](https://evil.test) @someone";
  const formatted = inlineCode(value);

  expect(formatted).toBe(
    "`hello # heading [link](https://evil.test) @someone`",
  );
  expect(formatted.includes("\n")).toBe(false);
});

test("uses a longer fence when the text contains backticks", () => {
  expect(inlineCode("a `code` b")).toBe("``a `code` b``");
  expect(inlineCode("`starts")).toBe("`` `starts ``");
});
