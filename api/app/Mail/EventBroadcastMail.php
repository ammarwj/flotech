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

        return new Content(
            markdown: 'mail.event-broadcast',
            with: [
                'recipient' => $this->recipient,
                'broadcast' => $broadcast,
                'event' => $broadcast->event,
                // Why this person is reading it. Not decoration: an announcement
                // with no stated reason for arriving is the difference between
                // mail somebody signed up for and mail a filter learns to bin.
                'organization' => $broadcast->event?->organization,
            ],
        );
    }
}
