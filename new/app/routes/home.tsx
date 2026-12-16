import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";

import { Search01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  Link,
  useSearchParams,
  type ShouldRevalidateFunctionArgs,
} from "react-router";

import { photoAlt, PhotoCredit } from "~/components/widget/photo-credit";
import { PhotoLightbox } from "~/components/widget/photo-lightbox";
import { SeatPlan } from "~/components/widget/seat-plan";
import { TabIcon } from "~/components/widget/tab-bar";
import { sections } from "~/components/widget/seat-plan-data";
import { contributions } from "~/data/contributions";
import { useHydrated } from "~/hooks/use-hydrated";
import { useMediaQuery } from "~/hooks/use-media-query";
import {
  photosBySection,
  populatedSections,
  sectionSlug,
  type Contribution,
} from "~/lib/contributions";
import {
  findSectionByQuery,
  sectionLevel,
  sectionLevelShift,
  sectionNeighbours,
  sectionOrder,
} from "~/lib/sections";
import { photoUrl, SITE_NAME, SITE_URL } from "~/lib/site";
import { cn } from "~/lib/utils";

import type { Route } from "./+types/home";

const sectionIds = sections.map((section) => section.id);
const orderedSectionIds = sectionOrder(sectionIds);

const TITLE = `Stadium Bukit Jalil (TM Stadium Nasional) Seating View | ${SITE_NAME}`;
const DESCRIPTION =
  "Field view from seats in each section inside Stadium Bukit Jalil (TM Stadium Nasional) — see what the pitch and stage look like from your seat before you buy.";

const stadiumSchema = {
  "@context": "https://schema.org",
  "@type": "StadiumOrArena",
  name: "Stadium Bukit Jalil",
  alternateName: [
    "TM Stadium Nasional",
    "Stadium Nasional Bukit Jalil",
    "Bukit Jalil National Stadium",
    "National Stadium Bukit Jalil",
  ],
  url: SITE_URL,
  image: `${SITE_URL}/og.png`,
  address: {
    "@type": "PostalAddress",
    streetAddress: "Bukit Jalil Sports Complex, Jalan Barat",
    addressLocality: "Kuala Lumpur",
    postalCode: "57000",
    addressCountry: "MY",
  },
  geo: {
    "@type": "GeoCoordinates",
    latitude: 3.0546304,
    longitude: 101.6912767,
  },
  sameAs: ["https://en.wikipedia.org/wiki/Bukit_Jalil_National_Stadium"],
};

export function loader() {
  const grouped = photosBySection(contributions);

  return {
    photosBySection: Object.fromEntries(grouped),
    populatedSections: [...populatedSections(contributions)],
    counts: Object.fromEntries(
      [...grouped].map(([id, list]) => [id, list.length]),
    ),
  };
}

export function shouldRevalidate({
  currentUrl,
  nextUrl,
  defaultShouldRevalidate,
}: ShouldRevalidateFunctionArgs) {
  const onlySearchChanged =
    currentUrl.pathname === nextUrl.pathname &&
    currentUrl.search !== nextUrl.search;

  return onlySearchChanged ? false : defaultShouldRevalidate;
}

export function meta() {
  return [
    { title: TITLE },
    { name: "description", content: DESCRIPTION },
    { tagName: "link", rel: "canonical", href: SITE_URL },
    { property: "og:type", content: "website" },
    { property: "og:site_name", content: SITE_NAME },
    { property: "og:title", content: TITLE },
    { property: "og:description", content: DESCRIPTION },
    { property: "og:image", content: `${SITE_URL}/og.png` },
    { name: "twitter:card", content: "summary_large_image" },
  ];
}

type SheetView = "sections" | "selected" | null;
type SelectionSource = "map" | "list" | "search" | "close" | "back";

interface CenterRequest {
  id: string;
  zoom: boolean;
  nonce: number;
}

interface SearchError {
  source: string;
  message: string;
}

const LEVELS = [
  { value: 0, label: "All" },
  { value: 1, label: "Level 1" },
  { value: 2, label: "Level 2" },
  { value: 3, label: "Level 3" },
] as const;

function normaliseQuery(value: string): string {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, "");
}

function photoCountText(count: number): string {
  return `${count} photo${count === 1 ? "" : "s"}`;
}

export default function Home({ loaderData }: Route.ComponentProps) {
  const [searchParams, setSearchParams] = useSearchParams();
  const hydrated = useHydrated();
  const compact = useMediaQuery("(max-width: 1023px)");

  const slug = searchParams.get("section");
  const matched = sectionIds.find((id) => sectionSlug(id) === slug) ?? null;
  const sectionsRequested = searchParams.get("sections") === "1";

  // The prerendered HTML never has a Section selected, because a static host
  // cannot build every ?section= variant. Selection is applied after hydration.
  const selected = hydrated ? matched : null;
  const photos = selected ? (loaderData.photosBySection[selected] ?? []) : [];
  const populated = loaderData.populatedSections;
  const counts = loaderData.counts as Record<string, number>;

  const [activeLevel, setActiveLevel] = useState(0);
  const [query, setQuery] = useState("");
  const [searchError, setSearchError] = useState<SearchError | null>(null);
  const [sheet, setSheet] = useState<SheetView>(null);
  const [centerRequest, setCenterRequest] = useState<CenterRequest | null>(
    null,
  );

  const panelView: "selected" | "list" = compact
    ? sheet === "sections"
      ? "list"
      : sheet === "selected" && selected
        ? "selected"
        : selected
          ? "selected"
          : "list"
    : selected
      ? "selected"
      : "list";

  const activeTab = sheet === "sections" ? "sections" : "map";

  const centerNonce = useRef(0);
  const panelRef = useRef<HTMLElement>(null);
  const mapTabRef = useRef<HTMLButtonElement>(null);
  const sectionsTabRef = useRef<HTMLButtonElement>(null);
  const pendingFocusReturn = useRef(false);
  const lastSelectedRef = useRef<string | null>(null);
  const sectionsRequestHandled = useRef(false);

  const covered = populated.length;
  const total = sectionIds.length;
  const selectedPhotos = selected ? photos : [];

  function selectSection(
    section: string | null,
    source: SelectionSource = "map",
  ) {
    const next = new URLSearchParams(searchParams);
    const wasOpen = searchParams.has("section");

    if (section) {
      next.set("section", sectionSlug(section));
      next.delete("sections");
    } else {
      next.delete("section");
    }

    // Opening pushes a history entry so the browser Back button returns to the
    // whole map; changing or closing replaces, so stepping around the bowl does
    // not pile up entries.
    setSearchParams(next, { replace: wasOpen, preventScrollReset: true });

    if (section) {
      if (source === "list" || source === "search") {
        centerNonce.current += 1;
        setCenterRequest({
          id: section,
          zoom: compact && (source === "list" || source === "search"),
          nonce: centerNonce.current,
        });
      }
      if (compact) setSheet("selected");
    } else if (compact && sheet === "selected") {
      closeSheet();
    }
  }

  function toggleSectionsSheet() {
    if (!compact) return;
    if (sheet === "sections") {
      closeSheet();
      return;
    }
    setSearchError(null);
    setSheet("sections");
  }

  const removeSectionsParam = useCallback(() => {
    if (!searchParams.has("sections")) return;
    const next = new URLSearchParams(searchParams);
    next.delete("sections");
    setSearchParams(next, { replace: true, preventScrollReset: true });
  }, [searchParams, setSearchParams]);

  function closeSheet() {
    pendingFocusReturn.current = compact && sheet !== null;
    setSheet(null);
    removeSectionsParam();
  }

  // A deep-linked Section applies after hydration; on a phone open its sheet
  // once so the selection isn't invisible under the map.
  useEffect(() => {
    if (!hydrated) return;
    if (compact && selected && selected !== lastSelectedRef.current) {
      setSheet((current) => current ?? "selected");
    }
    lastSelectedRef.current = selected;
  }, [hydrated, compact, selected]);

  // The Share page links back to the Sections drawer as /?sections=1. Open it
  // once on compact layouts, then drop the param when the sheet closes so it
  // does not reopen.
  useEffect(() => {
    if (!sectionsRequested) {
      sectionsRequestHandled.current = false;
      return;
    }
    if (!hydrated || !compact || selected) return;
    if (sectionsRequestHandled.current) return;
    sectionsRequestHandled.current = true;
    setSearchError(null);
    setSheet("sections");
  }, [hydrated, compact, selected, sectionsRequested]);

  // Move focus into the sheet when it opens and back to the Map tab on close.
  useEffect(() => {
    if (!compact) return;

    if (sheet) {
      // Wait a frame so the sheet's visibility transition has started before
      // moving focus into it.
      const frame = window.requestAnimationFrame(() => {
        const panel = panelRef.current;
        if (!panel) return;
        const target =
          panel.querySelector<HTMLElement>("[data-sheet-autofocus]") ?? panel;
        target.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(frame);
    }

    if (pendingFocusReturn.current) {
      pendingFocusReturn.current = false;
      mapTabRef.current?.focus({ preventScroll: true });
    }
  }, [compact, sheet, panelView]);

  // Leaving the compact layout closes the sheet without stealing focus.
  useEffect(() => {
    if (compact || !sheet) return;
    pendingFocusReturn.current = false;
    const frame = window.requestAnimationFrame(() => {
      setSheet(null);
      removeSectionsParam();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [compact, sheet, removeSectionsParam]);

  // Escape closes the sheet. Backdrop clicks do the same.
  useEffect(() => {
    if (!compact || !sheet) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        pendingFocusReturn.current = true;
        setSheet(null);
        removeSectionsParam();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [compact, sheet, removeSectionsParam]);

  useSectionKeyboard({
    selected,
    onSelect: (section) => selectSection(section, "map"),
  });

  return (
    <>
      <h1 className="sr-only">
        Seat views from every Section at Stadium Bukit Jalil
      </h1>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(stadiumSchema) }}
      />

      <main id="main" className="home-shell">
        <section className="map-pane" aria-label="Seat map">
          <div className="map-toolbar">
            {!(compact && sheet === "sections") && (
              <SearchForm
                id="toolbar-search"
                query={query}
                error={
                  searchError?.source === "toolbar-search"
                    ? searchError.message
                    : null
                }
                onQueryChange={(value) => {
                  setQuery(value);
                  setSearchError(null);
                }}
                onSubmit={() => submitSearch("toolbar-search")}
              />
            )}

            <div className="segment" role="group" aria-label="Filter by Level">
              {LEVELS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className="level-btn"
                  aria-pressed={activeLevel === item.value}
                  onClick={() => setActiveLevel(item.value)}
                >
                  {item.label}
                </button>
              ))}
            </div>

            <span className="coverage-badge" title="Sections with fan photos">
              <strong>{covered}</strong> / <span>{total}</span>{" "}
              <span className="coverage-label">covered</span>
            </span>
          </div>

          <div className="map-stage">
            <SeatPlan
              populated={populated}
              counts={counts}
              selected={selected}
              activeLevel={activeLevel}
              onSelect={(section) => selectSection(section, "map")}
              centerRequest={centerRequest}
            />
          </div>
        </section>

        <aside
          ref={panelRef}
          id="sections-panel"
          className={cn("side-panel", compact && sheet && "is-open")}
          tabIndex={-1}
          aria-label="Sections and photos"
          inert={compact && !sheet ? true : undefined}
          aria-hidden={compact && !sheet ? true : undefined}
        >
          <div className="sheet-handle" aria-hidden="true">
            <span />
          </div>
          <div className="panel-content">
            {panelView === "selected" && selected ? (
              <SelectedPanel
                key={selected}
                section={selected}
                level={sectionLevel(selected)}
                photos={selectedPhotos}
                onBack={() => selectSection(null, "back")}
                onClose={closeSheet}
              />
            ) : (
              <ListPanel
                activeLevel={activeLevel}
                setActiveLevel={setActiveLevel}
                showSearch={compact && sheet === "sections"}
                query={query}
                counts={counts}
                coveredByLevel={coveredByLevel(populated)}
                totalsByLevel={totalsByLevel}
                selected={selected}
                searchError={
                  searchError?.source === "list-search"
                    ? searchError.message
                    : null
                }
                onQueryChange={(value) => {
                  setQuery(value);
                  setSearchError(null);
                }}
                onSubmit={() => submitSearch("list-search")}
                onClear={() => {
                  setQuery("");
                  setSearchError(null);
                }}
                onSelect={(section) => selectSection(section, "list")}
                onClose={closeSheet}
              />
            )}
          </div>
        </aside>

        {compact && sheet && (
          <div
            className="sheet-backdrop is-visible"
            aria-hidden="true"
            onClick={closeSheet}
          />
        )}
      </main>

      <nav className="tabbar" aria-label="App navigation">
        <button
          ref={mapTabRef}
          type="button"
          className={cn("tab", activeTab === "map" && "is-active")}
          aria-pressed={activeTab === "map"}
          onClick={() => {
            if (sheet) closeSheet();
          }}
        >
          <span className="tab-icon" aria-hidden="true">
            <TabIcon name="map" />
          </span>
          <span>Map</span>
        </button>
        <button
          ref={sectionsTabRef}
          type="button"
          className={cn("tab", activeTab === "sections" && "is-active")}
          aria-pressed={activeTab === "sections"}
          aria-expanded={compact ? sheet === "sections" : undefined}
          aria-controls="sections-panel"
          onClick={toggleSectionsSheet}
        >
          <span className="tab-icon" aria-hidden="true">
            <TabIcon name="sections" />
          </span>
          <span>Sections</span>
        </button>
        <Link to="/contribute" className="tab" aria-label="Share a photo">
          <span className="tab-icon" aria-hidden="true">
            <TabIcon name="share" />
          </span>
          <span>Share</span>
        </Link>
      </nav>
    </>
  );

  function submitSearch(source: string) {
    if (!query.trim()) return;
    const found = findSectionByQuery(query, sectionIds);
    if (!found) {
      setSearchError({
        source,
        message: `No section matches “${query.trim()}”. Check the number on your ticket.`,
      });
      return;
    }
    setQuery("");
    setSearchError(null);
    selectSection(found, "search");
  }
}

const totalsByLevel: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
for (const id of sectionIds) totalsByLevel[sectionLevel(id)] += 1;

function coveredByLevel(populated: string[]): Record<number, number> {
  const covered: Record<number, number> = { 1: 0, 2: 0, 3: 0 };
  for (const id of populated) covered[sectionLevel(id)] += 1;
  return covered;
}

function SearchForm({
  id,
  query,
  error,
  panel = false,
  onQueryChange,
  onSubmit,
}: {
  id: string;
  query: string;
  error: string | null;
  panel?: boolean;
  onQueryChange: (value: string) => void;
  onSubmit: () => void;
}) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    onSubmit();
    if (!query.trim()) {
      const input = event.currentTarget.querySelector("input");
      input?.focus();
    }
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    onQueryChange(event.target.value);
  }

  return (
    <form
      className={cn("search-form", panel && "panel-search")}
      role="search"
      onSubmit={handleSubmit}
    >
      <span className="search-icon" aria-hidden="true">
        <HugeiconsIcon icon={Search01Icon} size={16} />
      </span>
      <label className="sr-only" htmlFor={id}>
        Filter or find a section
      </label>
      <input
        id={id}
        type="search"
        value={query}
        placeholder="Filter or find a section"
        title="Filters the Section list as you type. Press Enter or Find to select it and centre the map."
        autoComplete="off"
        spellCheck={false}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={handleChange}
      />
      <button
        type="submit"
        className="search-go"
        aria-label="Find section on map"
      >
        Find
      </button>
      {error && (
        <p className="form-error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

function ListPanel({
  activeLevel,
  setActiveLevel,
  showSearch,
  query,
  counts,
  coveredByLevel: coveredLevels,
  totalsByLevel: totals,
  selected,
  searchError,
  onQueryChange,
  onSubmit,
  onClear,
  onSelect,
  onClose,
}: {
  activeLevel: number;
  setActiveLevel: (level: number) => void;
  showSearch: boolean;
  query: string;
  counts: Record<string, number>;
  coveredByLevel: Record<number, number>;
  totalsByLevel: Record<number, number>;
  selected: string | null;
  searchError: string | null;
  onQueryChange: (value: string) => void;
  onSubmit: () => void;
  onClear: () => void;
  onSelect: (section: string) => void;
  onClose: () => void;
}) {
  const needle = normaliseQuery(query);
  const filtered = orderedSectionIds.filter((id) => {
    const level = sectionLevel(id);
    if (activeLevel !== 0 && level !== activeLevel) return false;
    if (!needle) return true;
    return normaliseQuery(id).includes(needle);
  });

  const groups: Record<number, string[]> = { 1: [], 2: [], 3: [] };
  for (const id of filtered) groups[sectionLevel(id)].push(id);

  const summary =
    filtered.length === orderedSectionIds.length
      ? `${orderedSectionIds.length} sections`
      : `${filtered.length} / ${orderedSectionIds.length}`;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="panel-head">
        <div className="panel-head-row">
          <h2 className="panel-title">Sections</h2>
          <div className="panel-head-actions">
            <span className="panel-summary" aria-hidden="true">
              {summary}
            </span>
            <button
              type="button"
              className="icon-btn sheet-close"
              data-sheet-autofocus
              onClick={onClose}
              aria-label="Close sections list"
            >
              <svg
                viewBox="0 0 16 16"
                width="14"
                height="14"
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
        </div>

        {showSearch && (
          <SearchForm
            id="list-search"
            query={query}
            error={searchError}
            panel
            onQueryChange={onQueryChange}
            onSubmit={onSubmit}
          />
        )}

        <div
          className="segment sheet-levels"
          role="group"
          aria-label="Filter by Level"
        >
          {LEVELS.map((item) => (
            <button
              key={item.value}
              type="button"
              className="level-btn"
              aria-pressed={activeLevel === item.value}
              onClick={() => setActiveLevel(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      <div className="list-scroll">
        {filtered.length === 0 ? (
          <div className="empty-list">
            <p>No sections match “{query.trim()}”.</p>
            <button type="button" className="text-btn" onClick={onClear}>
              Clear search
            </button>
          </div>
        ) : (
          [1, 2, 3].map((level) => {
            const list = groups[level];
            if (list.length === 0) return null;
            const coveredCount = coveredLevels[level] ?? 0;
            const totalCount = totals[level] ?? 0;

            return (
              <section
                key={level}
                className="group"
                aria-labelledby={`list-level-${level}`}
              >
                <h3 className="group-head" id={`list-level-${level}`}>
                  <span>Level {level}</span>
                  <span
                    className="group-count"
                    aria-label={`${coveredCount} of ${totalCount} have photos`}
                  >
                    {coveredCount} / {totalCount}
                  </span>
                </h3>
                <ul className="rows">
                  {list.map((id) => {
                    const count = counts[id] ?? 0;
                    const isSelected = selected === id;
                    return (
                      <li key={id}>
                        <button
                          type="button"
                          className="row"
                          aria-pressed={isSelected}
                          aria-label={`Section ${id}, Level ${sectionLevel(id)}, ${
                            count > 0 ? photoCountText(count) : "no photos yet"
                          }`}
                          onClick={() => onSelect(id)}
                        >
                          <span className="row-id">{id}</span>
                          <span
                            className={cn(
                              "badge",
                              count > 0 ? "badge-count" : "badge-empty",
                            )}
                          >
                            {count > 0 ? photoCountText(count) : "No photos"}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })
        )}
      </div>
    </div>
  );
}

function SelectedPanel({
  section,
  level,
  photos,
  onBack,
  onClose,
}: {
  section: string;
  level: number;
  photos: Contribution[];
  onBack: () => void;
  onClose: () => void;
}) {
  const count = photos.length;
  const [viewing, setViewing] = useState<number | null>(null);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <header className="detail-head">
        <div className="detail-top">
          <button
            type="button"
            className="icon-btn back-btn"
            onClick={onBack}
            aria-label="Back to sections"
            title="Back to sections"
          >
            <svg
              viewBox="0 0 16 16"
              width="15"
              height="15"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M13 8H3M7 4 3 8l4 4" />
            </svg>
          </button>
          <div className="detail-meta">
            <span className="pill">Level {level}</span>
            <span className="pill pill-strong">{photoCountText(count)}</span>
          </div>
          <button
            type="button"
            className="icon-btn sheet-close"
            data-sheet-autofocus
            onClick={onClose}
            aria-label="Close section photos"
          >
            <svg
              viewBox="0 0 16 16"
              width="14"
              height="14"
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
        <h2 className="detail-title">Section {section}</h2>
      </header>

      <div className="selected-body">
        {count > 0 ? (
          <div className="photo-strip">
            {photos.map((photo, index) => (
              <figure
                key={`${photo.submissionId}:${photo.photo}`}
                className="photo-card"
              >
                <button
                  type="button"
                  className="photo-open"
                  onClick={() => setViewing(index)}
                  aria-label={`View photo ${index + 1} of ${count} full size`}
                >
                  <img
                    src={photoUrl(photo.photo)}
                    alt={photoAlt(photo, section)}
                    loading={index === 0 ? "eager" : "lazy"}
                    decoding="async"
                  />
                  <span className="gallery-zoom-hint" aria-hidden="true">
                    <svg
                      viewBox="0 0 16 16"
                      width="15"
                      height="15"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.7"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M9.5 2.5h4v4M13.5 2.5 9 7M6.5 13.5h-4v-4M2.5 13.5 7 9" />
                    </svg>
                  </span>
                </button>
                <figcaption>
                  <PhotoCredit photo={photo} />
                </figcaption>
              </figure>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <span className="empty-icon" aria-hidden="true">
              <svg
                viewBox="0 0 24 24"
                width="21"
                height="21"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
              >
                <path
                  d="M4 8.5h3l1.3-2h7.4l1.3 2h3v10H4z"
                  strokeLinejoin="round"
                />
                <circle cx="12" cy="13.5" r="3.2" />
              </svg>
            </span>
            <h3>No photos for this section yet</h3>
            <p>Be the first to add one.</p>
            <Link
              to={`/contribute?section=${sectionSlug(section)}`}
              className="btn btn-primary"
            >
              Share a photo
            </Link>
          </div>
        )}
      </div>

      <footer className="detail-foot">
        <Link
          to={`/${sectionSlug(section)}`}
          className="btn btn-primary open-btn"
        >
          Open section <span aria-hidden="true">→</span>
        </Link>
      </footer>

      {viewing !== null && (
        <PhotoLightbox
          photos={photos}
          index={Math.min(viewing, photos.length - 1)}
          section={section}
          onIndexChange={setViewing}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

/**
 * Arrow keys browse Sections the way the bowl is laid out: left and right move
 * around the current Level, up and down move between Levels. Typing in a field
 * is never hijacked.
 */
function useSectionKeyboard({
  selected,
  onSelect,
}: {
  selected: string | null;
  onSelect: (section: string) => void;
}) {
  useEffect(() => {
    if (!selected) return;

    const current = selected;

    function onKeyDown(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      const typing =
        target !== null &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (typing) return;

      if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
        event.preventDefault();
        const { left, right } = sectionNeighbours(current, sectionIds);
        onSelect(event.key === "ArrowLeft" ? left : right);
        return;
      }

      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const moved = sectionLevelShift(
          current,
          sectionIds,
          event.key === "ArrowUp" ? -1 : 1,
        );

        if (moved) {
          event.preventDefault();
          onSelect(moved);
        }
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [selected, onSelect]);
}
