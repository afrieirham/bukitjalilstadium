# DESIGN.md

The visual system for this site. It describes what is built, not what is hoped
for; where it and the code disagree, the code is wrong. Product truth lives in
`PRODUCT.md`, the domain vocabulary in `CONTEXT.md`, and the decisions behind the
architecture in `docs/adr/`.

## The world: Concourse

The site is a map-first seating app. A compact app bar and a dominant
interactive seat plan put the stadium first; photos, contributor credits and
the plain Section list answer the seat question beside it on desktop and in a
bottom sheet on a phone. It keeps the venue's signage yellow as the one accent,
but sits it on calm white/zinc surfaces by default with a persisted dark mode
for night use.

Light is the default ground: clean surfaces, soft cards, generous spacing and a
sparing signal-yellow accent on active and primary states. Dark returns to the
stadium's black/ink ground while keeping the same yellow accent, never a second
accent. The theme is a preference stored in `localStorage` under `bjs-theme`
and applied before first paint by an inline head script, so there is no flash
on reload.

## Colour

One accent, high chroma, on light or dark grounds. Roles, not vibes:

Light (default):

| Token | Value | Role |
| --- | --- | --- |
| `--background` | `#f4f4f6` | Page ground |
| `--foreground` | `#18181b` | Primary ink |
| `--card` | `#ffffff` | Raised surfaces, map stage, panels |
| `--muted` | `#f7f7f9` | Recessed controls and list badges |
| `--muted-foreground` | `#6b6b76` | Secondary text, labels |
| `--border` | `#e7e7ec` | Structural hairlines |
| `--input` | `#d4d4dc` | Control boundaries |
| `--primary` | `#ffd400` | The one accent: active controls, primary actions, coverage dots |
| `--primary-foreground` | `#18181b` | Text on yellow |
| `--accent-soft` | `#fff5c2` | Active nav/row pills and selected list rows |
| `--focus` | `#a16207` | Keyboard focus ring on light surfaces (contrast-safe) |
| `--destructive` | `#c23333` | Errors |

Dark (`:root[data-theme="dark"]`):

| Token | Value | Role |
| --- | --- | --- |
| `--background` | `#101012` | Page ground |
| `--foreground` | `#f4f4f5` | Primary ink |
| `--card` | `#18181b` | Raised surfaces |
| `--muted` | `#212126` | Recessed controls and badges |
| `--muted-foreground` | `#a1a1aa` | Secondary text, labels |
| `--border` | `#2d2d35` | Structural hairlines |
| `--input` | `#3f3f48` | Control boundaries |
| `--primary` | `#ffd400` | The same one accent |
| `--accent-soft` | `#3b3200` | Active nav/row pills |
| `--focus` | `#ffd400` | Keyboard focus ring on dark surfaces |
| `--destructive` | `#ff8a8a` | Errors |

On the seat plan, colour carries state without a legend:

- **Photographed** Sections are a pale yellow fill with an ochre border in light
  (gold fill with yellow border in dark).
- The **selected** Section is solid ink in light (`#18181b`, white text) or
  solid white in dark (`#ffffff`, ink text), so it can never be mistaken for a
  photographed one.
- Polygon outlines are intentionally fine so small Sections don't get swamped:
  `1.25px` default, `2.25px` selected, `1.75px` hover and `3.75px` keyboard
  focus (non-scaling strokes, so they stay crisp at every zoom).
- **No-photo** Sections stay hollow (white/ink ground with a grey border).
- The active Level filter dims other Levels' shapes to 18% opacity; the
  selected Section never dims.

Yellow never means "success" and green never appears; the only semantic colour
is the accent, and it always means "this is actionable or chosen".

## Type

One family, Inter Variable, self-hosted through `@fontsource-variable/inter`.
Signage character comes from treatment rather than a novelty face: tight
tracking (`-0.02em` to `-0.03em`) on headings, plain sentence-case UI labels,
and tabular numerals everywhere a number can change (coverage, counts, Section
numbers, dates, photo indices) so nothing reflows as data updates. Functional
micro-labels sit at a `10.5px`–`11.5px` floor; body copy is held to
`max-w-prose` on prose pages. Seat-plan Section numbers are deliberately quiet
inside their polygons: smaller sizes for three-, four- and six-character ids,
weight `580` desktop and `550` on compact screens, and a `0.9` size scale below
`1024px`, while staying legible at fit and while zoomed. No gradient text;
emphasis is weight and size.

## Chrome and composition

**App bar.** Every page shares one compact top bar: the stadium logo, "Seat
views / Bukit Jalil Stadium", three top-level links (Seat map, Contribute,
Contributors) on desktop/tablet, and the sun/moon theme toggle at the right.
Below `1024px` the top nav collapses and the home exposes the same destinations
through its bottom tab bar (Map, Sections, Share → `/contribute`) and the
Contributors link in the Sections sheet.

**Home, map-first.** The home fills `100dvh` between chrome and its mobile tab
bar; internal areas scroll, not the page.

- **Toolbar** above the plan: the single search field (placeholder
  "Filter or find a section") with inline unmatched-Section error, an
  All / Level 1 / Level 2 / Level 3 segmented filter, and the
  `60 / 103 covered` coverage badge. Typing filters the Section list live;
  Enter or "Find" selects the Section and centres it on the plan. There is no
  second search field in the desktop panel. On mobile the Sections sheet takes
  over this same field while open, so only one search control is ever present.
- **Map stage**: the full real geometry from `seat-plan-data.ts`, fitted whole
  at rest with the roof ring, pitch standing area, gate labels and LRT label.
  A legend (Photos / No photos / Selected) sits bottom-left; zoom `+`, `−` and
  reset/fit buttons (44px targets) sit bottom-right. Hover or keyboard focus
  shows a tooltip naming the Section, Level and photo count.
- **Desktop (`≥1024px`)**: the plan takes the main column; a ~360px contextual
  panel sits on the right. In list mode it is the Section list grouped by Level
  with covered/total counts and photo-count badges, filtered by the toolbar
  search. In selected mode
  it shows the Section header (title, Level and photo-count pills), every photo
  for that Section stacked with contributor credit links, a back button to the
  list, and an "Open section" primary button. Selection lives in
  `?section=<slug>` with the same push/replace history semantics as before.
- **Mobile (`<1024px`)**: the plan stays the main surface. Selecting a Section
  opens a bottom sheet above the tab bar with a handle, title, horizontal strip
  of all its photos, credits, "Open section" and a close X. The Sections tab
  opens the list sheet with search, its own Level filter and the Contributors
  link. Sheets trap focus while open, move focus into the sheet, return it to
  the Map tab on close, and close on Escape, backdrop tap or the X button.
  Safe-area insets are respected on the bar, tab bar and sheet.

**Seat plan zoom and pinch.** The plan uses a transform-based view
(`translate + scale`) with scale clamped from fit (`1×`) to `4×`. Two-finger
pinch zooms around the focal point and follows midpoint drift; one-finger or
mouse drag pans when zoomed; double-tap/double-click toggles zoom in/out at the
tap point; Ctrl/Meta + wheel (trackpad pinch) zooms around the cursor. Pan is
clamped so the bowl can never be lost. Tap selects only when the gesture stayed
inside a small movement threshold, so panning or pinching never selects by
accident. Selecting through the list or search auto-centres the Section on the
plan (and zooms in on compact screens); selecting from the map leaves the view
where the fan put it. The zoom math lives in `app/lib/zoom.ts` with Node tests.

**Section page.** A centered reading column (820px): a "← Map" back pill, the
Section title with Level and photo-count pills, a large 4:3 main photo with the
same credit (caption, contributor name/link, date, row, seat), a thumbnail
strip of every photo when there is more than one (marked with `aria-current`),
a "Share a photo" link, and previous/next neighbour cards that preserve the
existing `sectionNeighbours` left/right links. A Section with no photos gets a
compact empty card and a prefilled "Share a photo" CTA.

**Other pages.** Contribute, Contributors and 404 share the same app bar,
tokens and page gutters. Contribute remains a single-column form with the same
upload, Turnstile and API behaviour; Contributors remains a ruled credited
list in a soft card; 404 uses the same page rhythm.

## Surfaces, rules and motion

- **Elevation is declared once** via tokens: hairline borders on panels/cards,
  with soft shadows only on floating layers (sheet, tooltip, map legend and
  map controls, small pills). Radius steps from 8–12px on controls to 16px on
  cards and 20px on the mobile sheet. Pills are reserved for controls, badges
  and the back pill.
- **Cards are earned**, never the page structure: the Section list and
  contributor list are ruled rows; the map is a plain stage; the gallery is one
  soft detail card.
- **Photos are never filtered.** No grayscale, duotone, or blend mode touches
  an image, anywhere in the app.
- **New photos are watermarked once, at publish.** Every Contribution merged
  after ADR 0005 carries a `BUKITJALILSTADIUM.COM` wordmark tiled diagonally in
  `--primary` at 10% opacity. It is the one thing ever drawn onto a photo, and
  it is a composite, not a filter — nothing is grayscale, duotone, or blended.
  Legacy photos keep the predecessor's centred mark and are not retouched.
- No gradient text, glass/blur ornament, coloured side borders, hard offset
  shadows, or texture gradients.
- Motion is short colour/background transitions plus the sheet slide
  (`280ms cubic-bezier(0.16, 1, 0.3, 1)`) and the map's 200ms transform ease
  for button/reset/reselect transitions (disabled while dragging/pinching).
  `prefers-reduced-motion` disables transitions and animations.

## Interaction, focus and states

- **Selecting a Section** happens through the bowl, the ruled/sheet list, the
  search fields, the "Open section" link, or keyboard arrow keys (left/right
  around the current Level, up/down between Levels; typing in a field is never
  hijacked). Selecting from map/list/search updates the panel immediately
  without a page jump.
- **Focus rings**: controls use `:focus-visible` with the `--focus` token.
  Seat shapes never show a system square outline: `.seat-shape:focus` is
  `outline: none`, tap highlight is transparent, and pointer clicks do not
  programmatically focus the SVG shape. Keyboard focus (`:focus-visible`) draws
  an accent stroke that follows the polygon itself (4.5px `--focus`) instead of
  a rounded box. Tapping a shape shows only the black/white selected state.
- **States**: hover (rows, nodes, shapes, controls respond with surface/accent
  changes), focus, disabled (zoom limits, reset at fit, submit while sending),
  loading (upload progress), error (search fields turn `--destructive` and name
  the problem), and empty (no search matches, no photos for a Section, no
  contributors yet).

## Browser surfaces

The parts nobody draws still belong to the world: `color-scheme` follows the
active theme (light default, dark on toggle), `caret-color` and a tinted
`::selection` use the palette, scrollbars are themed and thin, and tabular
numerals are set on `body`.

## Invariants

- UX, copy, semantics, URLs, metadata, canonical links, JSON-LD, slashless
  static prerendering and the contribute/upload/API behaviour are unchanged by
  this refresh (see ADR 0001, ADR 0004). The look changed; the product did not.
- One accent, one family, photos unfiltered, light default with a persisted
  dark theme and a visible toggle. A change that needs a second accent, a
  novelty face, or a photo filter is a different world, not this one.
- Data (`new/data` and `new/app/data`), `functions/`, `wrangler.jsonc` and
  workflows stay untouched by visual work.

## Provenance

`public/logo.png`, `public/og.png`, and `public/favicon.ico` are the existing
brand rasters and were not regenerated; the logo is the axonometric stadium
illustration and is carried forward unchanged. All seat photographs are
contributor-supplied, from `https://storage.bukitjalilstadium.com`: the legacy
photos are shown as-is with their predecessor mark, and new ones carry the
publish-time tile watermark (ADR 0005). There are no generated or stock images
in the design.

## Open questions

- `PRODUCT.md` says 104 Sections; the seat plan and sitemap hold 103. The home
  shows the real plan count (103); the documentation counts should still be
  reconciled.
