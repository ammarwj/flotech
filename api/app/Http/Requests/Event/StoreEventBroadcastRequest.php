<?php

namespace App\Http\Requests\Event;

/**
 * Sending it. Both halves of the letter are required here — an empty subject
 * arrives as a blank line in an inbox, and an empty body as a letter that says
 * nothing to people the organizer only gets to interrupt once.
 */
class StoreEventBroadcastRequest extends EventBroadcastRequest
{
    protected function contentPresence(): array
    {
        return ['required'];
    }
}
