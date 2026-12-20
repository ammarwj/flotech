"use client";

import { useEffect } from "react";

import { Network } from "lucide-react";

import { Card, CardContent } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field-error";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { SectionHeader } from "@/components/event/section-header";
import {
  LegsFields,
  NumField,
  PointsSection,
  Sub,
  TiebreakerSection,
} from "@/components/event/standings-rules";
import {
  bracketSize,
  byeCount,
  hybridConfig,
  needsTiebreakerSeed,
  qualificationIssues,
  qualifierCount,
  totalTeams,
  type HybridConfig,
} from "@/lib/hybrid";
import { useCatalog } from "@/lib/hooks/use-catalog";
import type {
  BracketConfig,
  DrawMethod,
  KnockoutRound,
  StandingsContext,
} from "@/types/api";

/**
 * Everything that defines a Group + Knockout event: the group structure, the
 * points, who qualifies, how the bracket starts, how the draw is made, and the
 * tiebreaker order. Writes straight into the event's `bracket_config`.
 *
 * The vocabulary follows the sport, never the other way round: `context` picks
 * which tiebreakers exist ("Selisih Game" for badminton, "Selisih Gol" for
 * football) and what the points default to.
 */
export function HybridConfigCard({
  value,
  onChange,
  context = "goal",
  tightSets = false,
}: {
  value?: BracketConfig | null;
  onChange: (config: BracketConfig) => void;
  /** The standings shape this category will be ranked in. */
  context?: StandingsContext;
  /** Whether a deciding-set win pays less here — the category's own answer. */
  tightSets?: boolean;
}) {
  const catalog = useCatalog();
  const tiebreakerFallback = catalog.tiebreakersFor(context).map((t) => t.key);
  const c = hybridConfig(value, tiebreakerFallback, context, tightSets);
  const set = (patch: Partial<HybridConfig>) => onChange({ ...c, ...patch });

  // The list the catalog card shows for an unconfigured category is a
  // borrowed default, never written to `bracket_config` — see
  // needsTiebreakerSeed(). Writing it in once the catalog has actually
  // arrived is what keeps this screen from promising an order the server
  // ranks on differently.
  useEffect(() => {
    if (needsTiebreakerSeed(value, tiebreakerFallback)) {
      set({ tiebreakers: tiebreakerFallback });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, tiebreakerFallback.join(",")]);

  const qualified = qualifierCount(c);
  const size = bracketSize(c, catalog.roundSize);
  const byes = byeCount(c, catalog.roundSize);
  const tooMany = qualified > size;
  const issues = qualificationIssues(c);
  // Every place a group has can go through: a single group of eight sending
  // its top four to the semifinals is a league + playoff, and "best third
  // place" cannot stand in for it (one group has one third-placed team). A
  // stored value above a since-shrunk group stays selectable so the select
  // can show it, flagged below rather than silently rewritten.
  const topOptions = Math.max(c.teams_per_group, c.qualification.top_per_group);

  return (
    <Card>
      <SectionHeader
        icon={Network}
        title="Konfigurasi Grup + Knockout"
        description="Struktur grup, aturan lolos, dan bracket knockout dibuat otomatis dari sini."
      />
      {/* This card sits three boxes deep (main → Card → CategoryEditor → here),
          and at 360px the stacked padding leaves under 200px for the fields.
          Tighter below sm buys ~28px of it back. */}
      <CardContent className="grid gap-5 p-4 pt-0 sm:p-6 sm:pt-0">
        <Sub title="Struktur grup">
          <div className="grid gap-4 sm:grid-cols-3">
            <NumField
              label="Jumlah grup"
              value={c.groups}
              min={1}
              max={32}
              onChange={(groups) => set({ groups })}
            />
            <NumField
              label="Tim per grup"
              value={c.teams_per_group}
              min={2}
              max={16}
              onChange={(teams_per_group) => set({ teams_per_group })}
            />
            <div className="grid gap-1.5">
              <Label className="font-semibold">Total tim</Label>
              <div className="flex h-10 items-center rounded-md border border-border bg-[var(--bg-soft)] px-3 text-sm font-semibold">
                {totalTeams(c)} tim
              </div>
              <p className="text-xs text-muted-foreground">Grup × tim per grup.</p>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <LegsFields config={c} onChange={set} />
          </div>
        </Sub>

        <PointsSection
          config={c}
          context={context}
          tightSets={tightSets}
          onChange={(points) => set({ points })}
        />

        <Sub title="Aturan lolos">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="grid gap-1.5">
              <Label className="font-semibold">Lolos otomatis</Label>
              <Select
                value={String(c.qualification.top_per_group)}
                aria-invalid={!!issues.top_per_group}
                onChange={(e) =>
                  set({
                    qualification: { ...c.qualification, top_per_group: Number(e.target.value) },
                  })
                }
              >
                {Array.from({ length: topOptions }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? "Juara grup" : n === 2 ? "Juara + Runner-up" : `${n} teratas tiap grup`}
                  </option>
                ))}
              </Select>
              {issues.top_per_group ? (
                <FieldError message={issues.top_per_group} />
              ) : (
                <p className="text-xs text-muted-foreground">Peringkat teratas tiap grup.</p>
              )}
            </div>
            {/* Capped at the group count: each group has one team in each
                place, so a higher number names slots nobody can fill. */}
            <div className="grid gap-1.5">
              <NumField
                label="Best Runner-up"
                hint={
                  c.qualification.top_per_group >= 2
                    ? "Runner-up sudah lolos otomatis."
                    : `Peringkat 2 terbaik lintas grup, maks. ${c.groups}.`
                }
                value={c.qualification.best_runners_up}
                min={0}
                max={c.groups}
                disabled={c.qualification.top_per_group >= 2}
                onChange={(best_runners_up) =>
                  set({ qualification: { ...c.qualification, best_runners_up } })
                }
              />
              <FieldError message={issues.best_runners_up} />
            </div>
            <div className="grid gap-1.5">
              <NumField
                label="Best Third Place"
                hint={
                  c.qualification.top_per_group >= 3
                    ? "Peringkat 3 sudah lolos otomatis."
                    : `Peringkat 3 terbaik lintas grup, maks. ${c.groups}.`
                }
                value={c.qualification.best_thirds}
                min={0}
                max={c.groups}
                disabled={c.qualification.top_per_group >= 3}
                onChange={(best_thirds) => set({ qualification: { ...c.qualification, best_thirds } })}
              />
              <FieldError message={issues.best_thirds} />
            </div>
          </div>
        </Sub>

        <Sub title="Bracket knockout">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-1.5">
              <Label className="font-semibold">Babak awal</Label>
              <Select
                value={c.knockout_start ?? ""}
                onChange={(e) =>
                  set({ knockout_start: (e.target.value || null) as KnockoutRound | null })
                }
              >
                <option value="">Otomatis dari jumlah tim lolos</option>
                {catalog.knockout_rounds.map((r) => (
                  <option key={r.key} value={r.key}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </div>
            <label className="flex cursor-pointer items-start gap-2 self-end pb-2 text-sm">
              <input
                type="checkbox"
                className="mt-0.5 h-4 w-4 accent-[var(--brand-600)]"
                checked={c.third_place}
                onChange={(e) => set({ third_place: e.target.checked })}
              />
              <span>
                <span className="font-medium">Perebutan juara 3</span>
                <span className="block text-xs text-muted-foreground">
                  Dua tim yang kalah di semifinal bermain sekali lagi.
                </span>
              </span>
            </label>
            <div className="grid gap-1.5">
              <Label className="font-semibold">Metode undian grup</Label>
              <Select
                value={c.draw_method}
                onChange={(e) => set({ draw_method: e.target.value as DrawMethod })}
              >
                {catalog.draw_methods.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </Select>
              <p className="text-xs text-muted-foreground">
                Undian bisa diulang kapan saja dari halaman Jadwal.
              </p>
            </div>
          </div>
        </Sub>

        <TiebreakerSection config={c} onChange={(tiebreakers) => set({ tiebreakers })} />

        <div
          className="rounded-lg border px-4 py-3 text-sm"
          style={
            tooMany
              ? {
                  borderColor: "color-mix(in srgb, var(--warning) 40%, transparent)",
                  background: "color-mix(in srgb, var(--warning) 8%, transparent)",
                }
              : { borderColor: "var(--border)", background: "var(--bg-soft)" }
          }
        >
          <p className="font-semibold">
            {c.groups} grup × {c.teams_per_group} tim = {totalTeams(c)} tim
          </p>
          <p className="mt-1 text-muted-foreground">
            {qualified} tim lolos → bracket {catalog.roundLabelForSize(size)}
            {byes > 0 && ` · ${byes} BYE`}
          </p>
          {tooMany && (
            <p className="mt-1 font-medium text-[var(--warning)]">
              Babak awal terlalu kecil: {qualified} tim lolos tapi bracket hanya memuat {size}.
            </p>
          )}
        </div>
      </CardContent>
    </Card>
  );
}
