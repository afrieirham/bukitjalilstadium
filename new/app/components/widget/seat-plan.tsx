import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";

import {
  MinusSignIcon,
  PlusSignIcon,
  Refresh04Icon,
} from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";

import { sectionLevel } from "~/lib/sections";
import {
  FIT_VIEW,
  MAX_SCALE,
  MAP_VIEWBOX,
  MIN_SCALE,
  centerOnPoint,
  clampScale,
  clampTranslation,
  panBy,
  pinchView,
  pointerDistance,
  midpoint,
  zoomAt,
  type Point,
  type Viewport,
  type ZoomState,
} from "~/lib/zoom";

import {
  gates,
  lrtLabel,
  outerRingPath,
  sections,
  standingPath,
} from "./seat-plan-data";

const MAP_ASPECT = MAP_VIEWBOX.width / MAP_VIEWBOX.height;
const DRAG_THRESHOLD = 6;
const DOUBLE_TAP_MS = 320;
const DOUBLE_TAP_DISTANCE = 32;
const FOCUS_ZOOM = 1.8;
const TAP_SELECT_DELAY_MS = 300;

interface CenterRequest {
  id: string;
  zoom: boolean;
  nonce: number;
}

interface SeatPlanProps {
  populated: string[];
  counts?: Record<string, number>;
  selected: string | null;
  activeLevel: number;
  onSelect: (section: string) => void;
  centerRequest?: CenterRequest | null;
}

interface TooltipState {
  id: string;
  x: number;
  y: number;
}

interface PointerSample {
  x: number;
  y: number;
}

type GestureMode = "idle" | "tap" | "pan" | "pinch";

interface GestureState {
  mode: GestureMode;
  startView: ZoomState;
  panStart: Point;
  moved: boolean;
  seatId: string | null;
  pointerType: string;
  startDistance: number;
  startFocal: Point;
}

const idleGesture = (): GestureState => ({
  mode: "idle",
  startView: FIT_VIEW,
  panStart: { x: 0, y: 0 },
  moved: false,
  seatId: null,
  pointerType: "mouse",
  startDistance: 0,
  startFocal: { x: 0, y: 0 },
});

function seatLabelSize(id: string): number {
  if (id.length <= 3) return 24;
  if (id.length === 4) return 18;
  return 15.5;
}

function photoCountText(count: number): string {
  return `${count} photo${count === 1 ? "" : "s"}`;
}

export function SeatPlan({
  populated,
  counts = {},
  selected,
  activeLevel,
  onSelect,
  centerRequest = null,
}: SeatPlanProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<ZoomState>(FIT_VIEW);
  const viewRef = useRef(view);
  const [size, setSize] = useState<Viewport>({ width: 0, height: 0 });
  const sizeRef = useRef(size);
  const [animated, setAnimated] = useState(false);
  const [panning, setPanning] = useState(false);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);

  const pointersRef = useRef(new Map<number, PointerSample>());
  const gestureRef = useRef<GestureState>(idleGesture());
  const suppressClickRef = useRef(false);
  const suppressTimerRef = useRef<number | null>(null);
  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(
    null,
  );
  const lastPointerDownRef = useRef(0);
  const pendingTapRef = useRef<{ timer: number; id: string } | null>(null);

  const photographed = useMemo(() => new Set(populated), [populated]);

  function updateView(next: ZoomState, animate = false) {
    viewRef.current = next;
    setView(next);
    if (animate) setAnimated(true);
  }

  function clearSuppressSoon() {
    if (suppressTimerRef.current !== null) {
      window.clearTimeout(suppressTimerRef.current);
    }
    suppressTimerRef.current = window.setTimeout(() => {
      suppressClickRef.current = false;
      suppressTimerRef.current = null;
    }, 80);
  }

  function cancelPendingTap() {
    const pending = pendingTapRef.current;
    if (!pending) return;
    window.clearTimeout(pending.timer);
    pendingTapRef.current = null;
  }

  function ignoreFollowingClick() {
    suppressClickRef.current = true;
    clearSuppressSoon();
  }

  function selectFromPointer(id: string, pointerType: string) {
    ignoreFollowingClick();
    if (pointerType === "mouse") {
      onSelect(id);
      return;
    }

    // Touch/pen: wait out the double-tap window before opening the sheet, so a
    // second tap can toggle zoom on the same spot instead of being intercepted
    // by the sheet that the first tap would have opened.
    cancelPendingTap();
    const timer = window.setTimeout(() => {
      pendingTapRef.current = null;
      onSelect(id);
    }, TAP_SELECT_DELAY_MS);
    pendingTapRef.current = { timer, id };
  }

  function seatIdFromTarget(target: EventTarget | null): string | null {
    if (!(target instanceof Element)) return null;
    const shape = target.closest<SVGPathElement>(".seat-shape");
    return shape?.dataset.id ?? null;
  }

  function focalFromClient(point: PointerSample): Point {
    const rect = viewportRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: point.x - rect.left - rect.width / 2,
      y: point.y - rect.top - rect.height / 2,
    };
  }

  function rememberPointers() {
    // The gesture's baseline is refreshed whenever the pointer set changes.
    const pointers = [...pointersRef.current.values()];
    if (pointers.length >= 2) {
      cancelPendingTap();
      gestureRef.current.mode = "pinch";
      gestureRef.current.startView = viewRef.current;
      gestureRef.current.startDistance = pointerDistance(pointers[0], pointers[1]);
      gestureRef.current.startFocal = focalFromClient(
        midpoint(pointers[0], pointers[1]),
      );
      gestureRef.current.moved = true;
      suppressClickRef.current = true;
      lastTapRef.current = null;
      setAnimated(false);
      return;
    }

    if (pointers.length === 1) {
      gestureRef.current.mode = "pan";
      gestureRef.current.startView = viewRef.current;
      gestureRef.current.panStart = pointers[0];
      setAnimated(false);
    }
  }

  // Keep the view clamped whenever the stage changes size.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    const applySize = (width: number, height: number) => {
      const next = { width, height };
      sizeRef.current = next;
      setSize(next);
      if (width === 0 || height === 0) return;
      const clamped = clampTranslation(viewRef.current, next, MAP_ASPECT);
      viewRef.current = clamped;
      setView(clamped);
    };

    applySize(el.clientWidth, el.clientHeight);
    const observer = new ResizeObserver(([entry]) => {
      applySize(entry.contentRect.width, entry.contentRect.height);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Auto-centre on a newly selected Section when asked (list/search/sheet).
  useEffect(() => {
    if (!centerRequest || size.width === 0 || size.height === 0) return;
    const section = sections.find((item) => item.id === centerRequest.id);
    if (!section) return;

    const frame = window.requestAnimationFrame(() => {
      setAnimated(true);
      setView((previous) => {
        const scale = centerRequest.zoom
          ? Math.max(previous.scale, FOCUS_ZOOM)
          : previous.scale;
        const next = centerOnPoint(
          { ...previous, scale },
          { x: section.labelX, y: section.labelY },
          size,
          MAP_ASPECT,
        );
        viewRef.current = next;
        return next;
      });
    });
    return () => window.cancelAnimationFrame(frame);
  }, [centerRequest, size]);

  // Ctrl/meta + wheel (trackpad pinch) zooms around the cursor.
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;

    function onWheel(event: WheelEvent) {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      const focal = focalFromClient({ x: event.clientX, y: event.clientY });
      const factor = Math.exp(-event.deltaY * 0.002);
      setAnimated(false);
      setView((previous) => {
        const next = zoomAt(
          previous,
          focal,
          clampScale(previous.scale * factor),
          sizeRef.current,
          MAP_ASPECT,
        );
        viewRef.current = next;
        return next;
      });
    }

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(
    () => () => {
      if (suppressTimerRef.current !== null) {
        window.clearTimeout(suppressTimerRef.current);
      }
      cancelPendingTap();
    },
    [],
  );

  function doubleTapZoom(point: PointerSample) {
    const focal = focalFromClient(point);
    setAnimated(true);
    if (viewRef.current.scale > 1.05) {
      updateView(FIT_VIEW, true);
    } else {
      updateView(
        zoomAt(viewRef.current, focal, 2, sizeRef.current, MAP_ASPECT),
        true,
      );
    }
  }

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    lastPointerDownRef.current = event.timeStamp;
    setTooltip(null);

    pointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });
    const gesture = gestureRef.current;
    const count = pointersRef.current.size;

    if (count === 1) {
      cancelPendingTap();
      gesture.mode = "tap";
      gesture.startView = viewRef.current;
      gesture.panStart = { x: event.clientX, y: event.clientY };
      gesture.moved = false;
      gesture.seatId = seatIdFromTarget(event.target);
      gesture.pointerType = event.pointerType;
      setAnimated(false);
    } else if (count === 2) {
      cancelPendingTap();
      rememberPointers();
    }

    window.addEventListener("pointermove", onWindowPointerMove);
    window.addEventListener("pointerup", onWindowPointerUp);
    window.addEventListener("pointercancel", onWindowPointerUp);
  }

  function onWindowPointerMove(event: PointerEvent) {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    const gesture = gestureRef.current;
    const pointers = [...pointersRef.current.values()];

    if (pointers.length >= 2) {
      const currentDistance = pointerDistance(pointers[0], pointers[1]);
      const currentFocal = focalFromClient(midpoint(pointers[0], pointers[1]));
      if (gesture.mode !== "pinch") {
        rememberPointers();
        return;
      }
      if (
        Math.abs(currentDistance - gesture.startDistance) > 1 ||
        Math.abs(currentFocal.x - gesture.startFocal.x) > 1 ||
        Math.abs(currentFocal.y - gesture.startFocal.y) > 1
      ) {
        gesture.moved = true;
        suppressClickRef.current = true;
        if (event.cancelable) event.preventDefault();
        const next = pinchView(
          gesture.startView,
          gesture.startDistance,
          currentDistance,
          gesture.startFocal,
          currentFocal,
          sizeRef.current,
          MAP_ASPECT,
        );
        updateView(next);
      }
      return;
    }

    if (pointers.length === 1 && gesture.mode === "tap") {
      const dx = event.clientX - gesture.panStart.x;
      const dy = event.clientY - gesture.panStart.y;
      if (!gesture.moved && Math.hypot(dx, dy) > DRAG_THRESHOLD) {
        gesture.moved = true;
        cancelPendingTap();
        suppressClickRef.current = true;
        lastTapRef.current = null;
        gesture.mode = "pan";
        setPanning(true);
        setTooltip(null);
      }
      if (gesture.moved) {
        if (event.cancelable) event.preventDefault();
        updateView(
          panBy(gesture.startView, dx, dy, sizeRef.current, MAP_ASPECT),
        );
      }
      return;
    }

    if (pointers.length === 1 && gesture.mode === "pan") {
      const dx = event.clientX - gesture.panStart.x;
      const dy = event.clientY - gesture.panStart.y;
      if (event.cancelable) event.preventDefault();
      updateView(panBy(gesture.startView, dx, dy, sizeRef.current, MAP_ASPECT));
    }
  }

  function endWindowListeners() {
    window.removeEventListener("pointermove", onWindowPointerMove);
    window.removeEventListener("pointerup", onWindowPointerUp);
    window.removeEventListener("pointercancel", onWindowPointerUp);
  }

  function onWindowPointerUp(event: PointerEvent) {
    const gesture = gestureRef.current;
    const existed = pointersRef.current.delete(event.pointerId);
    if (!existed) return;

    const remaining = pointersRef.current.size;

    if (remaining > 0) {
      // Pinch -> pan with the remaining finger, never turning into a tap.
      gesture.moved = true;
      suppressClickRef.current = true;
      rememberPointers();
      return;
    }

    endWindowListeners();
    setPanning(false);

    if (gesture.mode === "tap" && !gesture.moved) {
      const now = event.timeStamp;
      const last = lastTapRef.current;
      const isDouble =
        last !== null &&
        now - last.time < DOUBLE_TAP_MS &&
        Math.hypot(event.clientX - last.x, event.clientY - last.y) <
          DOUBLE_TAP_DISTANCE;

      if (isDouble) {
        cancelPendingTap();
        lastTapRef.current = null;
        ignoreFollowingClick();
        doubleTapZoom({ x: event.clientX, y: event.clientY });
      } else {
        lastTapRef.current = {
          time: now,
          x: event.clientX,
          y: event.clientY,
        };
        if (gesture.seatId) {
          selectFromPointer(
            gesture.seatId,
            gesture.pointerType || event.pointerType || "mouse",
          );
        } else {
          ignoreFollowingClick();
        }
      }
      gesture.mode = "idle";
      return;
    }

    if (gesture.moved || gesture.mode === "pinch") {
      cancelPendingTap();
      suppressClickRef.current = true;
      lastTapRef.current = null;
      clearSuppressSoon();
    }
    gesture.mode = "idle";
  }

  function zoomBy(factor: number) {
    setAnimated(true);
    setView((previous) => {
      const next = zoomAt(
        previous,
        { x: 0, y: 0 },
        clampScale(previous.scale * factor),
        sizeRef.current,
        MAP_ASPECT,
      );
      viewRef.current = next;
      return next;
    });
  }

  function resetView() {
    updateView(FIT_VIEW, true);
  }

  function showTooltip(id: string, clientX: number, clientY: number) {
    const width = 190;
    const height = 48;
    const viewportWidth = window.innerWidth;
    const viewportHeight = window.innerHeight;
    const left = Math.round(
      Math.min(
        Math.max(8, clientX - width / 2),
        Math.max(8, viewportWidth - width - 8),
      ),
    );
    let top = Math.round(clientY - height - 12);
    if (top < 8) top = Math.round(Math.min(viewportHeight - height - 8, clientY + 18));
    setTooltip({ id, x: left, y: Math.max(8, top) });
  }

  const isFit =
    view.scale <= MIN_SCALE + 0.001 && view.x === 0 && view.y === 0;
  const canZoomIn = view.scale < MAX_SCALE - 0.001;
  const canZoomOut = view.scale > MIN_SCALE + 0.001;

  return (
    <div className="seat-map-root">
      <div
        ref={viewportRef}
        className="seat-map-viewport"
        data-panning={panning ? "true" : undefined}
        onPointerDown={onPointerDown}
        onDoubleClick={(event) => event.preventDefault()}
      >
        <svg
          className="seat-plan seat-map-canvas"
          data-animated={animated ? "true" : undefined}
          viewBox={`0 0 ${MAP_VIEWBOX.width} ${MAP_VIEWBOX.height}`}
          preserveAspectRatio="xMidYMid meet"
          role="group"
          aria-label={`Interactive stadium seat plan, ${sections.length} Sections across Levels 1, 2 and 3`}
          xmlns="http://www.w3.org/2000/svg"
          style={{
            transform: `translate(${view.x}px, ${view.y}px) scale(${view.scale})`,
          }}
        >
          <path className="roof-ring" d={outerRingPath} aria-hidden="true" />
          <path className="pitch" d={standingPath} aria-hidden="true" />
          <text
            className="pitch-label"
            x={869}
            y={698}
            textAnchor="middle"
            aria-hidden="true"
          >
            PITCH
          </text>

          {sections.map((section) => {
            const count = counts[section.id] ?? 0;
            const hasPhotos = photographed.has(section.id) || count > 0;
            const level = sectionLevel(section.id);
            const isSelected = selected === section.id;
            const isDimmed =
              activeLevel !== 0 && level !== activeLevel && !isSelected;
            const state = isSelected ? "selected" : hasPhotos ? "filled" : "empty";
            const label = `Section ${section.id}, Level ${level}, ${
              hasPhotos ? photoCountText(count) : "no photos yet"
            }`;

            return (
              <g
                key={section.id}
                id={section.id}
                className="seat-group"
                data-state={state}
                data-dim={isDimmed ? "true" : "false"}
              >
                <path
                  d={section.d}
                  className="seat-shape"
                  data-id={section.id}
                  role="button"
                  tabIndex={0}
                  aria-label={label}
                  aria-pressed={isSelected}
                  strokeLinejoin={section.roundJoin ? "round" : undefined}
                  onClick={(event) => {
                    if (suppressClickRef.current) {
                      event.preventDefault();
                      event.stopPropagation();
                      return;
                    }
                    onSelect(section.id);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === " ") {
                      event.preventDefault();
                      setTooltip(null);
                      onSelect(section.id);
                    }
                  }}
                  onPointerEnter={(event) => {
                    if (event.pointerType === "touch") return;
                    showTooltip(section.id, event.clientX, event.clientY);
                  }}
                  onPointerMove={(event) => {
                    if (event.pointerType === "touch") return;
                    showTooltip(section.id, event.clientX, event.clientY);
                  }}
                  onPointerLeave={() => setTooltip(null)}
                  onFocus={(event) => {
                    if (
                      event.timeStamp - lastPointerDownRef.current <
                      500
                    ) {
                      return;
                    }
                    const rect = (
                      event.currentTarget as SVGPathElement
                    ).getBoundingClientRect();
                    showTooltip(
                      section.id,
                      rect.left + rect.width / 2,
                      rect.top + 4,
                    );
                  }}
                  onBlur={() => setTooltip(null)}
                />
                <text
                  className="seat-label"
                  x={section.labelX}
                  y={section.labelY}
                  fontSize={seatLabelSize(section.id)}
                  style={{
                    fontSize: `calc(${seatLabelSize(section.id)}px * var(--seat-label-scale, 1))`,
                  }}
                  textAnchor="middle"
                  dominantBaseline="central"
                  aria-hidden="true"
                >
                  {section.id}
                </text>
              </g>
            );
          })}

          {gates.map((gate) => (
            <text
              key={gate.label}
              className="gate-label"
              x={gate.x}
              y={gate.y}
              textAnchor="middle"
              aria-hidden="true"
            >
              {gate.label}
            </text>
          ))}
          <text
            className="lrt-label"
            x={1718}
            y={78}
            textAnchor="end"
            aria-hidden="true"
          >
            {lrtLabel.text}
          </text>
        </svg>

        <ul className="map-legend" aria-label="Seat map legend">
          <li>
            <span className="swatch swatch-filled" aria-hidden="true" />
            Photos
          </li>
          <li>
            <span className="swatch swatch-empty" aria-hidden="true" />
            No photos
          </li>
          <li>
            <span className="swatch swatch-selected" aria-hidden="true" />
            Selected
          </li>
        </ul>
      </div>

      <div className="map-controls" aria-label="Seat map zoom controls">
        <button
          type="button"
          className="map-control-btn"
          onClick={() => zoomBy(1.5)}
          disabled={!canZoomIn}
          aria-label="Zoom in"
          title="Zoom in"
        >
          <HugeiconsIcon icon={PlusSignIcon} size={20} aria-hidden />
        </button>
        <button
          type="button"
          className="map-control-btn"
          onClick={() => zoomBy(1 / 1.5)}
          disabled={!canZoomOut}
          aria-label="Zoom out"
          title="Zoom out"
        >
          <HugeiconsIcon icon={MinusSignIcon} size={20} aria-hidden />
        </button>
        <button
          type="button"
          className="map-control-btn"
          onClick={resetView}
          disabled={isFit}
          aria-label="Reset zoom and fit whole stadium"
          title="Fit whole stadium"
        >
          <HugeiconsIcon icon={Refresh04Icon} size={18} aria-hidden />
        </button>
      </div>

      {tooltip && (
        <div
          className="map-tooltip"
          role="tooltip"
          style={{ left: tooltip.x, top: tooltip.y }}
        >
          <strong>Section {tooltip.id}</strong>
          <span>
            Level {sectionLevel(tooltip.id)} ·{" "}
            {(counts[tooltip.id] ?? 0) > 0
              ? photoCountText(counts[tooltip.id] ?? 0)
              : "No photos yet"}
          </span>
        </div>
      )}
    </div>
  );
}
