<?php

namespace App\Http\Controllers\Concerns;

use App\Models\Event;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;

/**
 * The buyer's phone number, as this event asks for it.
 *
 * `events.ticket_buyer_phone` is read here and nowhere else on the write path.
 * Two doors issue tickets — the public shop and the organizer's box office — and
 * a copy in each would drift the way two readers of `stage` drifted: one door
 * collecting a number the other refuses, over the same event.
 *
 * Not a FormRequest rule, because the request has no event: the two doors
 * resolve theirs differently (slugs on one, tenant scope on the other). Same
 * reason `payment_channel` is enforced in the controller rather than in
 * `PurchaseTicketRequest` — "the only place that knows".
 */
trait ResolvesBuyerPhone
{
    /**
     * The phone to store, or the refusal that stops the order.
     *
     * Three states, two operators on one value:
     *
     * - `off` — **discarded, not refused.** Same call as a hidden
     *   registration-form field, whose answers are dropped on write: a client
     *   still sending one is an old tab or a stale cache, and 422-ing it would
     *   kill a sale over a field the buyer was never shown. Nothing is stored,
     *   so switching the setting off cannot leave numbers arriving behind a
     *   form that stopped asking.
     * - `required` — 422 on the `buyer_phone` field itself, so the form paints
     *   that input instead of raising a toast over a field nobody scrolled to.
     *   **No `errors.feature` key**: with one, `isPlanLimitError()` swallows the
     *   whole thing into a toast — the call already written for `discount_code`
     *   and for `payment_method`.
     * - `optional` — stored when given, null when not.
     *
     * Blank is asked of the TRIMMED value. `"   "` is what an input picks up
     * from a stray keystroke, and a required number three spaces long is this
     * refusal arriving as a stored non-answer.
     */
    protected function buyerPhoneFor(Event $event, ?string $phone): string|JsonResponse|null
    {
        $mode = $event->ticketPhoneMode();

        if ($mode === 'off') {
            return null;
        }

        $trimmed = trim((string) $phone);

        if ($trimmed === '') {
            return $mode === 'required'
                ? ApiResponse::error(
                    'No. HP pembeli wajib diisi.',
                    ['buyer_phone' => ['No. HP wajib diisi untuk event ini.']],
                    422,
                )
                : null;
        }

        return $trimmed;
    }
}
