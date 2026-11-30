"use client";

import { useEffect } from "react";
import { useQuery } from "@tanstack/react-query";
import { MapPin, Monitor, Radio, StickyNote, UserCog, X } from "lucide-react";

import { getPublicMatchStats } from "@/lib/api/matches";
import {
  crestGradient,
  matchNumberLabel,
  matchWinnerId,
  sideLabel,
  wentToPenalties,
} from "@/lib/bracket";
import { fullDateLabel, timeOf, tzLabel } from "@/lib/match-dates";
import { statIcon } from "@/lib/stat-icons";
import { useCatalog } from "@/lib/hooks/use-catalog";
import { useEventBase } from "@/lib/event-base";
import { useEventTimezone } from "./event-timezone";
import { PublicStatusBadge } from "./public-status-badge";
import { TeamTags } from "./team-tags";
import { cn } from "@/lib/utils";
import { rubberLineup, setsText } from "@/lib/scoring";
import { watchLabel } from "@/lib/stream";
import type {
  Match,
  MatchRubber,
  PublicMatchStatTeam,
  SportDef,
  StatColumn,
} from "@/types/api";

/**
 * Read-only detail of one fixture: the scoreline, then who did what. The stats
 * are aggregate counts per player — the data carries no minute of the event, so
 * this is "Budi — 2 gol", never a timeline.
 *
 * Mounted conditionally by the parent (no `open` prop), like TeamRosterDialog.
 */
export function MatchDetailDialog({
  match,
  orgSlug,
  eventSlug,
  categoryLabel,
  phase,
  playerStats,
  sport,
  onClose,
}: {
  match: Match;
  orgSlug: string;
  eventSlug: string;
  /** Shown when the fixture was opened from the combined "Semua" list. */
  categoryLabel?: string;
  /** Whether this sport publishes player stats at all — see showsPlayerStats. */
  playerStats: boolean;
  /**
   * The sport, for naming a bench role. Required rather than optional, the
   * reason already written for `PublicMatchCard`: a default would let a caller
   * that forgot it render every coach as "Ofisial", which looks identical to a
   * sport that genuinely defines no roles.
   */
  sport: SportDef | null;
  /** Phase in words, resolved by the caller — see PublicMatchCard. */
  phase: string;
  onClose: () => void;
}) {
  const tz = useEventTimezone();
  const { base } = useEventBase();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [onClose]);

  const query = useQuery({
    queryKey: ["public-match-stats", orgSlug, eventSlug, match.id],
    queryFn: () => getPublicMatchStats(orgSlug, eventSlug, match.id),
    retry: false,
    enabled: playerStats,
  });

  const done = match.status === "finished" && match.home_score !== null && match.away_score !== null;
  const live = match.status === "ongoing";
  const winner = done ? matchWinnerId(match) : null;
  const time = timeOf(match.scheduled_at, tz);
  const columns = query.data?.columns ?? [];
  const sides = [query.data?.home_team, query.data?.away_team].filter(Boolean) as PublicMatchStatTeam[];
  // The bench counts: a fixture whose only incident was the coach sent off has
  // stats to show, and "belum tersedia" over a red card is a lie.
  const hasStats = sides.some((s) => s.players.length > 0 || (s.officials ?? []).length > 0);
  const hasRubbers = !!match.rubbers?.length;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Detail ${sideLabel(match, "home")} vs ${sideLabel(match, "away")}`}
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-6"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-border bg-[var(--surface)] shadow-xl sm:rounded-2xl"
      >
        <div className="flex items-start gap-3 border-b border-border p-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs" style={{ color: "var(--text-muted)" }}>
              {categoryLabel && <span className="pill">{categoryLabel}</span>}
              {/* The handle the rest of the card hangs off: a tie whose teams
                  are two results away is still "P12" on the programme. */}
              {matchNumberLabel(match) && (
                <span className="font-mono">{matchNumberLabel(match)}</span>
              )}
              <span>{phase}</span>
              <PublicStatusBadge status={match.status} />
            </div>
            <h3 className="mt-1 text-base font-bold">
              {sideLabel(match, "home")} vs {sideLabel(match, "away")}
            </h3>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-xs" style={{ color: "var(--text-muted)" }}>
              <span>
                {fullDateLabel(match.scheduled_at, tz)}
                {time && ` · ${time} ${tzLabel(tz)}`}
              </span>
              {match.venue && (
                <span className="inline-flex items-center gap-1">
                  <MapPin className="h-3.5 w-3.5" />
                  {match.venue}
                </span>
              )}
            </div>
            {/* A line of its own, not another chip in the row above: a note runs
                a sentence long, and inside that wrapping row it would push the
                date and the venue onto lines of their own. */}
            {match.notes && (
              <p
                className="mt-1 flex items-start gap-1.5 text-xs"
                style={{ color: "var(--text-muted)" }}
              >
                <StickyNote className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="min-w-0">{match.notes}</span>
              </p>
            )}
            {/* The real control, and the only one: the card that opens this is
                a `<button>`, so it can only carry a mark — this is where the
                link can actually be a link.

                The platform is deliberately not named (see lib/stream.ts): an
                organizer may stream anywhere, so "Tonton di YouTube" would
                promise a destination the href need not have.

                `noopener noreferrer` with `_blank`, as every outbound link
                here: the href is typed by an organizer, and the opened page
                must not reach back into `window.opener`. */}
            {match.stream_url && (
              <a
                href={match.stream_url}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-white transition-opacity hover:opacity-90"
                style={{ background: "var(--brand-600)" }}
              >
                <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {watchLabel()}
              </a>
            )}
          </div>
          <button
            onClick={onClose}
            aria-label="Tutup"
            className="rounded-full p-1.5 text-muted-foreground transition-colors hover:bg-[var(--surface-2)] hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scoreline */}
        <div className="flex items-center gap-3 border-b border-border p-4">
          <TeamLine
            name={sideLabel(match, "home")}
            logoUrl={match.home_team?.logo_url}
            tags={match.home_team?.tags}
            dimmed={!!winner && winner !== match.home_team_id}
          />
          <div className="shrink-0 text-center">
            <div
              className="text-2xl font-extrabold tabular-nums"
              style={{ fontFamily: "var(--font-display)" }}
            >
              {done ? `${match.home_score} – ${match.away_score}` : "vs"}
            </div>
            {wentToPenalties(match) && (
              <div className="text-xs" style={{ color: "var(--text-muted)" }}>
                Pen {match.home_penalty}–{match.away_penalty}
              </div>
            )}
          </div>
          <TeamLine
            name={sideLabel(match, "away")}
            logoUrl={match.away_team?.logo_url}
            tags={match.away_team?.tags}
            dimmed={!!winner && winner !== match.away_team_id}
            align="right"
          />
        </div>

        {/* Papan skor, hanya selama pertandingannya berjalan.
            Bukan karena halamannya menolak laga lain — ia melayani apa saja —
            tapi karena gunanya cuma ada di sini: layar yang dipasang di monitor
            atau proyektor di pinggir lapangan, menyegarkan sendiri sementara
            skornya berubah. Menawarkannya pada fixture yang belum dimulai atau
            sudah selesai berarti menjanjikan "lihat live" atas angka yang tidak
            akan bergerak.

            <a target="_blank"> asli, bukan window.open: klik tengah, "buka di
            tab baru", dan drag ke layar kedua semuanya ikut — persis yang
            dilakukan panitia yang memasang papan ini. Aman di dalam dialog
            karena pembungkusnya sudah stopPropagation; PublicMatchCard tidak
            bisa dapat tautan seperti ini sebab kartunya sendiri sebuah
            <button>. */}
        {live && (
          <div className="border-b border-border p-4">
            <a
              href={`${base}/scoreboard/${match.id}`}
              target="_blank"
              rel="noopener noreferrer"
              className="flex w-full items-center justify-center gap-2 rounded-xl border border-border px-4 py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--surface-2)]"
              style={{ color: "var(--brand-600)" }}
            >
              <Monitor className="h-4 w-4" />
              Buka papan skor
            </a>
            <p className="mt-1.5 text-center text-xs" style={{ color: "var(--text-muted)" }}>
              Tampilan layar penuh untuk monitor atau proyektor, skor diperbarui otomatis.
            </p>
          </div>
        )}

        {/* A racket fixture with no partai has nothing under the scoreline, so
            the scrolling body is dropped rather than left as empty padding. */}
        {(hasRubbers || playerStats) && (
          <div className="overflow-y-auto p-4">
            {/* A squad tie: the "3 – 0" above is these partai counted up, so the
                breakdown is the result — it goes before the player stats. */}
            {hasRubbers && (
              <div className={cn("flex flex-col gap-2", playerStats && "mb-5")}>
                {match.rubbers!.map((rubber) => (
                  <RubberLine key={rubber.id} rubber={rubber} />
                ))}
              </div>
            )}

            {playerStats &&
              (query.isLoading ? (
                <p className="section-sub" style={{ margin: 0 }}>
                  Memuat statistik…
                </p>
              ) : query.isError ? (
                <p className="section-sub" style={{ margin: 0 }}>
                  Statistik pertandingan gagal dimuat.
                </p>
              ) : !hasStats ? (
                // The ordinary case for a fixture not yet played, or one whose
                // organizer hasn't filled the stats in — not an error.
                <p className="section-sub" style={{ margin: 0 }}>
                  Statistik pemain belum tersedia untuk pertandingan ini.
                </p>
              ) : (
                <div className="flex flex-col gap-5">
                  {sides.map((side) => (
                    <SideStats
                      key={side.id}
                      side={side}
                      columns={columns}
                      sport={sport?.slug}
                    />
                  ))}
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
}

/** One partai: its label, the two lineups, and the set scores. */
function RubberLine({ rubber }: { rubber: MatchRubber }) {
  const played = rubber.home_score !== null && rubber.away_score !== null;

  return (
    <div className="rounded-xl border border-border p-2.5 text-sm">
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{rubber.label}</span>
        <span className="shrink-0 tabular-nums" style={{ color: "var(--text-muted)" }}>
          {played ? `${rubber.home_score} – ${rubber.away_score}` : "belum dimainkan"}
        </span>
      </div>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs" style={{ color: "var(--text-muted)" }}>
        <span>
          {rubberLineup(rubber.home_players)} vs {rubberLineup(rubber.away_players)}
        </span>
        {played && <span className="tabular-nums">· {setsText(rubber.sets)}</span>}
      </div>
    </div>
  );
}

function TeamLine({
  name,
  logoUrl,
  tags,
  dimmed,
  align = "left",
}: {
  name: string;
  logoUrl?: string | null;
  /** Club, school, community — see TeamTags. Undefined renders nothing. */
  tags?: string[];
  dimmed: boolean;
  align?: "left" | "right";
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-1 items-center gap-2",
        align === "right" ? "flex-row-reverse text-right" : "text-left",
        dimmed && "opacity-60"
      )}
    >
      {logoUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={logoUrl}
          alt={name}
          className="shrink-0 object-cover"
          style={{ width: 30, height: 30, borderRadius: 8, border: "1px solid var(--border)" }}
        />
      ) : (
        <span
          className="shrink-0"
          style={{ width: 30, height: 30, borderRadius: 8, background: crestGradient(name) }}
        />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{name}</span>
        <TeamTags tags={tags} />
      </span>
    </div>
  );
}

function SideStats({
  side,
  columns,
  sport,
}: {
  side: PublicMatchStatTeam;
  columns: StatColumn[];
  /** Names the bench roles; the sport owns its own labels. */
  sport?: string | null;
}) {
  const { officialRoleLabel } = useCatalog();
  const officials = side.officials ?? [];

  if (side.players.length === 0 && officials.length === 0) return null;

  // Only the stat kinds this team actually recorded, so a football match with
  // no cards doesn't render three empty columns. Both lists feed it: a fixture
  // whose only red went to the coach still needs the red column.
  // `!== 0`, not `> 0`: basketball's efisiensi runs both ways, and a column
  // filtered out here takes a −4 somebody typed off the screen with it.
  const used = columns.filter(
    (c) =>
      side.players.some((p) => (p.stats[c.key] ?? 0) !== 0) ||
      officials.some((o) => (o.stats[c.key] ?? 0) !== 0),
  );

  /** The pills, identical for both kinds — a card means the same thing either way. */
  const pills = (stats: Record<string, number>) => (
    <span className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
      {used.map((c) => {
        const v = stats[c.key] ?? 0;
        if (v === 0) return null;
        const icon = statIcon(c.key);
        return (
          <span
            key={c.key}
            className="pill"
            title={c.label}
            // The icon carries no text, and the two cards differ only by
            // colour — the label has to reach assistive tech some way.
            aria-label={`${v} ${c.label}`}
          >
            {v}
            {icon ? (
              <icon.Icon
                className="h-3.5 w-3.5 shrink-0"
                style={{ color: icon.color }}
                fill={icon.filled ? "currentColor" : "none"}
                aria-hidden="true"
              />
            ) : (
              // A stat key this build has no icon for — see lib/stat-icons.
              c.short
            )}
          </span>
        );
      })}
    </span>
  );

  return (
    <section className="min-w-0">
      <h4 className="mb-2 text-sm font-bold">{side.name}</h4>
      <ul className="flex flex-col gap-1.5">
        {side.players.map((p) => (
          <li
            key={p.id}
            className="flex items-center gap-3 rounded-xl border border-border p-2.5"
          >
            <span
              className="grid shrink-0 place-items-center text-xs font-bold"
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: "var(--surface-2)",
                color: "var(--text-muted)",
              }}
            >
              {p.jersey_number ?? "–"}
            </span>
            <span className="min-w-0 flex-1 truncate text-sm font-semibold">{p.full_name}</span>
            {pills(p.stats)}
          </li>
        ))}

        {/* The bench, in the same list under the same heading. A card shown to
            the coach is part of what happened in the fixture, and the public
            schedule already carries the ban it produced — a detail that left it
            out would be the one screen unable to explain the warning beside it.

            What differs is the badge: a jabatan where a player has a shirt. Not
            a dash — that is what an untyped shirt number renders as, and a coach
            would then be indistinguishable from a player nobody numbered. */}
        {officials.map((o) => (
          <li
            key={o.id}
            className="flex items-center gap-3 rounded-xl border border-dashed border-border p-2.5"
          >
            <span
              className="grid shrink-0 place-items-center"
              style={{
                width: 30,
                height: 30,
                borderRadius: 8,
                background: "var(--surface-2)",
                color: "var(--text-muted)",
              }}
            >
              <UserCog className="h-3.5 w-3.5" aria-hidden="true" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{o.full_name}</span>
              <span className="block truncate text-xs" style={{ color: "var(--text-muted)" }}>
                {officialRoleLabel(sport, o.role) || "Ofisial"}
              </span>
            </span>
            {pills(o.stats)}
          </li>
        ))}
      </ul>
    </section>
  );
}
