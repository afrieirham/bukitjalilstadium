import type { Contribution } from "~/lib/contributions";
import { isHttpUrl } from "~/lib/site";

export function photoAlt(photo: Contribution, section: string): string {
  return photo.caption ?? `View from Section ${section}`;
}

/**
 * The contributor credit under a photo, drawn from the Contribution record:
 * optional caption, the credited fan and link, then date/row/seat details.
 */
export function PhotoCredit({ photo }: { photo: Contribution }) {
  const contributor = photo.contributor;
  const contributorHref =
    contributor?.href && isHttpUrl(contributor.href) ? contributor.href : null;
  const details = [
    photo.date,
    photo.row ? `Row ${photo.row}` : null,
    photo.seat ? `Seat ${photo.seat}` : null,
  ].filter(Boolean);

  return (
    <>
      {photo.caption && <span className="credit-cap">{photo.caption}</span>}
      <span className="credit-by">
        {contributor?.name ? (
          <>
            By{" "}
            {contributorHref ? (
              <a
                className="credit-link"
                href={contributorHref}
                target="_blank"
                rel="noopener noreferrer"
              >
                {contributor.name}
              </a>
            ) : (
              contributor.name
            )}
          </>
        ) : (
          "Shared by a fan"
        )}
      </span>
      {details.length > 0 && (
        <span className="credit-meta">{details.join(" · ")}</span>
      )}
    </>
  );
}
