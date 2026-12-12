<?php

namespace App\Mail;

use App\Models\EventBroadcastRecipient;
use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Mail\Mailable;
use Illuminate\Mail\Mailables\Content;
use Illuminate\Mail\Mailables\Envelope;
use Illuminate\Queue\SerializesModels;

/**
 * One organizer announcement, to one participant.
 *
 * ShouldQueue like every other Mailable here, and dispatched from inside
 * SendBroadcastEmailJob with `sendNow()` for the reason written there: the row
 * may only be marked sent once the transport has taken it.
 *
 * **The subject is the organizer's own text**, so it is passed through
 * untouched apart from the length cap the FormRequest applies.
 *
 * **The body is already-sanitised HTML** — `EventBroadcast::body()` runs
 * HtmlSanitizer on write, the same guarantee `events.description` and blog posts
 * carry — so the view prints the column raw and there is nothing to escape here.
 * That is load-bearing in this direction too: Laravel's mail renderer leaves
 * `html_input` at `allow`, so if anything ever writes to that column without
 * passing the mutator, whatever it holds goes out as markup.
 */
class EventBroadcastMail extends Mailable implements ShouldQueue
{
    use Queueable, SerializesModels;

    public function __construct(public EventBroadcastRecipient $recipient) {}

    public function envelope(): Envelope
    {
        return new Envelope(subject: $this->recipient->broadcast->subject);
    }

    public function content(): Content
    {
        $broadcast = $this->recipient->broadcast;
        $event = $broadcast->event;
        $organization = $event?->organization;

        return new Content(
            markdown: 'mail.event-broadcast',
            with: [
                'recipient' => $this->recipient,
                'broadcast' => $broadcast,
                'event' => $event,
                // Why this person is reading it. Not decoration: an announcement
                // with no stated reason for arriving is the difference between
                // mail somebody signed up for and mail a filter learns to bin.
                'organization' => $organization,
                // Where to go INSTEAD of replying. The From address is the
                // platform's, and nobody reads the mailbox behind it, so an
                // invitation to reply sends a participant's question somewhere
                // it will never be answered — worse than saying nothing, because
                // they stop looking for the real channel.
                //
                // It points at the event page, and the copy promises only what
                // that page actually holds: the organizer's own contacts live on
                // the organizer PROFILE, behind the `organizer_profile`
                // entitlement that Pro does not carry, so "contact the organizer
                // here" would be a promise most events cannot keep.
                //
                // Null when either slug is missing: a half-built URL 404s at the
                // one moment the reader was told to trust it.
                'eventUrl' => $organization?->slug && $event?->slug
                    ? rtrim((string) config('app.frontend_url'), '/').'/'.$organization->slug.'/'.$event->slug
                    : null,
            ],
        );
    }
}
