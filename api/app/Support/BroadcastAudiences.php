<?php

namespace App\Support;

use App\Models\Event;
use App\Services\Catalog;
use Illuminate\Support\Collection;

/**
 * Who an organizer can write to about one event.
 *
 * Six flat keys — three rails (ticket buyers, teams, runners) times two money
 * states — and "semua" is simply every key the event offers rather than a
 * seventh entry. Flat rather than a `rail` × `payment` pair because a pair needs
 * a rule for how the two combine, and that rule would then live somewhere other
 * than the resolver it governs; here each key owns the query that answers it.
 *
 * The resolver is a closure inside the entry, the LandingMetrics pattern and for
 * the same reason: a `match ($key)` arm that nobody remembered to add does not
 * fail, it silently returns an empty audience, and an announcement that reached
 * nobody looks exactly like one that went out fine. Adding a rail touches this
 * file and the client mirror, nothing else.
 *
 * **The catalog is not serializable** (closures), so cache the resolved
 * addresses if anything ever needs to — never the catalog.
 */
class BroadcastAudiences
{
    /**
     * Statuses a *live* registration can hold, per rail.
     *
     * Dead rows are excluded everywhere, and on `teams` that takes two columns:
     * `teams.status` is the organizer admitting the entry and
     * `teams.payment_status` is whether the money arrived. They are independent
     * — production holds 129 teams that are `rejected` and `paid` — so a letter
     * to "tim yang sudah bayar" that read only the money column would land on
     * entries their organizer already turned down.
     */
    private const LIVE_TEAM_STATUSES = ['pending', 'approved'];

    /**
     * @return array<string, array{
     *   label: string,
     *   group: string,
     *   available: callable(Event): bool,
     *   resolve: callable(Event): array{recipients: Collection<int, array{email: string, name: ?string}>, skipped: int},
     * }>
     */
    public static function all(): array
    {
        return [
            'ticket_buyers_paid' => [
                'label' => 'Pembeli tiket sudah bayar',
                'group' => 'ticket',
                'available' => fn (Event $event): bool => Catalog::sellsTickets($event->sport_type),
                'resolve' => fn (Event $event): array => self::fromOrders($event, ['paid']),
            ],
            'ticket_buyers_unpaid' => [
                'label' => 'Pembeli tiket belum bayar',
                'group' => 'ticket',
                'available' => fn (Event $event): bool => Catalog::sellsTickets($event->sport_type),
                // `pending` only. `expired` and `cancelled` orders released
                // their seats long ago, and a reminder to pay for a seat that is
                // already back on sale is worse than silence; `refunded` is
                // settled in the other direction. An order awaiting verification
                // is still `pending` (there is no status value for it — see
                // HasManualPayment), so it is included here, which is right: the
                // organizer writing about a payment deadline means them too.
                'resolve' => fn (Event $event): array => self::fromOrders($event, ['pending']),
            ],
            'teams_paid' => [
                'label' => 'Tim terdaftar sudah bayar',
                'group' => 'team',
                'available' => fn (Event $event): bool => Catalog::isCompetitive($event->sport_type),
                'resolve' => fn (Event $event): array => self::fromTeams($event, ['paid']),
            ],
            'teams_unpaid' => [
                'label' => 'Tim terdaftar belum bayar',
                'group' => 'team',
                'available' => fn (Event $event): bool => Catalog::isCompetitive($event->sport_type),
                'resolve' => fn (Event $event): array => self::fromTeams($event, ['unpaid']),
            ],
            'runners_paid' => [
                'label' => 'Peserta lomba sudah bayar',
                'group' => 'race',
                // Spelled the way RaceScanController and RaceCategoryController
                // already spell it, rather than growing a third predicate in
                // Catalog beside the three that are there.
                'available' => fn (Event $event): bool => Catalog::scoringOf($event->sport_type) === 'none',
                'resolve' => fn (Event $event): array => self::fromRaceEntries($event, ['paid']),
            ],
            'runners_unpaid' => [
                'label' => 'Peserta lomba belum bayar',
                'group' => 'race',
                'available' => fn (Event $event): bool => Catalog::scoringOf($event->sport_type) === 'none',
                'resolve' => fn (Event $event): array => self::fromRaceEntries($event, ['pending']),
            ],
        ];
    }

    /** @return list<string> */
    public static function keys(): array
    {
        return array_keys(self::all());
    }

    /**
     * The keys this event can actually be written to on — a tournament has no
     * runners and an Acara Umum has no teams.
     *
     * Offered as a filter rather than a refusal: a key the event cannot hold
     * resolves to nobody anyway, but offering it would be a checkbox that
     * reports "0 penerima" with no way to tell "nobody yet" from "never here".
     *
     * @return array<string, array<string, mixed>>
     */
    public static function availableFor(Event $event): array
    {
        return array_filter(
            self::all(),
            fn (array $entry): bool => ($entry['available'])($event),
        );
    }

    public static function label(string $key): ?string
    {
        return self::all()[$key]['label'] ?? null;
    }

    /**
     * Buyers of this event's tickets.
     *
     * `buyer_email` is NOT NULL on the column, so this rail never skips anybody.
     * Distinct is left to the caller's dedupe: one buyer with three orders is
     * one letter, and the unique index enforces that regardless of what any
     * query here returns.
     *
     * @param  list<string>  $statuses
     * @return array{recipients: Collection<int, array{email: string, name: ?string}>, skipped: int}
     */
    private static function fromOrders(Event $event, array $statuses): array
    {
        $rows = $event->ticketOrders()
            ->whereIn('status', $statuses)
            ->get(['buyer_email', 'buyer_name'])
            ->map(fn ($order): array => [
                'email' => (string) $order->buyer_email,
                'name' => $order->buyer_name,
            ]);

        return ['recipients' => $rows, 'skipped' => 0];
    }

    /**
     * Team managers — and this is the rail that cannot reach everybody.
     *
     * `teams` has no email column at all: it stores `contact_phone`, and the
     * address comes from `manager_user_id → users`. An entry the organizer typed
     * in themselves has no account behind it, and in production that is most of
     * them (1415 of 1837 live teams). Those rows are counted as `skipped` rather
     * than dropped quietly, because an organizer who believes a letter reached
     * every team is this feature's worst failure — and nothing on the screen
     * would otherwise say so.
     *
     * @param  list<string>  $paymentStatuses
     * @return array{recipients: Collection<int, array{email: string, name: ?string}>, skipped: int}
     */
    private static function fromTeams(Event $event, array $paymentStatuses): array
    {
        $teams = $event->teams()
            ->whereIn('status', self::LIVE_TEAM_STATUSES)
            ->whereIn('payment_status', $paymentStatuses)
            ->with('manager:id,full_name,email')
            ->get(['id', 'name', 'contact_name', 'manager_user_id', 'status', 'payment_status']);

        $reachable = $teams->filter(fn ($team): bool => filled($team->manager?->email));

        return [
            'recipients' => $reachable->map(fn ($team): array => [
                'email' => (string) $team->manager->email,
                // The contact the organizer knows, falling back to the account
                // holder: a letter addressed "Halo Budi" over a team called
                // "PB Uncrown" reads as meant for them, which is the point.
                'name' => $team->contact_name ?: $team->manager->full_name,
            ])->values(),
            'skipped' => $teams->count() - $reachable->count(),
        ];
    }

    /**
     * Fun run entrants. `race_entries.email` is NOT NULL, so nobody is skipped.
     *
     * `refunded` and `cancelled` are out of both arms for the reason the ticket
     * rails give: the entry is no longer on the start line.
     *
     * @param  list<string>  $statuses
     * @return array{recipients: Collection<int, array{email: string, name: ?string}>, skipped: int}
     */
    private static function fromRaceEntries(Event $event, array $statuses): array
    {
        $rows = $event->raceEntries()
            ->whereIn('status', $statuses)
            ->get(['email', 'full_name'])
            ->map(fn ($entry): array => [
                'email' => (string) $entry->email,
                'name' => $entry->full_name,
            ]);

        return ['recipients' => $rows, 'skipped' => 0];
    }
}
