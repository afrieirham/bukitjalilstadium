import assert from "node:assert/strict";
import test from "node:test";

import {
  FIT_VIEW,
  MAX_SCALE,
  MIN_SCALE,
  centerOnPoint,
  clampScale,
  clampTranslation,
  fitSize,
  midpoint,
  panBy,
  pinchView,
  pointerDistance,
  zoomAt,
} from "../app/lib/zoom.ts";

const aspect = 1737 / 1414;
const viewport = { width: 800, height: 600 };

test("scale is clamped between fit and maximum zoom", () => {
  assert.equal(clampScale(0.2), MIN_SCALE);
  assert.equal(clampScale(99), MAX_SCALE);
  assert.equal(clampScale(2.5), 2.5);
  assert.equal(clampScale(Number.NaN), MIN_SCALE);
});

test("fit size contains the plan without distorting its aspect", () => {
  assert.deepEqual(fitSize({ width: 1000, height: 1000 }, 2), {
    width: 1000,
    height: 500,
  });
  assert.deepEqual(fitSize({ width: 1000, height: 1000 }, 0.5), {
    width: 500,
    height: 1000,
  });
  assert.deepEqual(fitSize({ width: 0, height: 100 }, 1), {
    width: 0,
    height: 0,
  });
});

test("fit view is always centred and cannot pan at scale 1", () => {
  const state = clampTranslation({ scale: 1, x: 120, y: -90 }, viewport, aspect);
  assert.deepEqual(state, FIT_VIEW);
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
  assert.ok(Math.abs(screenAfter.x - focal.x) < 1e-9);
  assert.ok(Math.abs(screenAfter.y - focal.y) < 1e-9);
});

test("zoom respects the scale limits", () => {
  assert.equal(zoomAt(FIT_VIEW, { x: 0, y: 0 }, 10, viewport, aspect).scale, MAX_SCALE);
  assert.equal(zoomAt({ ...FIT_VIEW, scale: 3 }, { x: 0, y: 0 }, 0.1, viewport, aspect).scale, MIN_SCALE);
});

test("panning is clamped to the zoomed content bounds", () => {
  const fit = fitSize(viewport, aspect);
  const zoomed = { scale: 2, x: 0, y: 0 };
  const maxX = (zoomState => zoomState)(Math.max(0, (2 * fit.width - viewport.width) / 2));
  const maxY = (2 * fit.height - viewport.height) / 2;

  assert.deepEqual(panBy(zoomed, 5000, 5000, viewport, aspect), {
    scale: 2,
    x: maxX,
    y: maxY,
  });
  assert.deepEqual(panBy(zoomed, -5000, -5000, viewport, aspect), {
    scale: 2,
    x: -maxX,
    y: -maxY,
  });
});

test("pointer distance and midpoint describe a two-finger gesture", () => {
  const a = { x: 0, y: 0 };
  const b = { x: 30, y: 40 };
  assert.equal(pointerDistance(a, b), 50);
  assert.deepEqual(midpoint(a, b), { x: 15, y: 20 });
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
  assert.equal(next.scale, 2);
  assert.ok(next.x !== 0 || next.y !== 0);
  assert.ok(Number.isFinite(next.x) && Number.isFinite(next.y));
});

test("a degenerate pinch leaves the view alone", () => {
  assert.deepEqual(
    pinchView(FIT_VIEW, 0, 120, { x: 0, y: 0 }, { x: 0, y: 0 }, viewport, aspect),
    FIT_VIEW,
  );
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
  assert.ok(Math.abs(centered.x + centered.scale * base.x) < 1e-6);
  assert.ok(Math.abs(centered.y + centered.scale * base.y) < 1e-6);
});

test("centering at fit stays centred", () => {
  assert.deepEqual(
    centerOnPoint(FIT_VIEW, { x: 1200, y: 700 }, viewport, aspect),
    FIT_VIEW,
  );
});
