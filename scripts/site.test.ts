import { expect, test } from "vitest";

import { isHttpUrl } from "../app/lib/site.ts";

test("accepts only http and https links", () => {
  expect(isHttpUrl("https://example.com/me")).toBe(true);
  expect(isHttpUrl("http://example.com/me")).toBe(true);
  expect(isHttpUrl("https://example.com/a?b=1#c")).toBe(true);
});

test("rejects script and non-web URL schemes", () => {
  expect(isHttpUrl("javascript:alert(1)")).toBe(false);
  expect(isHttpUrl("data:text/html,<script>alert(1)</script>")).toBe(false);
  expect(isHttpUrl("//example.com/me")).toBe(false);
  expect(isHttpUrl("not a url")).toBe(false);
  expect(isHttpUrl("")).toBe(false);
});
