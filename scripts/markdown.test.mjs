import assert from "node:assert/strict";
import test from "node:test";

import { inlineCode } from "../functions/lib/markdown.ts";

test("wraps ordinary text in an inline code span", () => {
  assert.equal(inlineCode("Emily Yeo"), "`Emily Yeo`");
});

test("keeps markdown and newlines inert inside one code span", () => {
  const value = "hello\n# heading\n[link](https://evil.test) @someone";
  const formatted = inlineCode(value);

  assert.equal(
    formatted,
    "`hello # heading [link](https://evil.test) @someone`",
  );
  assert.equal(formatted.includes("\n"), false);
});

test("uses a longer fence when the text contains backticks", () => {
  assert.equal(inlineCode("a `code` b"), "``a `code` b``");
  assert.equal(inlineCode("`starts"), "`` `starts ``");
});
