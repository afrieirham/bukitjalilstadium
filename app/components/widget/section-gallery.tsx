import { useState } from "react";

import { Link } from "react-router";

import { sectionSlug, type Contribution } from "~/lib/contributions";
import { photoUrl } from "~/lib/site";

import { photoAlt, PhotoCredit } from "./photo-credit";
import { PhotoLightbox } from "./photo-lightbox";

/**
 * A Section's photos at the size they deserve: one main frame and a thumbnail
 * strip of every photo for that Section. Every contribution is shown; nothing
 * is cropped into a uniform tile grid.
 */
export function SectionGallery({
  section,
  photos,
}: {
  section: string;
  photos: Contribution[];
}) {
  const [chosen, setChosen] = useState(0);
  const [viewing, setViewing] = useState<number | null>(null);

  if (photos.length === 0) {
    return <SectionGalleryEmpty section={section} />;
  }

  const activeIndex = Math.min(chosen, photos.length - 1);
  const photo = photos[activeIndex];

  return (
    <div className="detail-card gallery-card">
      <figure className="gallery">
        <button
          type="button"
          className="gallery-open"
          onClick={() => setViewing(activeIndex)}
          aria-label={`View photo ${activeIndex + 1} of ${photos.length} full size`}
        >
          <img
            className="gallery-main"
            src={photoUrl(photo.photo)}
            alt={photoAlt(photo, section)}
            decoding="async"
          />
          <span className="gallery-zoom-hint" aria-hidden="true">
            <ExpandIcon />
          </span>
        </button>
        <figcaption className="gallery-cap">
          <PhotoCredit photo={photo} />
        </figcaption>

        {photos.length > 1 && (
          <div className="thumb-row">
            <div
              className="thumb-strip"
              role="group"
              aria-label={`Photos of Section ${section}`}
            >
              {photos.map((item, index) => (
                <button
                  key={`${item.submissionId}:${item.photo}`}
                  type="button"
                  className="thumb"
                  aria-label={`Photo ${index + 1} of ${photos.length}`}
                  aria-current={index === activeIndex ? "true" : undefined}
                  onClick={() => setChosen(index)}
                >
                  <img
                    src={photoUrl(item.photo)}
                    alt=""
                    loading="lazy"
                    decoding="async"
                  />
                </button>
              ))}
            </div>
            <span className="gallery-count">
              {activeIndex + 1} / {photos.length}
            </span>
          </div>
        )}
      </figure>

      {viewing !== null && (
        <PhotoLightbox
          photos={photos}
          index={Math.min(viewing, photos.length - 1)}
          section={section}
          onIndexChange={(next) => {
            setChosen(next);
            setViewing(next);
          }}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

function ExpandIcon() {
  return (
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
  );
}

function SectionGalleryEmpty({ section }: { section: string }) {
  return (
    <div className="detail-card section-empty">
      <span className="empty-icon" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width="21"
          height="21"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
        >
          <path d="M4 8.5h3l1.3-2h7.4l1.3 2h3v10H4z" strokeLinejoin="round" />
          <circle cx="12" cy="13.5" r="3.2" />
        </svg>
      </span>
      <h2>No photos for this section yet</h2>
      <p>Be the first to add one.</p>
      <Link
        to={`/contribute?section=${sectionSlug(section)}`}
        className="btn btn-primary"
      >
        Share a photo
      </Link>
    </div>
  );
}
