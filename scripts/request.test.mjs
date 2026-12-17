import assert from "node:assert/strict";
import test from "node:test";

import { readJsonObject } from "../functions/lib/request.ts";

function post(body, headers = {}) {
  return new Request("https://example.test/api", {
    method: "POST",
    body,
    headers,
  });
}

test("reads a JSON object", async () => {
  const result = await readJsonObject(
    post(JSON.stringify({ apply: true }), {
      "content-type": "application/json",
    }),
    { maxBytes: 1024 },
  );

  assert.deepEqual(result, { ok: true, value: { apply: true } });
});

test("reports malformed JSON as a 400 rather than throwing", async () => {
  const result = await readJsonObject(post("{not json"), { maxBytes: 1024 });

  assert.equal(result.ok, false);
  assert.equal(result.status, 400);
});

test("rejects arrays, null and primitives", async () => {
  for (const body of ["[]", "null", '"text"', "42"]) {
    const result = await readJsonObject(post(body), { maxBytes: 1024 });
    assert.equal(result.ok, false, body);
    assert.equal(result.status, 400, body);
  }
});

test("empty bodies are optional only when allowed", async () => {
  const required = await readJsonObject(post(""), { maxBytes: 1024 });
  assert.equal(required.ok, false);
  assert.equal(required.status, 400);

  const optional = await readJsonObject(post(""), {
    maxBytes: 1024,
    allowEmpty: true,
  });
  assert.deepEqual(optional, { ok: true, value: {} });
});

test("rejects an oversized declared body without reading it", async () => {
  const result = await readJsonObject(
    post("{}", { "content-length": "2048" }),
    { maxBytes: 1024 },
  );

  assert.equal(result.ok, false);
  assert.equal(result.status, 413);
});

test("rejects an oversized streamed body", async () => {
  const result = await readJsonObject(post("x".repeat(2048)), {
    maxBytes: 1024,
  });

  assert.equal(result.ok, false);
  assert.equal(result.status, 413);
});
