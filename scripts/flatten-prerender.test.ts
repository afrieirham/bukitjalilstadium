import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { expect, test } from "vitest";

import { flattenPrerender } from "./flatten-prerender.ts";

function fixture(tree: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), "flatten-prerender-"));
  for (const [relative, contents] of Object.entries(tree)) {
    const file = path.join(root, relative);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, contents);
  }
  return root;
}

function read(root: string, relative: string): string {
  return readFileSync(path.join(root, relative), "utf8");
}

test("keeps the home page and flattens every routed directory", () => {
  const root = fixture({
    "index.html": "<home>",
    "201A-B/index.html": "<section>",
    "201A-B.data": "{}",
    "404/index.html": "<not found>",
    "assets/app.js": "console.log(1)",
  });

  flattenPrerender(root);

  expect(read(root, "index.html")).toBe("<home>");
  expect(read(root, "201A-B.html")).toBe("<section>");
  expect(read(root, "404.html")).toBe("<not found>");
  expect(read(root, "201A-B.data")).toBe("{}");
  expect(read(root, "assets/app.js")).toBe("console.log(1)");
  expect(existsSync(path.join(root, "201A-B"))).toBe(false);
  expect(existsSync(path.join(root, "404"))).toBe(false);

  rmSync(root, { recursive: true, force: true });
});

test("keeps a parent directory that still holds a flattened nested route", () => {
  const root = fixture({
    "index.html": "<home>",
    "blog/index.html": "<blog>",
    "blog/post/index.html": "<post>",
  });

  flattenPrerender(root);

  expect(read(root, "blog.html")).toBe("<blog>");
  expect(read(root, "blog/post.html")).toBe("<post>");
  expect(existsSync(path.join(root, "blog/index.html"))).toBe(false);
  expect(existsSync(path.join(root, "blog/post"))).toBe(false);

  rmSync(root, { recursive: true, force: true });
});
