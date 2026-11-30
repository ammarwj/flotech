"use client";

import {
  crestGradient,
  matchNumberLabel,
  matchWinnerId,
  sideLabel,
  wentToPenalties,
} from "@/lib/bracket";
import { timeOf, tzLabel } from "@/lib/match-dates";
import { STREAM_LABEL } from "@/lib/stream";
import { Radio } from "lucide-react";
import { useEventTimezone } from "./event-timezone";
import { cn } from "@/lib/utils";
import { PublicStatusBadge } from "./public-status-badge";
import { MatchDisciplineNotice } from "./match-discipline-notice";
import { TeamTags } from "./team-tags";
import type { DisciplineBan, DisciplineRules, Match, SportDef } from "@/types/api";

/** Team crest: real logo when uploaded, gradient fallback otherwise. */
function Crest({ name, logoUrl }: { name: string; logoUrl: string | null | undefined }) {
  if (logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="crest" src={logoUrl} alt={name} style={{ objectFit: "cover" }} />;
  }
  return <span className="crest" style={{ background: crestGradient(name) }} />;
}

/**
 * Per-set scores for one side, as scoreboard columns beside the name.
 *
 * One rule governs every set figure on this card: **whoever took the set reads
 * solid, the other side stays muted.** Emphasis per *cell*, not per row — a row
 * dimmed wholesale by who won the match turns "21 19 15" into three losing
 * numbers even though the first set was won, which is exactly what made the
 * scores read as noise.
 */
function SetColumns({ sets, side }: { sets: { home: number; away: number }[]; side: "home" | "away" }) {
  const other = side === "home" ? "away" : "home";

  return (
    <span className="match-sets" aria-label={`Skor set: ${sets.map((s) => s[side]).join(", ")}`}>
      {sets.map((s, i) => (
        <span key={i} className={cn("set-cell", s[side] > s[other] && "set-cell--won")}>
          {s[side]}
        </span>
      ))}
    </span>
  );
}

/**
 * The partai of a squad tie, under the two squad names: what the "3 – 0" above
 * is actually made of.
 *
 * The same set rule as above, one level down — the winning figure of each pair
 * is solid. Who played the partai is left to the detail dialog, where there is
 * room for names.
 */
function RubberLines({ match: m }: { match: Match }) {
  // Narrowed rather than asserted below: a partai with no sets has not been
  // played, and there is nothing to show for it yet.
  const played = (m.rubbers ?? []).filter(
    (r): r is typeof r & { sets: { home: number; away: number }[] } => !!r.sets?.length,
  );

  if (played.length === 0) {
    return null;
  }

  return (
    <div className="match-rubbers">
      {played.map((r) => (
        <div key={r.id} className="rubber-line">
          <span className="rubber-label truncate">{r.label}</span>
          <span className="rubber-sets">
            {r.sets.map((s, i) => (
              <span key={i} className="rubber-set">
                <span className={cn(s.home > s.away && "set-cell--won")}>{s.home}</span>
                <span className="rubber-dash">–</span>
                <span className={cn(s.away > s.home && "set-cell--won")}>{s.away}</span>
              </span>
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

/**
 * One fixture on the public schedule. Rendered both per-category and in the
 * combined "Semua" list, which is the only place `categoryLabel` is set.
 *
 * The whole card is the button: it holds no interactive children, so there is
 * no nested click to swallow.
 *
 * `.match-card` is shared with the team grid on the public page, so the mobile
 * restack in event-shell.css hangs off `--fixture` rather than the base class.
 */
export function PublicMatchCard({
  match: m,
  categoryLabel,
  phase,
  bans,
  sport,
  disciplineRules,
  onClick,
}: {
  match: Match;
  /** Which category this fixture belongs to; only shown in the combined list. */
  categoryLabel?: string;
  /**
   * Phase in words — "Grup A", "Perempat Final", "Perebutan Juara 3". Computed
   * by the caller because it needs the whole round to know which one it is: a
   * round number alone can't tell a semifinal from a Round of 16.
   */
  phase: string;
  /**
   * Players barred from this fixture by accumulated cards. Empty for a fixture
   * already played or cancelled — the server never puts one in the map.
   *
   * Required rather than optional-with-a-default, the same call the organizer's
   * MatchCardHeader makes: this card has two callers (the per-category schedule
   * and the combined "Semua" list), and a defaulted prop lets one of them ship
   * silently warning-free. A missing prop must be a type error.
   */
  bans: DisciplineBan[];
  /** Names the cards; the sport owns its own labels. Null = not loaded yet. */
  sport: SportDef | null;
  disciplineRules: DisciplineRules | null;
  onClick: () => void;
}) {
  const tz = useEventTimezone();
  const live = m.status === "ongoing";
  const hasScore = m.home_score !== null && m.away_score !== null;
  const done = m.status === "finished" && hasScore;
  const cancelled = m.status === "cancelled";
  const time = timeOf(m.scheduled_at, tz);
  // Nobody has lost at half time, so the dimming that marks a beaten side stays
  // tied to a finished result — a live 1–0 reads with both names solid.
  const winner = done ? matchWinnerId(m) : null;
  // A running score is worth as much to whoever is reading the schedule as a
  // final one, and the organizer can save one mid-match now. RubberLines below
  // has always shown live partai for exactly this reason.
  const showScore = done || (live && hasScore);
  const sets = showScore && m.sets?.length ? m.sets : null;

  return (
    // A div, not a button, and the button below covers it instead.
    //
    // The card used to *be* the button, which made every pixel of it open the
    // detail dialog — including the stream line, so reaching for the link got
    // you the dialog instead. A nested `<a>` is not the fix either: a control
    // inside a control is invalid HTML and browsers disagree about which one
    // fires. So the hit area becomes its own element, stretched over the card
    // underneath everything, and the one thing that must stay clickable is
    // lifted above it.
    <div
      className={cn("match-card match-card--fixture", cancelled && "match-card--cancelled")}
    >
      {/* The dialog opener: a real focusable control with its own label, drawn
          over the whole card but beneath the stream link. Keeps the card one
          tab stop for "see the detail" and adds a second for "watch", which is
          also what a screen reader then announces. */}
      <button
        type="button"
        onClick={onClick}
        className="match-card-hit"
        aria-label={`Detail ${sideLabel(m, "home")} vs ${sideLabel(m, "away")}`}
      />
      {/* The kickoff time always stays — the status chip lives in the meta
          column so a live or cancelled fixture doesn't lose when it was due. */}
      <div className="match-time">
        <b>{time ?? "TBD"}</b>
        {time && <small>{tzLabel(tz)}</small>}
      </div>
      <div className="match-teams">
        <div className={cn("match-team", winner && winner !== m.home_team_id && "lose")}>
          <Crest name={sideLabel(m, "home")} logoUrl={m.home_team?.logo_url} />
          {/* The name and its tags share one column so the crest stays beside
              both and the score column is unaffected by a second line. */}
          <span className="min-w-0 flex-1">
            <span className="block truncate">{sideLabel(m, "home")}</span>
            <TeamTags tags={m.home_team?.tags} />
          </span>
          {sets && <SetColumns sets={sets} side="home" />}
          {showScore && <span className={cn("sc", live && "sc--live")}>{m.home_score}</span>}
        </div>
        <div className={cn("match-team", winner && winner !== m.away_team_id && "lose")}>
          <Crest name={sideLabel(m, "away")} logoUrl={m.away_team?.logo_url} />
          <span className="min-w-0 flex-1">
            <span className="block truncate">{sideLabel(m, "away")}</span>
            <TeamTags tags={m.away_team?.tags} />
          </span>
          {sets && <SetColumns sets={sets} side="away" />}
          {showScore && <span className={cn("sc", live && "sc--live")}>{m.away_score}</span>}
        </div>
        <RubberLines match={m} />
        {/* Renders nothing when nobody is suspended. Text and badges only — the
            card is a button, and this must not become a nested control. */}
        <MatchDisciplineNotice bans={bans} sport={sport} rules={disciplineRules} />
        {/* The organizer's own word on this fixture — only when they wrote one.
            Below the suspensions on purpose: those are facts the system derived,
            this is a remark about them, and a remark reads as a footnote to the
            list rather than the other way round.

            Plain text, like the notice above it: the card is a button, so this
            must not become a nested control, however much a long note might
            want a "selengkapnya". */}
        {m.notes && <p className="match-note">{m.notes}</p>}
        {/* Across the bottom of the teams column, not a chip in the meta strip:
            this is the one thing on the card that offers something to do, and
            at the far right it read as another piece of fine print beside the
            round number.

            A real link, and the only thing on the card that sits above the hit
            area — reaching for it used to open the detail dialog instead, which
            is the one place on this card where a click means something else.
            `position: relative` is what lifts it; everything else stays under
            the opener, so the rest of the card still has one meaning.

            `stopPropagation` is belt-and-braces rather than the mechanism: the
            opener is a sibling, not an ancestor, so a click here never bubbles
            through it. It guards the day someone nests this differently. */}
        {m.stream_url && (
          <div className="match-stream-row">
            <a
              href={m.stream_url}
              target="_blank"
              rel="noopener noreferrer"
              className="match-stream"
              onClick={(e) => e.stopPropagation()}
            >
              <Radio className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              {STREAM_LABEL}
            </a>
          </div>
        )}
      </div>
      <div className="match-meta">
        <PublicStatusBadge status={m.status} />
        {categoryLabel && <small className="pill">{categoryLabel}</small>}
        {/* The fixture's own number, beside the phase that names its round.
            Spectators read the same wall chart the committee prints, and a tie
            still captioned "Pemenang P5" on both sides needs a handle of its
            own to be found by. */}
        {matchNumberLabel(m) && <small className="font-mono">{matchNumberLabel(m)}</small>}
        <small>{phase}</small>
        {wentToPenalties(m) ? (
          <small>
            Pen {m.home_penalty}–{m.away_penalty}
          </small>
        ) : (
          m.venue && <small>{m.venue}</small>
        )}
      </div>
    </div>
  );
}
