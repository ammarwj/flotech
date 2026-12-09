<?php

namespace App\Support;

use App\Models\Event;
use App\Services\PaymentFeeCalculator;
use App\Services\PlatformSettings;

/**
 * The single answer to "what platform margin applies to this payment?".
 *
 * The rate is a platform setting (/admin/settings), but a super admin may price
 * one event differently — a festival selling 40.000 tickets does not carry the
 * same per-ticket margin as a club tournament. Both halves of that rule live
 * here: `rateFor()` reads the event's override and falls back to the platform
 * rate, and nothing else is allowed to read either side on its own. Two readers
 * of one rule drift, and the drift here is the worst shape it takes — the
 * channel picker quotes one number and the order path charges another.
 *
 * > **Invariant: `null` on the event means inherit, and `0` does not.** The
 * > columns are nullable precisely so an event that was never priced keeps
 * > following the platform rate, while an event deliberately set to free stays
 * > free. Anything reading these columns must distinguish the two — a `?:` or a
 * > `??= 0` collapses them and silently makes every un-priced event free.
 *
 * > **Invariant: only the three PARTICIPANT margins are overridable.**
 * > `AUDIENCE_ORGANIZER` has no event column, because a plan is bought before
 * > the event it will be spent on exists (see the "order lunas adalah KREDIT"
 * > invariant). `OVERRIDABLE` is what spells that out, and `rateFor()` returns
 * > the platform rate for anything outside it rather than throwing — a new
 * > audience must not be able to break checkout by merely existing.
 */
class ServiceFees
{
    /**
     * The audiences an event may override, each one also the `events` column
     * name. One spelling for the setting key and the column, so there is no
     * mapping to keep in step.
     *
     * @var list<string>
     */
    public const OVERRIDABLE = [
        PaymentFeeCalculator::AUDIENCE_TICKET,
        PaymentFeeCalculator::AUDIENCE_REGISTRATION,
        PaymentFeeCalculator::AUDIENCE_RACE_ENTRY,
    ];

    /**
     * The per-unit rate for this audience, for this event.
     *
     * `$event` is nullable because two flows genuinely have no event: the plan
     * checkout, and the fee preview asked before an event is known. Both get
     * the platform rate, which is what they would have got before per-event
     * pricing existed.
     */
    public static function rateFor(string $audience, ?Event $event = null): float
    {
        if ($event && in_array($audience, self::OVERRIDABLE, true)) {
            $override = $event->getAttribute($audience);

            if ($override !== null) {
                return (float) $override;
            }
        }

        return (float) PlatformSettings::get($audience);
    }

    /**
     * This event's raw overrides, for the admin UI — `null` per key where the
     * event inherits. Published alongside the effective platform rate so the
     * dialog can show what an empty field will actually charge.
     *
     * @return array<string, float|null>
     */
    public static function overridesOf(Event $event): array
    {
        $out = [];

        foreach (self::OVERRIDABLE as $audience) {
            $value = $event->getAttribute($audience);
            $out[$audience] = $value === null ? null : (float) $value;
        }

        return $out;
    }

    /** The platform-wide rates the overrides above fall back to. */
    public static function platformRates(): array
    {
        $out = [];

        foreach (self::OVERRIDABLE as $audience) {
            $out[$audience] = (float) PlatformSettings::get($audience);
        }

        return $out;
    }
}
