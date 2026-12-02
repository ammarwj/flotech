<?php

namespace App\Support;

use App\Models\User;

/**
 * The one answer to "is this account online right now?".
 *
 * Presence is derived from `users.last_seen_at`, stamped on every
 * authenticated request by `TrackLastSeen` (throttled to once a minute) — so
 * it is never stored as a boolean, for the same reason suspensions are
 * derived rather than saved: a stored flag outlives the request that set it
 * and ends up claiming someone is online hours after they closed the tab,
 * with nothing to fire a second write.
 *
 * > **Invariant: the window is spelled once.** `ONLINE_MINUTES` used to be a
 * > private constant inside `ActiveSessionResource`, which was correct while
 * > `/admin/active-sessions` was the only reader. `EventOperatorResource` is
 * > the second one, and two copies of the threshold drift silently: the admin
 * > page would say an operator is online while the organizer's own operators
 * > page said they left — one screen contradicting another about the same
 * > person, the same shape of bug as two readers of `stage`. Any further
 * > surface asks here.
 *
 * It is per USER, not per device: JWT access tokens are stateless, so there
 * is no per-token last-used timestamp to read. The badge therefore describes
 * the person, never one specific browser.
 */
class Presence
{
    /** An account counts as online when seen within this many minutes. */
    public const ONLINE_MINUTES = 5;

    public static function isOnline(?User $user): bool
    {
        return $user?->last_seen_at !== null
            && $user->last_seen_at->gt(now()->subMinutes(self::ONLINE_MINUTES));
    }
}
