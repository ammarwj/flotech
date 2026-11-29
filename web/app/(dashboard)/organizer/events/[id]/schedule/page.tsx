"use client";

import { Suspense, useState } from "react";
import { useParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  CalendarClock,
  ListOrdered,
  Network,
  Shuffle,
  Sparkles,
  Goal,
  Search,
  Plus,
  Trash2,
  Repeat,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "sonner";

import {
  getMatches,
  getStandings,
  getLeaderboard,
  getDiscipline,
  generateSchedule,
  drawGroups,
  getKnockoutPlan,
  saveKnockoutPlan,
  resetKnockoutPlan,
  shuffleKnockoutPlan,
  generateKnockout,
  shuffleBracket,
  deleteKnockout,
  moveMatchSlot,
  swapMatchSides,
  updateMatchTeams,
  createMatch,
  deleteMatch,
  getSwissState,
  generateSwissRound,
  deleteLastSwissRound,
  type DrawPayload,
  type ScheduleOptions,
  type CreateMatchPayload,
  type MatchTeamsPayload,
  type PlannedTie,
  type SeedingPayload,
} from "@/lib/api/matches";
import { getEvent, getRegistrations } from "@/lib/api/events";
import { parseApiError, type FieldErrors } from "@/lib/api/errors";
import { useConfirm } from "@/components/shared/confirm-provider";
import {
  buildMatchSections,
  isKnockout as isKnockoutFormat,
  isDoubleElim,
  isHybrid as isHybridFormat,
  isSwiss as isSwissFormat,
  isDecider,
  isThirdPlace,
  matchMatchesQuery,
  phaseLabel,
  playableMatches,
  sideLabel,
} from "@/lib/bracket";
import { groupNames, hybridConfig, knockoutMatches } from "@/lib/hybrid";
import { swissReadiness } from "@/lib/swiss";
import { useCatalog } from "@/lib/hooks/use-catalog";
import {
  dateKeyOf,
  defaultDateKey,
  fullDateLabel,
  groupByDate,
} from "@/lib/match-dates";
import { EventTimezoneProvider } from "@/components/event/event-timezone";
import {
  hasAdjustments,
  isSetBased,
  standingsContextOf,
  standingsLegend,
  tracksDiscipline,
} from "@/lib/scoring";
import { isExportEnabled } from "@/lib/plan";
import { canAccessCategory, isOrgMember } from "@/lib/event-operator-permissions";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useUrlState } from "@/lib/hooks/use-url-state";
import { PageHeader } from "@/components/shared/page-header";
import { RaceRouteGuard } from "@/components/event/race-route-guard";
import { EmptyState } from "@/components/shared/empty-state";
import { StandingsTable } from "@/components/event/standings-table";
import { GroupStandings } from "@/components/event/group-standings";
import { PointAdjustmentDialog } from "@/components/event/point-adjustment-dialog";
import { GroupDrawDialog } from "@/components/event/group-draw-dialog";
import { KnockoutPlanView } from "@/components/event/knockout-plan-view";
import { MatchDayTabs } from "@/components/event/match-day-tabs";
import { PillTabs } from "@/components/event/pill-tabs";
import { BracketView } from "@/components/event/bracket-view";
import { DoubleBracketView } from "@/components/event/double-bracket-view";
import { LeaderboardTable } from "@/components/event/leaderboard-table";
import { DisciplineTable } from "@/components/event/discipline-table";
import { MatchStatsEditor } from "@/components/event/match-stats-editor";
import { GoalScoreEditor } from "@/components/event/goal-score-editor";
import { organizerResultGateway, organizerStatsGateway } from "@/lib/match-doors";
import { MatchScheduleEditor } from "@/components/event/match-schedule-editor";
import { TeamTags } from "@/components/event/team-tags";
import { SetScoreEditor } from "@/components/event/set-score-editor";
import { RubberScoreEditor } from "@/components/event/rubber-score-editor";
import { MatchCardHeader } from "@/components/event/match-card-header";
import { ScheduleSettingsDialog } from "@/components/event/schedule-settings-dialog";
import { ManualMatchDialog } from "@/components/event/manual-match-dialog";
import { SlotTeamsDialog } from "@/components/event/slot-teams-dialog";
import { KnockoutPlanDialog } from "@/components/event/knockout-plan-dialog";
import { cn } from "@/lib/utils";
import type {
  DisciplineBan,
  DisciplineRules,
  Match,
  MatchTeamRef,
  SportDef,
} from "@/types/api";

type Tab = "schedule" | "standings" | "bracket" | "stats";

/**
 * Wrapped because the view below reads the query string, and useSearchParams()
 * needs a Suspense boundary above it to build.
 */
export default function SchedulePage() {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full rounded-xl" />}>
      <ScheduleView />
    </Suspense>
  );
}

function ScheduleView() {
  const { orgId } = useActiveOrg();
  const confirm = useConfirm();
  const { id: eventId } = useParams<{ id: string }>();
  // Tab dan kategori hidup di URL supaya refresh — atau back dari halaman lain —
  // tidak melempar organizer kembali ke tab awal. Tab yang absen berarti "ikut
  // default kategorinya", peran yang dulu dipegang null.
  const { params: urlState, setParams } = useUrlState();
  const tab = urlState.get("tab") as Tab | null;
  const categoryId = urlState.get("category") ?? "";
  /**
   * Free-text fixture search. Deliberately **not** in the URL beside tab and
   * category: those name where you are, this names what you are looking at
   * right now, and a shared link that arrives pre-filtered hides fixtures the
   * recipient never asked to hide.
   */
  const [search, setSearch] = useState("");
  const [scheduleDialog, setScheduleDialog] = useState(false);
  const [drawDialog, setDrawDialog] = useState(false);
  const [manualDialog, setManualDialog] = useState(false);
  // Set when the manual dialog was opened from a deadlocked standings row, so
  // it opens as a decider with that pair already in it.
  const [deciderSeed, setDeciderSeed] = useState<{
    home: string;
    away: string;
    group: string | null;
  } | null>(null);
  // Open when the manual point ledger is being read or written. The team id is
  // a seed, not a filter: the dialog lists the whole category either way.
  const [adjustDialog, setAdjustDialog] = useState(false);
  const [adjustTeam, setAdjustTeam] = useState<string | null>(null);
  const [planDialog, setPlanDialog] = useState(false);
  // The bracket slot being re-seated, plus any inline errors it came back with.
  const [slotMatch, setSlotMatch] = useState<Match | null>(null);
  const [slotErrors, setSlotErrors] = useState<FieldErrors>({});
  const [dateKey, setDateKey] = useState<string | null>(null);

  const eventQuery = useQuery({
    queryKey: ["event", orgId, eventId],
    queryFn: () => getEvent(orgId!, eventId),
    enabled: !!orgId,
  });

  // Kickoff times belong to the venue's zone, not the organizer's browser.
  const tz = eventQuery.data?.timezone ?? "Asia/Jakarta";
  // Named courts (if any) turn the venue field into a dropdown when scheduling.
  const courts = eventQuery.data?.courts ?? [];

  // Each category runs its own format, so the schedule/standings/bracket below
  // are all scoped to the one the organizer has selected.
  const categories = eventQuery.data?.categories ?? [];
  const selectedCategory =
    categories.find((c) => c.id === categoryId) ?? categories[0] ?? null;
  const catId = selectedCategory?.id;

  const matchesQuery = useQuery({
    queryKey: ["matches", orgId, eventId, catId],
    queryFn: () => getMatches(orgId!, eventId, catId!),
    enabled: !!orgId && !!catId,
  });
  const standingsQuery = useQuery({
    queryKey: ["standings", orgId, eventId, catId],
    queryFn: () => getStandings(orgId!, eventId, catId!),
    enabled: !!orgId && !!catId,
  });
  const leaderboardQuery = useQuery({
    queryKey: ["leaderboard", orgId, eventId, catId],
    queryFn: () => getLeaderboard(orgId!, eventId, catId!),
    enabled: !!orgId && !!catId,
  });
  // Who accumulated cards, and which upcoming fixture that keeps them out of.
  // Skipped entirely for a sport that books nobody — see tracksDiscipline.
  const disciplineQuery = useQuery({
    queryKey: ["discipline", orgId, eventId, catId],
    queryFn: () => getDiscipline(orgId!, eventId, catId!),
    enabled: !!orgId && !!catId && tracksDiscipline(eventQuery.data?.sport),
  });

  const qc = useQueryClient();
  const catalog = useCatalog();
  const matches = matchesQuery.data ?? [];
  // Branch on the engine, not the format key: a preset can be named anything.
  const engine = selectedCategory?.engine ?? null;
  const isKnockout = isKnockoutFormat(engine);
  const isDouble = isDoubleElim(engine);
  const isHybrid = isHybridFormat(engine);
  const isSwiss = isSwissFormat(engine);
  const setBased = isSetBased(eventQuery.data);
  // The table's shape — and with it the tiebreaker vocabulary — follows the
  // sport, so both the standings and the config below read this one answer.
  const context = standingsContextOf(selectedCategory);
  const config = hybridConfig(
    selectedCategory?.bracket_config,
    catalog.tiebreakersFor(context).map((t) => t.key),
    context,
  );
  // Registrations are event-wide; the group draw and the manual-match dialog
  // both narrow to this category's approved teams below.
  //
  // Gated on `registration` as well as on having an org: this page is reachable
  // with `scheduling` alone, and `GET registrations` is behind
  // `event.perm.registration`. Firing it anyway spent a guaranteed 403 on every
  // load for such an operator; the draw and manual-match dialogs that read the
  // list are gated on the same permission below.
  const canReadTeams = canAccessCategory(eventQuery.data?.viewer_permissions ?? null, "registration");
  const teamsQuery = useQuery({
    queryKey: ["registrations", orgId, eventId],
    queryFn: () => getRegistrations(orgId!, eventId),
    enabled: !!orgId && canReadTeams,
  });
  // The planned bracket, shown until the real one is built.
  const planQuery = useQuery({
    queryKey: ["knockout-plan", orgId, eventId, catId],
    queryFn: () => getKnockoutPlan(orgId!, eventId, catId!),
    enabled: !!orgId && isHybrid && !!catId,
  });
  /**
   * Whether another Swiss round is owed — the server's own verdict, never a
   * second copy of the five rules behind it. See swissReadiness().
   */
  const swissQuery = useQuery({
    queryKey: ["swiss", orgId, eventId, catId],
    queryFn: () => getSwissState(orgId!, eventId, catId!),
    enabled: !!orgId && isSwiss && !!catId,
  });
  const swiss = swissReadiness(swissQuery.data);

  const approvedTeams = (teamsQuery.data ?? []).filter(
    (t) => t.status === "approved" && t.category_id === catId,
  );

  const refreshEventData = () => {
    qc.invalidateQueries({ queryKey: ["matches", orgId, eventId] });
    qc.invalidateQueries({ queryKey: ["standings", orgId, eventId] });
    qc.invalidateQueries({ queryKey: ["discipline", orgId, eventId] });
    qc.invalidateQueries({ queryKey: ["registrations", orgId, eventId] });
    qc.invalidateQueries({ queryKey: ["knockout-plan", orgId, eventId] });
    // Confirming one result is what opens the next round, so the gate has to be
    // re-asked after every write on this page — not only after a round is built.
    qc.invalidateQueries({ queryKey: ["swiss", orgId, eventId] });
    // The ledger carries team names, so a disqualification or a category switch
    // changes what it should read — even though a result never touches it.
    qc.invalidateQueries({ queryKey: ["adjustments", orgId, eventId] });
  };

  const closeManual = () => {
    setManualDialog(false);
    setDeciderSeed(null);
  };

  /**
   * A deadlocked standings row asked for the tie that separates it. Three teams
   * can be level all round, so only the first two are seated — the organizer
   * swaps in the third from the pickers if that is the pairing they want.
   */
  const openDecider = (teams: MatchTeamRef[], group: string | null) => {
    if (teams.length < 2) return;
    setDeciderSeed({ home: teams[0].id, away: teams[1].id, group });
    setManualDialog(true);
  };

  /** Open the ledger with one row's team already picked. */
  const openAdjust = (team: MatchTeamRef) => {
    setAdjustTeam(team.id);
    setAdjustDialog(true);
  };

  const generate = useMutation({
    mutationFn: (options: ScheduleOptions & SeedingPayload) =>
      generateSchedule(orgId!, eventId, catId!, options),
    onSuccess: (created) => {
      toast.success(`Jadwal dibuat: ${created.length} pertandingan`);
      setScheduleDialog(false);
      refreshEventData();
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal membuat jadwal.").message),
  });

  const draw = useMutation({
    mutationFn: (payload: DrawPayload) =>
      drawGroups(orgId!, eventId, catId!, payload),
    onSuccess: () => {
      toast.success("Undian grup selesai", {
        description: "Buat ulang jadwal agar cocok dengan isi grup yang baru.",
      });
      setDrawDialog(false);
      refreshEventData();
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal mengundi grup.").message),
  });

  const knockout = useMutation({
    mutationFn: () => generateKnockout(orgId!, eventId, catId!),
    onSuccess: () => {
      toast.success("Bracket knockout dibuat dari tim yang lolos fase grup");
      setParams({ tab: "bracket" });
      setPlanDialog(false);
      refreshEventData();
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal membuat bracket.").message),
  });

  // Saving the draw itself, long before any of it becomes a fixture. Null means
  // "back to automatic seeding".
  const savePlan = useMutation({
    mutationFn: (ties: PlannedTie[] | null) =>
      ties === null
        ? resetKnockoutPlan(orgId!, eventId, catId!)
        : saveKnockoutPlan(orgId!, eventId, catId!, ties),
    onSuccess: (_data, ties) => {
      toast.success(
        ties === null
          ? "Rencana bracket kembali ke seeding otomatis"
          : "Rencana bracket disimpan",
        {
          description:
            ties === null
              ? undefined
              : "Bracket akan dibuat mengikuti pasangan ini saat kamu buat bracketnya.",
        },
      );
      setPlanDialog(false);
      refreshEventData();
    },
    onError: (err) =>
      toast.error(
        parseApiError(err, "Gagal menyimpan rencana bracket.").message,
      ),
  });

  // Redraw the plan at random. Overwrites the saved draw with no confirmation on
  // purpose — nothing is played yet, and it is meant to be clicked until a draw
  // looks right. The result is stored as the plan, so the view updates with it.
  const shufflePlan = useMutation({
    mutationFn: () => shuffleKnockoutPlan(orgId!, eventId, catId!),
    onSuccess: () => {
      toast.success("Rencana bracket diacak ulang", {
        description: "Tim satu grup tetap dihindarkan bertemu di babak pertama.",
      });
      refreshEventData();
    },
    onError: (err) =>
      toast.error(
        parseApiError(err, "Gagal mengacak rencana bracket.").message,
      ),
  });

  /**
   * The dialog's two footer actions. Saving first and generating second is the
   * order that matters: generation reads the stored plan from the database, not
   * from any payload, so the draw has to have landed before it runs.
   */
  const submitPlan = (ties: PlannedTie[] | null, generate: boolean) => {
    if (!generate) {
      savePlan.mutate(ties);
      return;
    }

    savePlan
      .mutateAsync(ties)
      .then(() => knockout.mutate())
      // Already surfaced by savePlan's own onError; this only stops the
      // rejection from escaping as an unhandled promise.
      .catch(() => {});
  };

  const editSlot = useMutation({
    mutationFn: (payload: MatchTeamsPayload) =>
      updateMatchTeams(orgId!, slotMatch!.id, payload),
    onSuccess: () => {
      toast.success("Tim di slot bracket diperbarui");
      setSlotMatch(null);
      setSlotErrors({});
      refreshEventData();
    },
    onError: (err) => {
      const { message, fieldErrors } = parseApiError(
        err,
        "Gagal mengganti tim.",
      );
      setSlotErrors(fieldErrors);
      // Field-level problems are already spelled out beside the select.
      if (Object.keys(fieldErrors).length === 0) toast.error(message);
    },
  });

  // Move a tie to another slot of the same round. Separate from editSlot
  // above because the two answer different questions — that one replaces the
  // occupants of a slot, this one leaves the pairing alone and changes where
  // the bracket carries it.
  const moveSlot = useMutation({
    mutationFn: (targetId: string) => moveMatchSlot(orgId!, slotMatch!.id, targetId),
    onSuccess: () => {
      toast.success("Slot bracket ditukar");
      setSlotMatch(null);
      setSlotErrors({});
      refreshEventData();
    },
    onError: (err) => {
      const { message, fieldErrors } = parseApiError(err, "Gagal memindahkan slot.");
      setSlotErrors(fieldErrors);
      if (Object.keys(fieldErrors).length === 0) toast.error(message);
    },
  });

  // Swap which side of a tie hosts — the third question about a slot, and the
  // only one of the three that takes no payload: a tie has exactly two sides.
  // In a later round the server trades the slot's feeders rather than its own
  // columns, so this rewrites two other fixtures and the whole category comes
  // back.
  const swapSides = useMutation({
    mutationFn: () => swapMatchSides(orgId!, slotMatch!.id),
    onSuccess: () => {
      toast.success("Tuan rumah dan tamu ditukar");
      setSlotMatch(null);
      setSlotErrors({});
      refreshEventData();
    },
    onError: (err) => {
      const { message, fieldErrors } = parseApiError(err, "Gagal menukar sisi.");
      setSlotErrors(fieldErrors);
      if (Object.keys(fieldErrors).length === 0) toast.error(message);
    },
  });

  // Redraw in place. Deliberately not a regenerate: rebuilding the bracket
  // would send every kickoff and court back to the allocator's defaults.
  const shuffle = useMutation({
    mutationFn: () => shuffleBracket(orgId!, eventId, catId!),
    onSuccess: () => {
      toast.success("Bracket diundi ulang", {
        description: "Jadwal & lapangan tiap laga tidak berubah.",
      });
      refreshEventData();
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal mengundi ulang bracket.").message),
  });

  const dropKnockout = useMutation({
    mutationFn: () => deleteKnockout(orgId!, eventId, catId!),
    onSuccess: () => {
      toast.success("Bracket dihapus", {
        description: "Fase grup dan hasilnya tidak ikut terhapus.",
      });
      // The bracket tab now falls back to the plan, which may be stale.
      refreshEventData();
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal menghapus bracket.").message),
  });

  /**
   * The next Swiss round, paired from the table as it stands right now.
   *
   * `round` is the round the button believed it was owed: sending it is what
   * stops a double-click from building two rounds off one table, the second
   * paired from results nobody has played.
   */
  const addRound = useMutation({
    mutationFn: () =>
      generateSwissRound(orgId!, eventId, catId!, { round: swiss.nextRound }),
    onSuccess: (created) => {
      toast.success(`Ronde ${swiss.nextRound} dibuat: ${created.length} pertandingan`, {
        description: "Pasangan diambil dari klasemen saat ini, menghindari tim yang sudah pernah bertemu.",
      });
      refreshEventData();
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal menambah ronde.").message),
  });

  const dropRound = useMutation({
    mutationFn: () => deleteLastSwissRound(orgId!, eventId, catId!),
    onSuccess: () => {
      toast.success("Ronde terakhir dihapus", {
        description: "Ronde sebelumnya dan hasilnya tidak ikut terhapus.",
      });
      refreshEventData();
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal menghapus ronde.").message),
  });

  const addManual = useMutation({
    mutationFn: (payload: CreateMatchPayload) =>
      createMatch(orgId!, eventId, catId!, payload),
    onSuccess: (_created, payload) => {
      const decider = payload.stage === "playoff";
      toast.success(decider ? "Laga penentuan dijadwalkan" : "Pertandingan ditambahkan");
      closeManual();
      // The decider was asked for from the table, but its score is entered on
      // the schedule — leaving the organizer where they clicked would hide the
      // fixture they just made.
      if (decider) setParams({ tab: "schedule" });
      refreshEventData();
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal menambah pertandingan.").message),
  });

  // A bye was never played, so it is not a fixture to schedule, start, score or
  // confirm — and twenty-eight of them is what a field of 36 puts in front of an
  // organizer looking for the four ties that *are* played. It still belongs on
  // the bracket, which draws the branch its winner walked out of; the public
  // schedule has filtered them out from the beginning for the same reason.
  const played = playableMatches(matches);
  const sections = buildMatchSections(played, isKnockout, isDouble, isHybrid, isSwiss);

  // Only when it says something the section heading doesn't: a matchday mixes
  // the groups, and a knockout round number isn't a name. A league fixture's
  // "Pekan 3" would just repeat its own heading, so it gets no chip.
  const phaseOf = (m: Match) =>
    m.group_name || m.stage === "knockout" || isKnockout || isThirdPlace(m) || isDecider(m)
      ? phaseLabel(m, matches, isKnockout)
      : undefined;
  const knockoutTies = knockoutMatches(matches);
  // Single elimination is the one bracket that never had a draw: generation
  // deals the field out alphabetically. Double elimination propagates losers
  // too, so a redraw there has two topologies to unwind — not offered.
  const isSingleElim = engine === "knockout_single";
  // Keyed on the scoreline, not the status, exactly as the backend's guard is:
  // a bye is written finished with no score, and moving one is fair game.
  const bracketPlayed = matches.filter(
    (m) => m.home_score !== null || m.away_score !== null || m.sets !== null,
  ).length;

  // Who a bracket slot may be handed to. A hybrid bracket only accepts the
  // group qualifiers — which is exactly who already holds its slots — while
  // single elimination accepts any approved team, late entries included.
  const slotPool = isHybrid
    ? [
        ...new Map(
          knockoutTies
            .flatMap((m) => [m.home_team, m.away_team])
            .filter((t): t is NonNullable<typeof t> => !!t)
            .map((t) => [t.id, { id: t.id, name: t.name }]),
        ).values(),
      ]
    : approvedTeams;

  // The list view shows one matchday at a time; round/group headings are kept
  // inside the day, so a fixture never loses its context.
  const dateGroups = groupByDate(played, tz);
  const activeDateKey =
    dateKey && dateGroups.some((g) => g.key === dateKey)
      ? dateKey
      : defaultDateKey(dateGroups, tz);
  const activeDateGroup = dateGroups.find((g) => g.key === activeDateKey);
  /**
   * Searching leaves the matchday behind on purpose. "P13" names one fixture
   * in the whole category, and the organizer asking for it does not know which
   * day it sits on — that is usually *why* they are searching. Filtering
   * inside the active day would answer "tidak ada" while the fixture exists
   * two tabs over.
   */
  const searching = search.trim().length > 0;
  const searchHits = searching ? played.filter((m) => matchMatchesQuery(m, search)) : [];
  const daySections = sections
    .map(
      ([label, list]) =>
        [
          label,
          list
            .filter((m) =>
              searching
                ? matchMatchesQuery(m, search)
                : dateKeyOf(m.scheduled_at, tz) === activeDateKey
            )
            // Earliest kickoff first — the API orders by round/insertion, so without
            // this the top card is just whichever fixture was created first, not the
            // one that starts first. Unscheduled fixtures sink to the bottom; equal
            // times keep their section order (Array.sort is stable).
            .sort((a, b) => {
              const ta = a.scheduled_at
                ? new Date(a.scheduled_at).getTime()
                : Infinity;
              const tb = b.scheduled_at
                ? new Date(b.scheduled_at).getTime()
                : Infinity;
              return ta - tb;
            }),
        ] as [string, Match[]],
    )
    .filter(([, list]) => list.length > 0);

  const tabs: [Tab, string, typeof CalendarClock][] = isKnockout
    ? [
        ["bracket", "Bracket", Network],
        ["schedule", "Jadwal & Hasil", CalendarClock],
        ["stats", "Statistik", Goal],
      ]
    : isHybrid
      ? [
          ["schedule", "Jadwal", CalendarClock],
          ["standings", "Klasemen Grup", ListOrdered],
          ["bracket", "Bracket", Network],
          ["stats", "Statistik", Goal],
        ]
      : [
          ["schedule", "Jadwal", CalendarClock],
          ["standings", "Klasemen", ListOrdered],
          ["stats", "Statistik", Goal],
        ];

  // The tab now survives a category switch (it comes from the URL), so it can
  // name a panel this category has no tab for — ?tab=bracket on a league. Same
  // shape as the public page: anything not on offer falls back to the default.
  const activeTab: Tab = tabs.some(([k]) => k === tab)
    ? (tab as Tab)
    : isKnockout
      ? "bracket"
      : "schedule";

  return (
    <EventTimezoneProvider timezone={tz}>
      <div>
        <PageHeader
          title="Jadwal & Klasemen"
          description={
            eventQuery.data?.name ??
            "Atur pertandingan, input hasil, dan pantau klasemen."
          }
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {isHybrid && (
                <Button
                  variant="outline"
                  onClick={() => setDrawDialog(true)}
                  disabled={draw.isPending || !orgId}
                >
                  <Shuffle className="h-4 w-4" />
                  Undian Grup
                </Button>
              )}
              {/* Swiss is built a round at a time, so the next round is an
                  action of its own rather than a regenerate. Disabled from the
                  server's verdict, with its reason in the tooltip — the five
                  rules behind it are not re-derived here. */}
              {isSwiss && (
                <>
                  <Button
                    variant="outline"
                    onClick={() => addRound.mutate()}
                    disabled={!swiss.ready || addRound.isPending || dropRound.isPending}
                    title={swiss.reason ?? undefined}
                  >
                    <Repeat className="h-4 w-4" />
                    {addRound.isPending ? "Membuat…" : `Tambah Ronde ${swiss.nextRound}`}
                  </Button>
                  {(swissQuery.data?.rounds_created ?? 0) > 0 && (
                    <Button
                      variant="outline"
                      onClick={() => {
                        const last = swissQuery.data?.last_round ?? 0;
                        void confirm({
                          title: `Hapus ronde ${last}?`,
                          description:
                            "Seluruh pertandingan ronde terakhir dihapus, termasuk baris bye-nya — poin bye itu ikut hilang.",
                          consequences:
                            "Hanya ronde terakhir yang bisa dihapus, dan hanya selama belum ada skor yang diisi.",
                          confirmLabel: "Hapus ronde",
                          tone: "danger",
                          icon: Trash2,
                        }).then((ok) => ok && dropRound.mutate());
                      }}
                      disabled={dropRound.isPending || addRound.isPending}
                      className="text-muted-foreground hover:text-[var(--danger)]"
                    >
                      <Trash2 className="h-4 w-4" />
                      {dropRound.isPending ? "Menghapus…" : "Hapus Ronde Terakhir"}
                    </Button>
                  )}
                </>
              )}
              <Button
                variant="outline"
                onClick={() => setManualDialog(true)}
                disabled={addManual.isPending || !orgId}
              >
                <Plus className="h-4 w-4" />
                Tambah Laga
              </Button>
              <Button
                onClick={() => setScheduleDialog(true)}
                disabled={generate.isPending || !orgId}
              >
                <Sparkles className="h-4 w-4" />
                {generate.isPending
                  ? "Membuat…"
                  : matches.length > 0
                    ? isHybrid
                      ? "Buat Ulang Jadwal Grup"
                      : isSwiss
                        ? "Buat Ulang Ronde 1"
                        : "Buat Ulang Jadwal"
                    : isSwiss
                      ? "Buat Jadwal Ronde 1"
                      : "Buat Jadwal"}
              </Button>
            </div>
          }
        />

        <RaceRouteGuard event={eventQuery.data} eventId={eventId} requires="competition">

        {categories.length > 1 && (
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Kategori
            </span>
            <PillTabs
              tone="tint"
              items={categories.map((c) => ({ key: c.id, label: c.name }))}
              activeKey={selectedCategory?.id ?? ""}
              onSelect={(key) => {
                // Tabs and matchday differ per category — recompute defaults.
                setParams({ category: key, tab: undefined });
                setDateKey(null);
              }}
            />
          </div>
        )}

        <div className="mb-6">
          <PillTabs
            items={tabs.map(([key, label, icon]) => ({ key, label, icon }))}
            activeKey={activeTab}
            onSelect={(key) => setParams({ tab: key })}
          />
        </div>

        {/* Where the field is up to, said once: the button beside it only names
            the round it would build next. */}
        {isSwiss && swiss.progress && (
          <Card className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 p-3 text-sm">
            <span className="font-semibold">{swiss.progress}</span>
            <span className="text-xs text-muted-foreground">
              {swiss.reason ??
                "Semua hasil ronde ini sudah dikonfirmasi — ronde berikutnya siap dibuat."}
            </span>
          </Card>
        )}

        {matchesQuery.isLoading ? (
          <div className="grid gap-3">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-16 w-full rounded-xl" />
            ))}
          </div>
        ) : /* The table stands on the draw alone, so it must outlive this gate: a
            category with groups but no fixtures still has something to show. */
        matches.length === 0 && activeTab !== "standings" ? (
          <EmptyState
            icon={CalendarClock}
            title="Belum ada jadwal"
            description={
              isKnockout
                ? "Buat bracket knockout otomatis dari tim yang sudah disetujui. Butuh minimal 2 tim."
                : isHybrid
                  ? `Tim diundi ke ${config.groups} grup, lalu jadwal fase grup dibuat otomatis. Bracket knockout menyusul setelah grup selesai.`
                  : isSwiss
                    ? "Buat jadwal ronde 1 dari tim yang sudah disetujui. Ronde berikutnya ditambahkan satu per satu setelah semua hasil ronde sebelumnya dikonfirmasi."
                    : "Buat jadwal round-robin otomatis dari tim yang sudah disetujui. Butuh minimal 2 tim."
            }
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  onClick={() => setScheduleDialog(true)}
                  disabled={generate.isPending}
                >
                  <Sparkles className="h-4 w-4" />
                  Buat Jadwal
                </Button>
                <Button
                  variant="outline"
                  onClick={() => setManualDialog(true)}
                  disabled={addManual.isPending}
                >
                  <Plus className="h-4 w-4" />
                  Tambah Laga
                </Button>
              </div>
            }
          />
        ) : activeTab === "bracket" ? (
          isHybrid && knockoutTies.length === 0 ? (
            // No bracket yet — show the plan, so the pairings are known while the
            // groups are still being played.
            <div className="grid gap-4">
              {planQuery.data ? (
                <KnockoutPlanView plan={planQuery.data} />
              ) : (
                <Skeleton className="h-40 w-full rounded-xl" />
              )}
              <div className="flex flex-wrap justify-end gap-2">
                {/* Reshuffle is a shortcut, not a rival to "Buat Bracket": it
                    only rearranges the draw at random and saves it, whereas the
                    main button is where the draw is arranged and turned into a
                    real bracket. Hidden until the groups are drawn — with no
                    qualifier slots there is nothing to pair. */}
                {(planQuery.data?.slots.length ?? 0) > 0 && (
                  <Button
                    variant="outline"
                    onClick={() => shufflePlan.mutate()}
                    disabled={
                      shufflePlan.isPending ||
                      knockout.isPending ||
                      savePlan.isPending
                    }
                  >
                    <Shuffle className="h-4 w-4" />
                    {shufflePlan.isPending ? "Mengacak…" : "Undi Ulang"}
                  </Button>
                )}
                <Button
                  onClick={() => setPlanDialog(true)}
                  disabled={
                    knockout.isPending ||
                    savePlan.isPending ||
                    shufflePlan.isPending
                  }
                >
                  <Sparkles className="h-4 w-4" />
                  Buat Bracket Knockout
                </Button>
              </div>
            </div>
          ) : (
            <div className="grid gap-3">
              <Card className="overflow-x-auto p-4 md:p-6">
                {isDouble ? (
                  // Double elimination propagates losers too, so a slot edit
                  // would have two topologies to unwind — not offered yet.
                  <DoubleBracketView matches={matches} />
                ) : (
                  <BracketView
                    matches={isHybrid ? knockoutTies : matches}
                    onEditSlot={setSlotMatch}
                  />
                )}
              </Card>
              {(isHybrid || isSingleElim) && (
                <div className="flex flex-wrap justify-end gap-2">
                  {/* Generation deals the field out in name order, so a knockout
                      bracket has never actually been drawn. This is the draw —
                      and it keeps the kickoffs already assigned. */}
                  {isSingleElim && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        const later = matches.filter(
                          (m) =>
                            m.round > 1 && (m.home_team_id || m.away_team_id),
                        ).length;
                        void confirm({
                          title: "Undi ulang bracket?",
                          description:
                            "Posisi tim di babak pertama diacak ulang, termasuk siapa yang dapat bye. Jadwal & lapangan tiap laga tidak berubah.",
                          consequences:
                            later > 0
                              ? `${later} pertandingan babak lanjutan akan dikosongkan lagi.`
                              : undefined,
                          confirmLabel: "Undi ulang",
                          icon: Shuffle,
                        }).then((ok) => ok && shuffle.mutate());
                      }}
                      // Proactive twin of the backend's 422: once a result is in,
                      // redrawing would move teams out from under it.
                      disabled={shuffle.isPending || bracketPlayed > 0}
                      title={
                        bracketPlayed > 0
                          ? "Sudah ada hasil yang diisi — undi ulang hanya bisa sebelum bracket dimainkan."
                          : undefined
                      }
                    >
                      <Shuffle className="h-4 w-4" />
                      {shuffle.isPending ? "Mengundi…" : "Undi Ulang"}
                    </Button>
                  )}
                  {isHybrid && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        // Spell out what's at stake: a bracket with results entered
                        // is not the same undo as one generated a minute ago. No
                        // strip at all when nothing has been played — an empty
                        // warning teaches people to skip the real ones.
                        const played = knockoutTies.filter(
                          (m) => m.status === "finished",
                        ).length;
                        void confirm({
                          title: "Hapus bracket knockout?",
                          description: "Fase grup dan hasilnya tetap aman.",
                          consequences:
                            played > 0
                              ? `${played} hasil pertandingan akan ikut hilang.`
                              : undefined,
                          confirmLabel: "Hapus bracket",
                          tone: "danger",
                          icon: Trash2,
                        }).then((ok) => ok && dropKnockout.mutate());
                      }}
                      disabled={dropKnockout.isPending || knockout.isPending}
                      className="text-muted-foreground hover:text-[var(--danger)]"
                    >
                      <Trash2 className="h-4 w-4" />
                      {dropKnockout.isPending ? "Menghapus…" : "Hapus Bracket"}
                    </Button>
                  )}
                  {isHybrid && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setPlanDialog(true)}
                      disabled={
                        knockout.isPending ||
                        dropKnockout.isPending ||
                        savePlan.isPending
                      }
                    >
                      <Sparkles className="h-4 w-4" />
                      {knockout.isPending ? "Membuat…" : "Buat Ulang Bracket"}
                    </Button>
                  )}
                </div>
              )}
            </div>
          )
        ) : activeTab === "schedule" ? (
          <div>
            {/* One matchday at a time, like the public page — but not while
                searching, when the result may be on any day and the tabs would
                be filters on top of a filter. */}
            {!searching && (
              <MatchDayTabs
                groups={dateGroups}
                activeKey={activeDateKey}
                onSelect={setDateKey}
              />
            )}

            {/* The search box rides the day heading rather than sitting above
                the matchday tabs: there it read as a filter *on* the tabs,
                which is the one thing it is not — a hit may be on any day. The
                heading is also the line it answers, since finding something
                rewrites both halves of it. */}
            <div className="mb-6 flex flex-wrap items-end justify-between gap-3 border-b border-border pb-3">
              <div className="grid min-w-0 gap-1">
                <h2
                  className="text-base font-bold"
                  style={{ fontFamily: "var(--font-display)" }}
                >
                  {searching
                    ? `Hasil pencarian “${search.trim()}”`
                    : fullDateLabel(activeDateGroup?.iso ?? null, tz)}
                </h2>
                <p className="text-xs text-muted-foreground">
                  {searching
                    ? `${searchHits.length} pertandingan · seluruh tanggal`
                    : `${activeDateGroup?.list.length ?? 0} pertandingan`}
                </p>
              </div>

              {/* Floored, not just capped: below ~14rem the placeholder is an
                  ellipsis, and the example in it is the whole reason anybody
                  knows "P13" is a thing you can type. */}
              <div className="relative w-full min-w-[14rem] sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Cari P13, tim, lapangan…"
                  aria-label="Cari pertandingan"
                  className="h-9 pl-9"
                />
              </div>
            </div>

            {searching && searchHits.length === 0 && (
              <p className="rounded-md border border-border bg-[var(--surface-2)] px-3 py-6 text-center text-sm text-muted-foreground">
                Tidak ada pertandingan yang cocok.
              </p>
            )}

            {/* Sections (matchday / knockout round) are spaced apart from each
                other, not just from the day heading. */}
            <div className="grid gap-8">
              {daySections.map(([label, list]) => (
                // Spacing via gap, not heading margins: a global `h1..h4 {
                // margin: 0 }` can out-rank margin utilities.
                <div key={label} className="grid gap-4">
                  <h3 className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
                    {label}
                  </h3>
                  {/* Wide screens fit two fixtures side by side. grid-cols-1
                    is load-bearing on phones: an implicit `auto` track is
                    sized by its widest child's min-content, so one card that
                    refuses to shrink drags the whole page wider than the
                    viewport. minmax(0,1fr) — what grid-cols-* compiles to —
                    caps that. */}
                  <div className="grid grid-cols-1 items-start gap-3 xl:grid-cols-2">
                    {list.map((m) => (
                      <MatchCard
                        key={m.id}
                        match={m}
                        orgId={orgId!}
                        eventId={eventId}
                        setBased={setBased}
                        rubbers={!!selectedCategory?.uses_rubbers}
                        knockout={isKnockout || m.stage === "knockout" || isDecider(m)}
                        phase={phaseOf(m)}
                        courts={courts}
                        bans={disciplineQuery.data?.matches?.[m.id] ?? []}
                        sport={eventQuery.data?.sport ?? null}
                        disciplineRules={disciplineQuery.data?.rules ?? null}
                      />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ) : activeTab === "stats" ? (
          <div className="grid gap-8">
            {leaderboardQuery.data && (
              <LeaderboardTable
                leaderboard={leaderboardQuery.data}
                exportFor={{
                  orgId: orgId ?? undefined,
                  eventId,
                  // `catId`, not the raw `category` query param: an absent tab
                  // means "the default category", so the param is "" while the
                  // table above it is already showing the first category. Sent
                  // as "" the export lands on the 422 that asks for a category
                  // — a download that fails on exactly the page that renders.
                  categoryId: catId!,
                  // Both halves: the plan has to carry exports, and the route
                  // (`exports/{kind}`) is `org.admin`, which no operator
                  // category reaches — an operator with `scheduling` got a
                  // download button that could only 403.
                  enabled:
                    isExportEnabled(eventQuery.data) &&
                    isOrgMember(eventQuery.data?.viewer_permissions ?? null),
                }}
              />
            )}
            {/* Same tab as the leaderboard on purpose: both are per-player
                numbers for this category, and reading the cards next to the
                scorers is how an organizer notices a top scorer is suspended. */}
            {disciplineQuery.data?.enabled && (
              <section className="grid gap-3">
                <h3 className="text-sm font-bold">Disiplin & larangan bermain</h3>
                <DisciplineTable
                  people={disciplineQuery.data.people}
                  sport={eventQuery.data?.sport ?? null}
                  rules={disciplineQuery.data.rules}
                />
              </section>
            )}
          </div>
        ) : (
          <div className={isHybrid ? undefined : "max-w-3xl"}>
            {/* Above the table, not under it: the Adj column does not exist
                until the first entry, so this is the only way in. */}
            {(standingsQuery.data?.length ?? 0) > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setAdjustTeam(null);
                  setAdjustDialog(true);
                }}
                className="mb-3"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Penyesuaian poin manual
              </Button>
            )}
            {isHybrid ? (
              <GroupStandings
                standings={standingsQuery.data ?? []}
                config={config}
                context={context}
                onDecide={openDecider}
                onAdjust={openAdjust}
              />
            ) : (
              // A standalone league ends at the table — nothing follows it to
              // qualify for — so only the leader is marked. Two green rows here
              // would promise a knockout stage this format cannot produce.
              <StandingsTable
                standings={standingsQuery.data ?? []}
                highlight={1}
                context={context}
                buchholz={isSwiss}
                onDecide={openDecider}
                onAdjust={openAdjust}
              />
            )}
            {(standingsQuery.data?.length ?? 0) > 0 && (
              <p className="mt-3 text-xs text-muted-foreground">
                {/* GroupStandings prints its own "lolos ke knockout" legend and
                  its own tiebreaker order, so both of these belong to the
                  standalone league only. */}
                {!isHybrid && "Baris hijau = juara klasemen. "}
                {standingsLegend(context, {
                  buchholz: isSwiss,
                  adjustment: hasAdjustments(standingsQuery.data ?? []),
                })}
                {!isHybrid && config.tiebreakers.length > 0 && (
                  <> Tie breaker: {config.tiebreakers.map(catalog.tiebreakerLabel).join(" → ")}.</>
                )}
              </p>
            )}
          </div>
        )}

        <PointAdjustmentDialog
          // A fresh mount per open, so the form starts from whatever seeded it.
          key={`${adjustDialog}-${adjustTeam ?? ""}`}
          open={adjustDialog && !!catId}
          orgId={orgId!}
          eventId={eventId}
          categoryId={catId!}
          teamId={adjustTeam}
          onClose={() => {
            setAdjustDialog(false);
            setAdjustTeam(null);
          }}
        />

        <ManualMatchDialog
          // A fresh mount per open, so the form always starts from whatever
          // that open seeded it with — empty, or the deadlocked pair.
          key={`${manualDialog}-${deciderSeed?.home ?? ""}-${deciderSeed?.away ?? ""}`}
          open={manualDialog}
          teams={approvedTeams}
          orgId={orgId!}
          eventId={eventId}
          categoryId={catId!}
          groups={isHybrid ? groupNames(config) : []}
          courts={courts}
          decider={deciderSeed ?? undefined}
          pending={addManual.isPending}
          onClose={closeManual}
          onSubmit={(payload) => addManual.mutate(payload)}
        />

        {eventQuery.data && (
          <ScheduleSettingsDialog
            event={eventQuery.data}
            open={scheduleDialog}
            hasMatches={matches.length > 0}
            pending={generate.isPending}
            seedTeams={engine === "knockout_single" ? approvedTeams : undefined}
            onClose={() => setScheduleDialog(false)}
            onSubmit={(options) => generate.mutate(options)}
          />
        )}

        {isHybrid && (
          <GroupDrawDialog
            open={drawDialog}
            teams={approvedTeams}
            config={config}
            hasMatches={matches.length > 0}
            pending={draw.isPending}
            onClose={() => setDrawDialog(false)}
            onSubmit={(payload) => draw.mutate(payload)}
          />
        )}

        {isHybrid && planQuery.data && (
          <KnockoutPlanDialog
            open={planDialog}
            plan={planQuery.data}
            hasBracket={knockoutTies.length > 0}
            pending={savePlan.isPending || knockout.isPending}
            tz={tz}
            courts={courts}
            onClose={() => setPlanDialog(false)}
            onSubmit={submitPlan}
          />
        )}

        {slotMatch && (
          <SlotTeamsDialog
            open
            match={slotMatch}
            bracket={isHybrid ? knockoutTies : matches}
            teams={slotPool}
            pending={editSlot.isPending || moveSlot.isPending || swapSides.isPending}
            fieldErrors={slotErrors}
            onClose={() => {
              setSlotMatch(null);
              setSlotErrors({});
            }}
            onSubmit={(payload) => editSlot.mutate(payload)}
            onMove={(targetId) => moveSlot.mutate(targetId)}
            onSwapSides={() => swapSides.mutate()}
          />
        )}
        </RaceRouteGuard>
      </div>
    </EventTimezoneProvider>
  );
}

function MatchCard({
  match,
  orgId,
  eventId,
  setBased,
  rubbers,
  knockout,
  phase,
  courts,
  bans,
  sport,
  disciplineRules,
}: {
  match: Match;
  orgId: string;
  eventId: string;
  setBased: boolean;
  /** A squad tie: scored per partai, never as one scoreline. */
  rubbers: boolean;
  /**
   * A tie that must produce a winner — level scores go to penalties. Named for
   * the bracket it started out serving, but a decider owes one too: it is
   * played for the sole purpose of separating two teams.
   */
  knockout: boolean;
  /** "Grup A", "Semifinal" — omitted when it would only repeat the heading. */
  phase?: string;
  /** Named courts to pick from when scheduling; empty falls back to free text. */
  courts: string[];
  /**
   * Passed straight through to MatchCardHeader, which is the one place all six
   * branches below share. No branch reads these — put logic here and it has to
   * be repeated six times.
   */
  bans: DisciplineBan[];
  sport: SportDef | null;
  disciplineRules: DisciplineRules | null;
}) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [showGoals, setShowGoals] = useState(false);

  const del = useMutation({
    mutationFn: () => deleteMatch(orgId, match.id),
    onSuccess: () => {
      toast.success("Pertandingan dihapus");
      qc.invalidateQueries({ queryKey: ["matches", orgId, eventId] });
      qc.invalidateQueries({ queryKey: ["standings", orgId, eventId] });
      qc.invalidateQueries({ queryKey: ["discipline", orgId, eventId] });
    },
    onError: (err) =>
      toast.error(parseApiError(err, "Gagal menghapus pertandingan.").message),
  });

  const removeBtn = (
    <Button
      size="sm"
      variant="ghost"
      onClick={() =>
        void confirm({
          title: "Hapus pertandingan ini?",
          description: "Jadwal dan skor yang sudah diisi ikut terhapus.",
          confirmLabel: "Hapus",
          tone: "danger",
          icon: Trash2,
        }).then((ok) => ok && del.mutate())
      }
      disabled={del.isPending}
      aria-label="Hapus pertandingan"
      title="Hapus pertandingan"
      className="text-muted-foreground hover:text-[var(--danger)]"
    >
      <Trash2 className="h-4 w-4" />
    </Button>
  );

  // Cancelled: read-only. The score row below writes a status along with the
  // score, so leaving it live would let "Selesaikan" un-cancel the fixture
  // through the other endpoint — the two doors would disagree in the UI.
  if (match.status === "cancelled") {
    return (
      <Card className="min-w-0 p-3 opacity-60">
        <MatchCardHeader
          orgId={orgId}
          eventId={eventId}
          match={match}
          knockout={knockout}
          phase={phase}
          bans={bans}
          sport={sport}
          disciplineRules={disciplineRules}
        />
        <div className="mt-3 flex items-center gap-3 text-sm text-muted-foreground">
          <span className="min-w-0 flex-1 text-right font-medium">
            <span className="block truncate">{sideLabel(match, "home")}</span>
            <TeamTags tags={match.home_team?.tags} />
          </span>
          <span className="text-xs">
            {match.home_score !== null && match.away_score !== null
              ? `${match.home_score}–${match.away_score}`
              : "vs"}
          </span>
          <span className="min-w-0 flex-1 font-medium">
            <span className="block truncate">{sideLabel(match, "away")}</span>
            <TeamTags tags={match.away_team?.tags} />
          </span>
          {removeBtn}
        </div>
      </Card>
    );
  }

  // Walkover (bye): one team present, no opponent, already settled. The
  // "Menang WO" badge in the header says so — no second label here.
  if (match.home_team && !match.away_team && match.status === "finished") {
    return (
      <Card className="min-w-0 p-3 text-sm">
        <MatchCardHeader
          orgId={orgId}
          eventId={eventId}
          match={match}
          knockout={knockout}
          phase={phase}
          bans={bans}
          sport={sport}
          disciplineRules={disciplineRules}
        />
        <div className="mt-3 flex items-center gap-3">
          <span className="min-w-0 flex-1 font-semibold">
            <span className="block truncate">{match.home_team.name}</span>
            <TeamTags tags={match.home_team.tags} />
          </span>
          {removeBtn}
        </div>
      </Card>
    );
  }

  // A slot still awaiting an earlier result — teams TBD, but it can still be scheduled.
  if (!match.home_team || !match.away_team) {
    return (
      <Card className="min-w-0 p-3">
        <MatchCardHeader
          orgId={orgId}
          eventId={eventId}
          match={match}
          knockout={knockout}
          phase={phase}
          bans={bans}
          sport={sport}
          disciplineRules={disciplineRules}
        />
        <div className="mt-3 flex items-center gap-3 text-sm text-muted-foreground">
          <span className="min-w-0 flex-1 text-right font-medium">
            {/*
              "Pemenang P5" where the server can say which tie feeds this side,
              "TBD" only where genuinely nothing is known. Both come from
              sideLabel() rather than being spelled here: five surfaces print
              this and a second spelling is five chances to drift.
            */}
            <span className="block truncate">{sideLabel(match, "home")}</span>
            <TeamTags tags={match.home_team?.tags} />
          </span>
          <span className="text-xs">menunggu hasil sebelumnya</span>
          <span className="min-w-0 flex-1 font-medium">
            <span className="block truncate">{sideLabel(match, "away")}</span>
            <TeamTags tags={match.away_team?.tags} />
          </span>
        </div>
        <div className="mt-3 flex items-start justify-between gap-2 border-t border-border pt-3">
          <MatchScheduleEditor orgId={orgId} eventId={eventId} match={match} courts={courts} />
          {removeBtn}
        </div>
      </Card>
    );
  }

  // A squad tie (badminton beregu & co): several partai, each scored per set,
  // and the tie's own scoreline is what they add up to. Checked before the
  // plain set-based branch, which such a category would otherwise fall into.
  if (rubbers) {
    return (
      <Card className={cn("min-w-0 p-3", showGoals && "xl:col-span-2")}>
        <MatchCardHeader
          orgId={orgId}
          eventId={eventId}
          match={match}
          knockout={knockout}
          phase={phase}
          bans={bans}
          sport={sport}
          disciplineRules={disciplineRules}
        />
        <div className="mt-3">
          <MatchScheduleEditor orgId={orgId} eventId={eventId} match={match} courts={courts} />
        </div>
        <div className="mt-3 border-t border-border pt-3">
          <RubberScoreEditor orgId={orgId} eventId={eventId} match={match} />
        </div>
        <div className="mt-2 flex items-center justify-end border-t border-border pt-2">
          {removeBtn}
        </div>
      </Card>
    );
  }

  // Set-based sports (volleyball/badminton/padel): score per set.
  if (setBased) {
    return (
      <Card className={cn("min-w-0 p-3", showGoals && "xl:col-span-2")}>
        <MatchCardHeader
          orgId={orgId}
          eventId={eventId}
          match={match}
          knockout={knockout}
          phase={phase}
          bans={bans}
          sport={sport}
          disciplineRules={disciplineRules}
        />
        <div className="mt-3">
          <MatchScheduleEditor orgId={orgId} eventId={eventId} match={match} courts={courts} />
        </div>
        <div className="mt-3 border-t border-border pt-3">
          <SetScoreEditor
            gateway={organizerResultGateway(orgId, eventId, match.id)}
            match={match}
          />
        </div>
        <div className="mt-2 border-t border-border pt-2">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setShowGoals((v) => !v)}
              >
                <Goal className="h-4 w-4" />
                Statistik pemain
              </Button>
              {removeBtn}
            </div>
          </div>
          {showGoals && (
            <MatchStatsEditor
              gateway={organizerStatsGateway(orgId, eventId, match.id)}
              match={match}
              sport={sport}
            />
          )}
        </div>
      </Card>
    );
  }

  return (
    // Opening the stat editor needs the full row; a half-width card squashes it.
    <Card className={cn("min-w-0 p-3", showGoals && "xl:col-span-2")}>
      <MatchCardHeader
        orgId={orgId}
        eventId={eventId}
        match={match}
        knockout={knockout}
        phase={phase}
        bans={bans}
        sport={sport}
        disciplineRules={disciplineRules}
      />
      <div className="mt-3">
        <MatchScheduleEditor orgId={orgId} eventId={eventId} match={match} courts={courts} />
      </div>
      <div className="mt-3 border-t border-border pt-3">
        <GoalScoreEditor
          gateway={organizerResultGateway(orgId, eventId, match.id)}
          match={match}
          knockout={knockout}
          actions={
            <>
              {removeBtn}
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowGoals((v) => !v)}
                aria-label="Statistik pemain"
                title="Statistik pemain"
              >
                <Goal className="h-4 w-4" />
              </Button>
            </>
          }
        />
      </div>
      {showGoals && (
        <MatchStatsEditor
          gateway={organizerStatsGateway(orgId, eventId, match.id)}
          match={match}
          sport={sport}
        />
      )}
    </Card>
  );
}
