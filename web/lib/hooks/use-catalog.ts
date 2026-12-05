"use client";

import { useQuery } from "@tanstack/react-query";

import { getCatalog } from "@/lib/api/catalog";
import type { BracketConfig, Catalog, CatalogOption, SportDef, StandingsContext } from "@/types/api";

const EMPTY: Catalog = {
  sports: [],
  tournament_formats: [],
  tiebreakers: [],
  draw_methods: [],
  knockout_rounds: [],
  sponsor_tiers: [],
};

const label = (options: CatalogOption[], key: string | null | undefined) =>
  options.find((o) => o.key === key)?.label ?? key ?? "";

/**
 * The admin-managed vocabulary — sports, formats, tiebreakers, draw methods,
 * knockout rounds, sponsor tiers — with helpers to turn a stored key into
 * something a person can read.
 *
 * It only changes when a super admin edits it, so it's fetched once and kept.
 */
export function useCatalog() {
  const query = useQuery({
    queryKey: ["catalog"],
    queryFn: getCatalog,
    staleTime: Infinity,
    gcTime: Infinity,
  });

  const catalog = query.data ?? EMPTY;

  const sport = (slug: string | null | undefined): SportDef | undefined =>
    catalog.sports.find((s) => s.slug === slug);

  return {
    ...catalog,
    isLoading: query.isLoading,

    sport,
    sportLabel: (slug: string | null | undefined) => sport(slug)?.name ?? slug ?? "",
    sportColor: (slug: string | null | undefined) => sport(slug)?.color ?? "var(--brand-600)",
    sportDuration: (slug: string | null | undefined) => sport(slug)?.default_match_minutes ?? 60,

    /** The positions a roster of this sport may pick from. Empty = none defined. */
    positionsFor: (slug: string | null | undefined) => sport(slug)?.positions ?? [],

    /**
     * A stored position key as a person reads it. Falls back to the key so a
     * roster never renders blank while the catalog is still loading.
     */
    positionLabel: (slug: string | null | undefined, key: string | null | undefined) =>
      sport(slug)?.positions.find((p) => p.key === key)?.label ?? key ?? "",

    /** The roles a team official of this sport may hold. Empty = none defined. */
    officialRolesFor: (slug: string | null | undefined) => sport(slug)?.official_roles ?? [],

    /** A stored official role key as a person reads it — same fallback as positions. */
    officialRoleLabel: (slug: string | null | undefined, key: string | null | undefined) =>
      sport(slug)?.official_roles?.find((r) => r.key === key)?.label ?? key ?? "",

    formatLabel: (key: string | null | undefined) => label(catalog.tournament_formats, key),

    /**
     * A format's own default bracket_config (e.g. Swiss's buchholz-first
     * tiebreaker order), mirrors Catalog::formatDefaults() on the API. `{}`
     * when the format has none, same as a league or hybrid — those rank on
     * catalog order with no preset of their own.
     */
    formatDefaults: (key: string | null | undefined): Partial<BracketConfig> =>
      (catalog.tournament_formats.find((f) => f.key === key)?.meta?.defaults as
        | Partial<BracketConfig>
        | undefined) ?? {},
    tiebreakerLabel: (key: string | null | undefined) => label(catalog.tiebreakers, key),

    /**
     * The tiebreakers that make sense for a standings shape, in catalog order —
     * which is also their default priority. A row without `applies_to` fits
     * every shape (head to head, undian); the rest belong to one sport family,
     * so a badminton event is never offered "Selisih Gol".
     *
     * Mirrors Catalog::tiebreakerKeys() on the API.
     */
    tiebreakersFor: (context: StandingsContext): CatalogOption[] =>
      catalog.tiebreakers.filter((t) => {
        const scope = t.meta?.applies_to;
        return !Array.isArray(scope) || scope.length === 0 || scope.includes(context);
      }),

    drawMethodLabel: (key: string | null | undefined) => label(catalog.draw_methods, key),
    roundLabel: (key: string | null | undefined) => label(catalog.knockout_rounds, key),
    sponsorTierLabel: (key: string | null | undefined) => label(catalog.sponsor_tiers, key),

    /** Teams held by a knockout entry round (round_of_16 → 16). */
    roundSize: (key: string | null | undefined) =>
      Number(catalog.knockout_rounds.find((r) => r.key === key)?.meta?.size ?? 0),

    /** Round name for a bracket of `size` teams — e.g. 8 → "Perempat Final". */
    roundLabelForSize: (size: number) =>
      catalog.knockout_rounds.find((r) => Number(r.meta?.size) === size)?.label ?? `${size} Besar`,
  };
}
