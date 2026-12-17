import { expect, test } from "vitest";

import { sections } from "../app/components/widget/seat-plan-data.ts";
import {
  findSectionByQuery,
  sectionLevel,
  sectionLevelShift,
  sectionNeighbours,
  sectionOrder,
} from "../app/lib/sections.ts";

const sectionIds = sections.map((section) => section.id);

test("a Section's level is its leading digit", () => {
  expect(sectionLevel("101")).toBe(1);
  expect(sectionLevel("131A")).toBe(1);
  expect(sectionLevel("201A/B")).toBe(2);
  expect(sectionLevel("334")).toBe(3);
});

test("neighbours match the left/right the legacy site linked", () => {
  const expected = [
    ["101", "102", "134"],
    ["131A", "132", "131"],
    ["201A/B", "202", "234"],
    ["212A/B", "213", "211"],
    ["301A/B", "302", "334"],
    ["334", "301A/B", "333"],
  ];

  for (const [section, left, right] of expected) {
    expect(sectionNeighbours(section, sectionIds)).toEqual({
      left,
      right,
    });
  }
});

test("every Section has both neighbours and they stay within its level", () => {
  for (const section of sectionIds) {
    const { left, right } = sectionNeighbours(section, sectionIds);
    expect(sectionLevel(left)).toBe(sectionLevel(section));
    expect(sectionLevel(right)).toBe(sectionLevel(section));
    expect(left).not.toBe(section);
    expect(right).not.toBe(section);
  }
});

test("following left around a level returns to the start", () => {
  const levelOne = sectionIds.filter((id) => sectionLevel(id) === 1);
  const visited = new Set<string>();
  let current = "101";

  for (let step = 0; step < levelOne.length; step += 1) {
    visited.add(current);
    current = sectionNeighbours(current, sectionIds).left;
  }

  expect(current).toBe("101");
  expect(visited.size).toBe(levelOne.length);
});

test("orders Sections by level, then number, then suffix", () => {
  const ordered = sectionOrder(["132", "131A", "131", "101", "134"]);

  expect(ordered).toEqual(["101", "131", "131A", "132", "134"]);
});

test("an unknown Section is rejected rather than guessed at", () => {
  expect(() => sectionNeighbours("999", sectionIds)).toThrow(/Unknown Section/);
});

test("a level shift keeps the Section number", () => {
  expect(sectionLevelShift("104", sectionIds, 1)).toBe("204");
  expect(sectionLevelShift("104", sectionIds, -1)).toBeNull();
  expect(sectionLevelShift("302", sectionIds, -1)).toBe("202");
  expect(sectionLevelShift("334", sectionIds, 1)).toBeNull();
});

test("a level shift matches the suffix when the target has one", () => {
  expect(sectionLevelShift("201A/B", sectionIds, 1)).toBe("301A/B");
  expect(sectionLevelShift("301A/B", sectionIds, -1)).toBe("201A/B");
});

test("a level shift falls back to the nearest number", () => {
  // There is no 231A, so 131A lands on the closest Level 2 Section.
  const landed = sectionLevelShift("131A", sectionIds, 1);
  expect(landed).not.toBeNull();
  if (landed === null) throw new Error("Expected a level shift target");
  expect(sectionLevel(landed)).toBe(2);
  expect(landed).toBe("231");
});

test("a level shift always lands on the target level", () => {
  for (const section of sectionIds) {
    for (const direction of [-1, 1] as const) {
      const landed = sectionLevelShift(section, sectionIds, direction);
      if (landed === null) continue;
      expect(sectionLevel(landed)).toBe(sectionLevel(section) + direction);
    }
  }
});

test("a lookup ignores case and punctuation", () => {
  expect(findSectionByQuery("201A/B", sectionIds)).toBe("201A/B");
  expect(findSectionByQuery("201a-b", sectionIds)).toBe("201A/B");
  expect(findSectionByQuery("201ab", sectionIds)).toBe("201A/B");
  expect(findSectionByQuery(" 104 ", sectionIds)).toBe("104");
  expect(findSectionByQuery("", sectionIds)).toBeNull();
  expect(findSectionByQuery("999", sectionIds)).toBeNull();
});

test("a partial lookup returns the first Section that starts with it", () => {
  expect(findSectionByQuery("201A", sectionIds)).toBe("201A/B");
  expect(findSectionByQuery("20", sectionIds)).toBe("201A/B");
});
