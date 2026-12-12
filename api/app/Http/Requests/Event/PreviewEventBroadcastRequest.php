<?php

namespace App\Http\Requests\Event;

/**
 * Counting the audience. The letter itself is not written yet — and asking for
 * it here would make the organizer fill the form before they can find out
 * whether anybody is on the other end of it.
 */
class PreviewEventBroadcastRequest extends EventBroadcastRequest
{
    protected function contentPresence(): array
    {
        return ['sometimes', 'nullable'];
    }
}
