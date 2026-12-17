import { expect, test } from "vitest";

import {
  centerOnPoint,
  clampScale,
  clampTranslation,
  FIT_VIEW,
  fitSize,
  MAX_SCALE,
  midpoint,
  MIN_SCALE,
  panBy,
  pinchView,
  pointerDistance,
  zoomAt,
} from "../app/lib/zoom.ts";

const aspect = 1737 / 1414;
const viewport = { width: 800, height: 600 };

test("scale is clamped between fit and maximum zoom", () => {
  expect(clampScale(0.2)).toBe(MIN_SCALE);
  expect(clampScale(99)).toBe(MAX_SCALE);
  expect(clampScale(2.5)).toBe(2.5);
  expect(clampScale(Number.NaN)).toBe(MIN_SCALE);
});

test("fit size contains the plan without distorting its aspect", () => {
  expect(fitSize({ width: 1000, height: 1000 }, 2)).toEqual({
    width: 1000,
    height: 500,
  });
  expect(fitSize({ width: 1000, height: 1000 }, 0.5)).toEqual({
    width: 500,
    height: 1000,
  });
  expect(fitSize({ width: 0, height: 100 }, 1)).toEqual({
    width: 0,
    height: 0,
  });
});

test("fit view is always centred and cannot pan at scale 1", () => {
  const state = clampTranslation(
    { scale: 1, x: 120, y: -90 },
    viewport,
    aspect,
  );
  expect(state).toEqual(FIT_VIEW);
});

test("zooming keeps the focal point fixed on screen", () => {
  const focal = { x: 140, y: -80 };
  const before = { scale: 1, x: 0, y: 0 };
  const after = zoomAt(before, focal, 2, viewport, aspect);

  // Screen position of a content point = translation + scale * point.
  const contentAtFocal = {
    x: (focal.x - before.x) / before.scale,
    y: (focal.y - before.y) / before.scale,
  };
  const screenAfter = {
    x: after.x + after.scale * contentAtFocal.x,
    y: after.y + after.scale * contentAtFocal.y,
  };
  expect(Math.abs(screenAfter.x - focal.x)).toBeLessThan(1e-9);
  expect(Math.abs(screenAfter.y - focal.y)).toBeLessThan(1e-9);
});

test("zoom respects the scale limits", () => {
  expect(zoomAt(FIT_VIEW, { x: 0, y: 0 }, 10, viewport, aspect).scale).toBe(
    MAX_SCALE,
  );
  expect(
    zoomAt({ ...FIT_VIEW, scale: 3 }, { x: 0, y: 0 }, 0.1, viewport, aspect)
      .scale,
  ).toBe(MIN_SCALE);
});

test("panning is clamped to the zoomed content bounds", () => {
  const fit = fitSize(viewport, aspect);
  const zoomed = { scale: 2, x: 0, y: 0 };
  const maxX = Math.max(0, (2 * fit.width - viewport.width) / 2);
  const maxY = (2 * fit.height - viewport.height) / 2;

  expect(panBy(zoomed, 5000, 5000, viewport, aspect)).toEqual({
    scale: 2,
    x: maxX,
    y: maxY,
  });
  expect(panBy(zoomed, -5000, -5000, viewport, aspect)).toEqual({
    scale: 2,
    x: -maxX,
    y: -maxY,
  });
});

test("pointer distance and midpoint describe a two-finger gesture", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 30, y: 40 };
  expect(pointerDistance(a, b)).toBe(50);
  expect(midpoint(a, b)).toEqual({ x: 15, y: 20 });
});

test("pinching scales around the fingers and follows their midpoint", () => {
  const startFocal = { x: 0, y: 0 };
  const currentFocal = { x: 20, y: 10 };
  const next = pinchView(
    FIT_VIEW,
    100,
    200,
    startFocal,
    currentFocal,
    viewport,
    aspect,
  );
  expect(next.scale).toBe(2);
  expect(next.x !== 0 || next.y !== 0).toBe(true);
  expect(Number.isFinite(next.x) && Number.isFinite(next.y)).toBe(true);
});

test("a degenerate pinch leaves the view alone", () => {
  expect(
    pinchView(
      FIT_VIEW,
      0,
      120,
      { x: 0, y: 0 },
      { x: 0, y: 0 },
      viewport,
      aspect,
    ),
  ).toEqual(FIT_VIEW);
});

test("centering a section moves its label to the middle when zoomed", () => {
  const point = { x: 1200, y: 700 };
  const zoomed = { scale: 2, x: 0, y: 0 };
  const centered = centerOnPoint(zoomed, point, viewport, aspect);
  const fit = fitSize(viewport, aspect);
  const unit = fit.width / 1737;
  const base = {
    x: (point.x - 1737 / 2) * unit,
    y: (point.y - 1414 / 2) * unit,
  };
  expect(Math.abs(centered.x + centered.scale * base.x)).toBeLessThan(1e-6);
  expect(Math.abs(centered.y + centered.scale * base.y)).toBeLessThan(1e-6);
});

test("centering at fit stays centred", () => {
  expect(
    centerOnPoint(FIT_VIEW, { x: 1200, y: 700 }, viewport, aspect),
  ).toEqual(FIT_VIEW);
});
