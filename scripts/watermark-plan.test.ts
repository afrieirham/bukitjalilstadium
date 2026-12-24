import { expect, test } from "vitest";

import { isPendingPhotoKey } from "../app/lib/submission.ts";
import {
  photoKeysFromContributions,
  planWatermarks,
  WATERMARK_OPACITY,
  watermarkSvg,
} from "./watermark-plan.ts";
import { WORDMARK_PATH } from "./watermark-wordmark.ts";

const PENDING = "pending/11111111-1111-4111-8111-111111111111.jpg";
const PENDING_PNG = "pending/22222222-2222-4222-8222-222222222222.png";
const LEGACY = "seats/2J-2.jpg";

test("only pending uploads are watermarkable", () => {
  expect(isPendingPhotoKey(PENDING)).toBe(true);
  expect(isPendingPhotoKey(PENDING_PNG)).toBe(true);
  expect(isPendingPhotoKey(LEGACY), "legacy photos are out of reach").toBe(
    false,
  );
  expect(isPendingPhotoKey("pending/not-a-uuid.jpg")).toBe(false);
  expect(
    isPendingPhotoKey("pending/11111111-1111-4111-8111-111111111111.gif"),
  ).toBe(false);
  expect(isPendingPhotoKey(undefined)).toBe(false);
});

test("collects pending keys from Contributions, ignoring legacy and junk", () => {
  const keys = photoKeysFromContributions([
    { photo: PENDING },
    { photo: LEGACY },
    { photo: PENDING },
    { photo: PENDING_PNG },
    { photo: null },
    {},
  ]);

  expect(keys).toEqual([PENDING, PENDING_PNG]);
});

test("plans nothing for a photo already carrying the marker", () => {
  const contributions = [{ photo: PENDING }, { photo: PENDING_PNG }];

  expect(planWatermarks({ contributions, watermarked: [PENDING] })).toEqual([
    PENDING_PNG,
  ]);
  expect(
    planWatermarks({ contributions, watermarked: [PENDING, PENDING_PNG] }),
  ).toEqual([]);
});

test("plans every pending photo on a first run", () => {
  expect(planWatermarks({ contributions: [{ photo: PENDING }] })).toEqual([
    PENDING,
  ]);
});

test("the overlay is sized to the photo and carries the outlined wordmark", () => {
  const svg = watermarkSvg(1280, 960);

  expect(svg).toMatch(/width="1280"/);
  expect(svg).toMatch(/height="960"/);
  expect(svg).toMatch(/viewBox="0 0 1280 960"/);
  expect(svg).toMatch(/<pattern/);
  expect(svg).toMatch(/rotate\(-30\)/);
  expect(
    svg.includes(WORDMARK_PATH),
    "the wordmark is drawn as an outlined path, not live text",
  ).toBe(true);
  expect(
    svg.includes("BUKITJALILSTADIUM.COM"),
    "no live text means no font is needed at render time",
  ).toBe(false);
  expect(svg.includes(`opacity="${WATERMARK_OPACITY}"`)).toBe(true);
});

test("scales the tile with the image rather than the pixel count", () => {
  const small = watermarkSvg(1000, 750);
  const large = watermarkSvg(4000, 3000);

  const tileWidth = (svg: string): number =>
    Number(svg.match(/<pattern id="tile" width="(\d+)"/)![1]);
  expect(tileWidth(large) / tileWidth(small)).toBe(4);
});

test("refuses a photo with no size", () => {
  expect(() => watermarkSvg(0, 100)).toThrow();
  expect(() => watermarkSvg(undefined, undefined)).toThrow();
});
