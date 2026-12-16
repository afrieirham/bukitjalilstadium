import { ArrowLeft01Icon, ArrowRight01Icon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { Link } from "react-router";

import { SectionGallery } from "~/components/widget/section-gallery";
import { sections } from "~/components/widget/seat-plan-data";
import { contributions } from "~/data/contributions";
import { sectionPhotos, sectionSlug } from "~/lib/contributions";
import { sectionLevel, sectionNeighbours } from "~/lib/sections";
import { SITE_NAME, SITE_URL, photoUrl } from "~/lib/site";
import { cn } from "~/lib/utils";

import type { Route } from "./+types/section";

const sectionIds = sections.map((section) => section.id);

export function loader({ params }: Route.LoaderArgs) {
  const section = sectionIds.find((id) => sectionSlug(id) === params.slug);

  if (!section) throw new Response("Not Found", { status: 404 });

  return {
    section,
    photos: sectionPhotos(contributions, section),
    ...sectionNeighbours(section, sectionIds),
  };
}

export function meta({ loaderData }: Route.MetaArgs) {
  if (!loaderData) return [{ title: `Section not found | ${SITE_NAME}` }];

  const title = sectionTitle(loaderData.section);
  const description = sectionDescription(loaderData.section);
  const photo = loaderData.photos[0];

  return [
    { title: `${title}, Stadium Bukit Jalil (TM Stadium Nasional)` },
    { name: "description", content: description },
    {
      tagName: "link",
      rel: "canonical",
      href: `${SITE_URL}/${sectionSlug(loaderData.section)}`,
    },
    { property: "og:type", content: "article" },
    { property: "og:site_name", content: SITE_NAME },
    {
      property: "og:title",
      content: `${title}, Stadium Bukit Jalil (TM Stadium Nasional)`,
    },
    { property: "og:description", content: description },
    {
      property: "og:image",
      content: photo ? photoUrl(photo.photo) : `${SITE_URL}/og.png`,
    },
    { name: "twitter:card", content: "summary_large_image" },
  ];
}

function photoCountText(count: number): string {
  return `${count} photo${count === 1 ? "" : "s"}`;
}

export default function Section({ loaderData }: Route.ComponentProps) {
  const { section, photos, left, right } = loaderData;
  const title = sectionTitle(section);
  const description = sectionDescription(section);
  const contributeHref = `/contribute?section=${sectionSlug(section)}`;
  const leftCount = sectionPhotos(contributions, left).length;
  const rightCount = sectionPhotos(contributions, right).length;

  return (
    <main id="main" className="section-page">
      <header className="section-title-row">
        <Link
          to="/"
          className="back-pill"
          aria-label="Back to seat map"
        >
          <HugeiconsIcon icon={ArrowLeft01Icon} size={14} aria-hidden />
          Map
        </Link>
        <h1>Section {section}</h1>
        <div className="detail-meta">
          <span className="pill">Level {sectionLevel(section)}</span>
          <span className="pill pill-strong">
            {photoCountText(photos.length)}
          </span>
        </div>
      </header>
      <p className="sr-only">{description}</p>

      <nav className="neighbours" aria-label="Nearby sections">
        <NeighbourLink
          slug={sectionSlug(left)}
          section={left}
          count={leftCount}
          side="left"
        />
        <NeighbourLink
          slug={sectionSlug(right)}
          section={right}
          count={rightCount}
          side="right"
        />
      </nav>

      <SectionGallery key={section} section={section} photos={photos} />

      {photos.length > 0 && (
        <div className="section-share-row">
          <Link to={contributeHref} className="text-btn">
            Got a better photo? Share a photo
          </Link>
        </div>
      )}

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify({
            "@context": "https://schema.org",
            "@type": "BreadcrumbList",
            itemListElement: [
              {
                "@type": "ListItem",
                position: 1,
                name: `${SITE_NAME} — Stadium Bukit Jalil seating view`,
                item: SITE_URL,
              },
              {
                "@type": "ListItem",
                position: 2,
                name: title,
                item: `${SITE_URL}/${sectionSlug(section)}`,
              },
            ],
          }),
        }}
      />
    </main>
  );
}

function NeighbourLink({
  slug,
  section,
  count,
  side,
}: {
  slug: string;
  section: string;
  count: number;
  side: "left" | "right";
}) {
  const isRight = side === "right";
  const meta = `Level ${sectionLevel(section)} · ${photoCountText(count)}`;

  return (
    <Link
      to={`/${slug}`}
      rel={isRight ? "prev" : "next"}
      className={cn("neighbour", isRight && "neighbour-right")}
      aria-label={`${isRight ? "Next" : "Previous"} section ${section}, ${meta}`}
    >
      <span className="neighbour-dir">
        {!isRight && (
          <HugeiconsIcon
            icon={ArrowLeft01Icon}
            size={12}
            aria-hidden
            className="inline"
          />
        )}
        {isRight ? "Next" : "Previous"}
        {isRight && (
          <HugeiconsIcon
            icon={ArrowRight01Icon}
            size={12}
            aria-hidden
            className="inline"
          />
        )}
      </span>
      <strong>Section {section}</strong>
      <span className="neighbour-meta">{meta}</span>
    </Link>
  );
}

function sectionTitle(section: string): string {
  return `Section ${section} (Level ${sectionLevel(section)})`;
}

function sectionDescription(section: string): string {
  return `View of the field from section ${section} (Level ${sectionLevel(
    section,
  )}) at Stadium Bukit Jalil (TM Stadium Nasional), Kuala Lumpur. See what the pitch and stage look like from this seat before you buy.`;
}
