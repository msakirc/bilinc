import { parseAttribution } from "@/lib/attribution";

interface PhotoAttributionProps {
  /** The `listing_photos.attribution` string; null/absent for user/owner photos. */
  attribution?: string | null;
  className?: string;
}

// Small credit label over/under a storefront photo. CC-BY-SA (Panoramax/Commons)
// is a MANDATORY-attribution license, so this must stay visible — it is NOT
// optional chrome. Renders author + a linked license deed + a linked source page
// when the credit parses; otherwise the raw string as plain text (still a valid,
// visible credit). Renders nothing when there is no attribution.
export function PhotoAttribution({ attribution, className = "" }: PhotoAttributionProps) {
  const p = parseAttribution(attribution);
  if (!p) return null;

  const linkClass = "underline decoration-dotted underline-offset-2 hover:text-white";
  const ext = { target: "_blank", rel: "noopener noreferrer nofollow" as const };
  const sep = <span aria-hidden className="opacity-50">·</span>;

  const licensed = p.license && p.license.url;
  const sourced = p.source && p.source.label && p.source.url;
  const structured = p.license || (p.source && p.source.label);

  return (
    <figcaption
      className={
        "pointer-events-auto inline-flex flex-wrap items-center gap-1.5 rounded-md " +
        "bg-black/55 px-2 py-1 text-[11px] leading-tight text-white/90 " +
        className
      }
    >
      {structured ? (
        <>
          {p.author && <span>{p.author}</span>}
          {p.license && (
            <>
              {p.author && sep}
              {licensed ? (
                <a href={p.license.url!} className={linkClass} {...ext}>
                  {p.license.label}
                </a>
              ) : (
                <span>{p.license.label}</span>
              )}
            </>
          )}
          {p.source && p.source.label && (
            <>
              {sep}
              {sourced ? (
                <a href={p.source.url!} className={linkClass} {...ext}>
                  {p.source.label}
                </a>
              ) : (
                <span>{p.source.label}</span>
              )}
            </>
          )}
        </>
      ) : (
        <span>{p.raw}</span>
      )}
    </figcaption>
  );
}
