"use client";

import Link from "next/link";
import { useSiteSettings } from "@/lib/hooks/use-site-settings";
import { LogoMark } from "@/components/landing/icons";

/**
 * The platform wordmark — the one place that knows what the logo looks like.
 *
 * The markup used to be copy-pasted into the landing nav and footer as well.
 * Teaching three copies to load an uploaded logo would have been three chances
 * to drift, so they render this instead.
 *
 * The uploaded logo is optional, and the built-in mark is not a placeholder for
 * it: this renders in the dashboard sidebar before any query has resolved, and
 * a logo that blinks in from empty is worse than one that was always there.
 *
 * Shares `useSiteSettings()` with the footer, so rendering it on several
 * surfaces at once costs one request, not several — and one cache window,
 * rather than one per caller.
 */
export function Logo({
  href = "/",
  className,
  style,
  ariaLabel,
  compact,
}: {
  href?: string;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  /**
   * Mark only, no wordmark — for the collapsed sidebar rail, which has no
   * room for the text. Prefers the uploaded favicon over the full logo: a
   * favicon is already drawn to read as a standalone square mark at a small
   * size, while the full logo is a wordmark lockup that just shrinks (and
   * blurs) when cropped to its left edge. Falls back to the uploaded logo,
   * then to the built-in mark — same chain the dashboard favicon itself
   * uses in `generateMetadata` (see app/layout.tsx).
   */
  compact?: boolean;
}) {
  const { data } = useSiteSettings();

  const logo = data?.logo_url;
  const mark = compact ? data?.favicon_url ?? logo : logo;

  return (
    <Link
      href={href}
      className={className ?? "logo"}
      style={style}
      aria-label={ariaLabel ?? (compact ? "flo-event" : undefined)}
    >
      {mark ? (
        /* eslint-disable-next-line @next/next/no-img-element -- uploaded to R2
           or the local disk, so the host is not known at build time. */
        <img
          src={mark}
          alt="flo-event"
          className={compact ? "logo-image-compact" : "logo-image"}
        />
      ) : compact ? (
        <span className="logo-mark logo-mark-compact">
          <LogoMark />
        </span>
      ) : (
        <>
          <span className="logo-mark">
            <LogoMark />
          </span>
          flo<span>-event</span>
        </>
      )}
    </Link>
  );
}
