import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type PointerEvent,
} from "react";

import { createPortal } from "react-dom";

import type { Contribution } from "~/lib/contributions";
import { photoUrl } from "~/lib/site";
import { cn } from "~/lib/utils";

import { photoAlt, PhotoCredit } from "./photo-credit";

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_CLICK_SCALE = 2.5;
const FIT_VIEW = { scale: 1, x: 0, y: 0 };

interface ViewState {
  scale: number;
  x: number;
  y: number;
}

interface PointerPoint {
  x: number;
  y: number;
}

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  lastX: number;
  lastY: number;
}

interface PinchState {
  distance: number;
  midX: number;
  midY: number;
  view: ViewState;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function distance(a: PointerPoint, b: PointerPoint): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: PointerPoint, b: PointerPoint): PointerPoint {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Keep the zoomed photo from being dragged away from the stage. At fit scale
 * the view is always reset to centre.
 */
function clampView(
  next: ViewState,
  image: HTMLImageElement | null,
  stage: HTMLElement | null,
): ViewState {
  const scale = clamp(next.scale, MIN_SCALE, MAX_SCALE);
  if (scale <= 1 || !image || !stage) {
    return scale <= 1 ? FIT_VIEW : { ...next, scale };
  }

  const maxX = Math.max(0, (image.offsetWidth * scale - stage.clientWidth) / 2);
  const maxY = Math.max(
    0,
    (image.offsetHeight * scale - stage.clientHeight) / 2,
  );

  return {
    scale,
    x: clamp(next.x, -maxX, maxX),
    y: clamp(next.y, -maxY, maxY),
  };
}

/** Zoom to `scale` while keeping the point under (`focalX`, `focalY`) fixed. */
function zoomAround(
  view: ViewState,
  focalX: number,
  focalY: number,
  scale: number,
): ViewState {
  const nextScale = clamp(scale, MIN_SCALE, MAX_SCALE);
  const ratio = nextScale / view.scale;
  return {
    scale: nextScale,
    x: ratio * view.x + (1 - ratio) * focalX,
    y: ratio * view.y + (1 - ratio) * focalY,
  };
}

export function PhotoLightbox({
  photos,
  index,
  section,
  onClose,
  onIndexChange,
}: {
  photos: Contribution[];
  index: number;
  section: string;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}) {
  const photo = photos[index];

  const dialogRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const pointersRef = useRef(new Map<number, PointerPoint>());
  const dragRef = useRef<DragState | null>(null);
  const pinchRef = useRef<PinchState | null>(null);
  const suppressClickRef = useRef(false);

  const [view, setView] = useState<ViewState>(FIT_VIEW);
  const [dragging, setDragging] = useState(false);
  const [loadedId, setLoadedId] = useState<string | null>(null);
  const viewRef = useRef<ViewState>(FIT_VIEW);

  const applyView = useCallback((next: ViewState) => {
    const clamped = clampView(next, imageRef.current, stageRef.current);
    viewRef.current = clamped;
    setView(clamped);
  }, []);

  const zoomBy = useCallback(
    (factor: number, focalX = 0, focalY = 0) => {
      const current = viewRef.current;
      applyView(zoomAround(current, focalX, focalY, current.scale * factor));
    },
    [applyView],
  );

  const showPhoto = useCallback(
    (nextIndex: number) => {
      const count = photos.length;
      if (count === 0) return;
      viewRef.current = FIT_VIEW;
      setView(FIT_VIEW);
      setDragging(false);
      dragRef.current = null;
      pinchRef.current = null;
      pointersRef.current.clear();
      onIndexChange(((nextIndex % count) + count) % count);
    },
    [onIndexChange, photos.length],
  );

  // Warm the neighbouring photos so next/previous feels instant.
  useEffect(() => {
    for (const offset of [-1, 1]) {
      const neighbour = photos[index + offset];
      if (!neighbour) continue;
      const preload = new Image();
      preload.src = photoUrl(neighbour.photo);
    }
  }, [index, photos]);

  // Lock page scroll, move focus into the viewer and restore it on close.
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus({ preventScroll: true });

    return () => {
      document.body.style.overflow = previousOverflow;
      previousFocus?.focus({ preventScroll: true });
    };
  }, []);

  // Keyboard controls. Capture phase keeps the parent sheet from also closing
  // on Escape or reacting to arrow keys.
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        onClose();
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        event.stopPropagation();
        showPhoto(index + 1);
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        event.stopPropagation();
        showPhoto(index - 1);
        return;
      }
      if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        event.stopPropagation();
        zoomBy(1.5);
        return;
      }
      if (event.key === "-" || event.key === "_") {
        event.preventDefault();
        event.stopPropagation();
        zoomBy(1 / 1.5);
        return;
      }
      if (event.key === "0") {
        event.preventDefault();
        event.stopPropagation();
        applyView(FIT_VIEW);
        return;
      }
      if (event.key === "Tab") {
        const focusables = dialogRef.current?.querySelectorAll<HTMLElement>(
          'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])',
        );
        if (!focusables || focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }
    }

    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [applyView, index, onClose, showPhoto, zoomBy]);

  // Wheel zoom needs a non-passive listener so the page cannot scroll behind.
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;

    function onWheel(event: WheelEvent) {
      event.preventDefault();
      const rect = stage!.getBoundingClientRect();
      const focalX = event.clientX - rect.left - rect.width / 2;
      const focalY = event.clientY - rect.top - rect.height / 2;
      const factor = Math.exp(-event.deltaY * 0.0015);
      zoomBy(factor, focalX, focalY);
    }

    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [zoomBy]);

  if (!photo || typeof document === "undefined") return null;

  const photoKey = `${photo.submissionId}:${photo.photo}`;

  function handlePointerDown(event: PointerEvent<HTMLDivElement>) {
    if (event.pointerType === "mouse" && event.button !== 0) return;
    const target = event.target as Element | null;
    if (target?.closest("button, a")) return;

    suppressClickRef.current = false;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    if (pointersRef.current.size === 1) {
      dragRef.current = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
      };
      pinchRef.current = null;
      if (viewRef.current.scale > 1) setDragging(true);
      return;
    }

    if (pointersRef.current.size === 2) {
      const [a, b] = [...pointersRef.current.values()];
      const mid = midpoint(a, b);
      dragRef.current = null;
      setDragging(false);
      pinchRef.current = {
        distance: distance(a, b),
        midX: mid.x,
        midY: mid.y,
        view: viewRef.current,
      };
    }
  }

  function handlePointerMove(event: PointerEvent<HTMLDivElement>) {
    if (!pointersRef.current.has(event.pointerId)) return;
    pointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    });

    const stage = stageRef.current;
    if (!stage) return;

    if (pinchRef.current && pointersRef.current.size >= 2) {
      const [a, b] = [...pointersRef.current.values()];
      const mid = midpoint(a, b);
      const start = pinchRef.current;
      if (start.distance <= 0 || distance(a, b) <= 0) return;

      const rect = stage.getBoundingClientRect();
      const startFocalX = start.midX - rect.left - rect.width / 2;
      const startFocalY = start.midY - rect.top - rect.height / 2;
      const currentFocalX = mid.x - rect.left - rect.width / 2;
      const currentFocalY = mid.y - rect.top - rect.height / 2;
      const nextScale = clamp(
        start.view.scale * (distance(a, b) / start.distance),
        MIN_SCALE,
        MAX_SCALE,
      );
      const imageX = (startFocalX - start.view.x) / start.view.scale;
      const imageY = (startFocalY - start.view.y) / start.view.scale;

      applyView({
        scale: nextScale,
        x: currentFocalX - imageX * nextScale,
        y: currentFocalY - imageY * nextScale,
      });
      return;
    }

    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;

    const dx = event.clientX - drag.lastX;
    const dy = event.clientY - drag.lastY;
    drag.lastX = event.clientX;
    drag.lastY = event.clientY;
    if (
      Math.abs(event.clientX - drag.startX) > 4 ||
      Math.abs(event.clientY - drag.startY) > 4
    ) {
      suppressClickRef.current = true;
    }

    if (viewRef.current.scale > 1) {
      applyView({
        ...viewRef.current,
        x: viewRef.current.x + dx,
        y: viewRef.current.y + dy,
      });
    }
  }

  function handlePointerEnd(event: PointerEvent<HTMLDivElement>) {
    pointersRef.current.delete(event.pointerId);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }

    if (pointersRef.current.size === 1) {
      const [entry] = pointersRef.current.entries();
      pinchRef.current = null;
      dragRef.current = {
        pointerId: entry[0],
        startX: entry[1].x,
        startY: entry[1].y,
        lastX: entry[1].x,
        lastY: entry[1].y,
      };
      return;
    }

    if (pointersRef.current.size === 0) {
      dragRef.current = null;
      pinchRef.current = null;
      setDragging(false);
    }
  }

  function handleDoubleClick(event: MouseEvent<HTMLDivElement>) {
    const target = event.target as Element | null;
    if (target?.closest("button, a")) return;

    const current = viewRef.current;
    if (current.scale > 1) {
      applyView(FIT_VIEW);
      return;
    }

    const stage = stageRef.current;
    if (!stage) return;
    const rect = stage.getBoundingClientRect();
    applyView(
      zoomAround(
        current,
        event.clientX - rect.left - rect.width / 2,
        event.clientY - rect.top - rect.height / 2,
        DOUBLE_CLICK_SCALE,
      ),
    );
  }

  function handleStageClick(event: MouseEvent<HTMLDivElement>) {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    if (event.target === event.currentTarget) onClose();
  }

  const zoomed = view.scale > 1;
  const label = `Photo ${index + 1} of ${photos.length} from Section ${section}`;

  return createPortal(
    <div
      ref={dialogRef}
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label={`${label}, full size viewer`}
    >
      <div className="lightbox-top">
        <span className="lightbox-count" aria-live="polite">
          {index + 1} / {photos.length}
        </span>
        <button
          ref={closeRef}
          type="button"
          className="lightbox-btn"
          onClick={onClose}
          aria-label="Close photo viewer"
        >
          <svg
            viewBox="0 0 16 16"
            width="16"
            height="16"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            aria-hidden="true"
          >
            <path d="m3.5 3.5 9 9M12.5 3.5l-9 9" />
          </svg>
        </button>
      </div>

      <div
        ref={stageRef}
        className="lightbox-stage"
        data-dragging={dragging ? "true" : "false"}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onDoubleClick={handleDoubleClick}
        onClick={handleStageClick}
      >
        {loadedId !== photoKey && (
          <span className="lightbox-spinner" aria-hidden="true" />
        )}
        <img
          key={photoKey}
          ref={imageRef}
          className="lightbox-img"
          data-zoomed={zoomed ? "true" : "false"}
          src={photoUrl(photo.photo)}
          alt={photoAlt(photo, section)}
          draggable={false}
          decoding="async"
          onLoad={() => setLoadedId(photoKey)}
          style={{
            transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.scale})`,
            transition: dragging ? "none" : undefined,
          }}
        />

        {photos.length > 1 && (
          <>
            <button
              type="button"
              className="lightbox-nav lightbox-prev"
              onClick={() => showPhoto(index - 1)}
              aria-label="Previous photo"
            >
              <svg
                viewBox="0 0 16 16"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M10 3 5 8l5 5" />
              </svg>
            </button>
            <button
              type="button"
              className="lightbox-nav lightbox-next"
              onClick={() => showPhoto(index + 1)}
              aria-label="Next photo"
            >
              <svg
                viewBox="0 0 16 16"
                width="18"
                height="18"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="m6 3 5 5-5 5" />
              </svg>
            </button>
          </>
        )}
      </div>

      <div className="lightbox-bottom">
        <figcaption className="lightbox-cap">
          <PhotoCredit photo={photo} />
        </figcaption>
        <div className="lightbox-tools" role="group" aria-label="Zoom">
          <button
            type="button"
            className="lightbox-zoom-btn"
            onClick={() => zoomBy(1 / 1.5)}
            disabled={!zoomed}
            aria-label="Zoom out"
          >
            <svg
              viewBox="0 0 16 16"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3.5 8h9" />
            </svg>
          </button>
          <span className="lightbox-zoom-level" aria-live="polite">
            {Math.round(view.scale * 100)}%
          </span>
          <button
            type="button"
            className="lightbox-zoom-btn"
            onClick={() => zoomBy(1.5)}
            disabled={view.scale >= MAX_SCALE}
            aria-label="Zoom in"
          >
            <svg
              viewBox="0 0 16 16"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M3.5 8h9M8 3.5v9" />
            </svg>
          </button>
          <button
            type="button"
            className={cn("lightbox-reset", !zoomed && "is-hidden")}
            onClick={() => applyView(FIT_VIEW)}
            aria-label="Reset zoom"
          >
            Fit
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
