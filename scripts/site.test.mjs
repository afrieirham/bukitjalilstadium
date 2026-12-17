import assert from "node:assert/strict";
import test from "node:test";

import { isHttpUrl } from "../app/lib/site.ts";

test("accepts only http and https links", () => {
  assert.equal(isHttpUrl("https://example.com/me"), true);
  assert.equal(isHttpUrl("http://example.com/me"), true);
  assert.equal(isHttpUrl("https://example.com/a?b=1#c"), true);
});

test("rejects script and non-web URL schemes", () => {
  assert.equal(isHttpUrl("javascript:alert(1)"), false);
  assert.equal(isHttpUrl("data:text/html,<script>alert(1)</script>"), false);
  assert.equal(isHttpUrl("//example.com/me"), false);
  assert.equal(isHttpUrl("not a url"), false);
  assert.equal(isHttpUrl(""), false);
});
