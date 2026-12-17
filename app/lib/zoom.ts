export interface Viewport {
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

/** Map view: x/y are screen-pixel offsets from centre, scale is relative to fit. */
export interface ZoomState {
  scale: number;
  x: number;
  y: number;
}

export const MIN_SCALE = 1;
export const MAX_SCALE = 4;
export const MAP_VIEWBOX = { width: 1737, height: 1414 };

export const FIT_VIEW: ZoomState = { scale: 1, x: 0, y: 0 };

export function clampScale(
  scale: number,
  min = MIN_SCALE,
  max = MAX_SCALE,
): number {
  if (!Number.isFinite(scale)) return min;
  return Math.min(max, Math.max(min, scale));
}

/** The fitted base size of content with `aspect` (w / h) inside `viewport`. */
export function fitSize(
  viewport: Viewport,
  aspect: number,
): { width: number; height: number } {
  if (
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    !Number.isFinite(aspect) ||
    aspect <= 0
  ) {
    return { width: 0, height: 0 };
  }

  if (viewport.width / viewport.height > aspect) {
    const height = viewport.height;
    return { width: height * aspect, height };
  }

  const width = viewport.width;
  return { width, height: width / aspect };
}

/**
 * Pan is clamped so the plan can never be dragged off screen. The fitted map
 * is centred at scale 1; once zoomed, its edges stop at the viewport edges.
 */
export function clampTranslation(
  state: ZoomState,
  viewport: Viewport,
  aspect: number,
  minScale = MIN_SCALE,
  maxScale = MAX_SCALE,
): ZoomState {
  const scale = clampScale(state.scale, minScale, maxScale);
  const fit = fitSize(viewport, aspect);

  if (fit.width === 0 || fit.height === 0) {
    return { scale, x: 0, y: 0 };
  }

  const maxX = Math.max(0, (scale * fit.width - viewport.width) / 2);
  const maxY = Math.max(0, (scale * fit.height - viewport.height) / 2);

  const x = Math.min(
    maxX,
    Math.max(-maxX, Number.isFinite(state.x) ? state.x : 0),
  );
  const y = Math.min(
    maxY,
    Math.max(-maxY, Number.isFinite(state.y) ? state.y : 0),
  );

  return { scale, x: x === 0 ? 0 : x, y: y === 0 ? 0 : y };
}

/**
 * Zoom to `nextScale` keeping the content under `focal` fixed. `focal` is in
 * screen pixels relative to the viewport centre.
 */
export function zoomAt(
  state: ZoomState,
  focal: Point,
  nextScale: number,
  viewport: Viewport,
  aspect: number,
  minScale = MIN_SCALE,
  maxScale = MAX_SCALE,
): ZoomState {
  const scale = clampScale(nextScale, minScale, maxScale);
  const ratio = scale / state.scale;

  return clampTranslation(
    {
      scale,
      x: ratio * state.x + (1 - ratio) * focal.x,
      y: ratio * state.y + (1 - ratio) * focal.y,
    },
    viewport,
    aspect,
    minScale,
    maxScale,
  );
}

export function panBy(
  state: ZoomState,
  dx: number,
  dy: number,
  viewport: Viewport,
  aspect: number,
  minScale = MIN_SCALE,
  maxScale = MAX_SCALE,
): ZoomState {
  return clampTranslation(
    { ...state, x: state.x + dx, y: state.y + dy },
    viewport,
    aspect,
    minScale,
    maxScale,
  );
}

export function pointerDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Apply a two-finger pinch from the gesture's starting view. Both the change in
 * distance and the drift of the finger midpoint are honoured.
 */
export function pinchView(
  start: ZoomState,
  startDistance: number,
  currentDistance: number,
  startFocal: Point,
  currentFocal: Point,
  viewport: Viewport,
  aspect: number,
  minScale = MIN_SCALE,
  maxScale = MAX_SCALE,
): ZoomState {
  if (!(startDistance > 0) || !(currentDistance > 0)) return start;

  const scale = clampScale(
    start.scale * (currentDistance / startDistance),
    minScale,
    maxScale,
  );
  const zoomed = zoomAt(
    start,
    startFocal,
    scale,
    viewport,
    aspect,
    minScale,
    maxScale,
  );

  return panBy(
    zoomed,
    currentFocal.x - startFocal.x,
    currentFocal.y - startFocal.y,
    viewport,
    aspect,
    minScale,
    maxScale,
  );
}

/**
 * Centre a point given in SVG viewBox units (e.g. a Section's label) in the
 * viewport at the current scale, clamped to the plan's bounds.
 */
export function centerOnPoint(
  state: ZoomState,
  point: Point,
  viewport: Viewport,
  aspect: number,
  viewBox = MAP_VIEWBOX,
): ZoomState {
  const scale = clampScale(state.scale);
  const fit = fitSize(viewport, aspect);
  if (fit.width === 0 || fit.height === 0) return { ...state, scale };

  const unit = fit.width / viewBox.width;
  const baseX = (point.x - viewBox.width / 2) * unit;
  const baseY = (point.y - viewBox.height / 2) * unit;

  return clampTranslation(
    {
      scale,
      x: -scale * baseX === 0 ? 0 : -scale * baseX,
      y: -scale * baseY === 0 ? 0 : -scale * baseY,
    },
    viewport,
    aspect,
  );
}
