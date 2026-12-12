<?php

namespace App\Http\Resources;

use App\Models\Event;
use App\Services\Catalog;
use App\Services\PaymentRails;
use App\Services\PlanGate;
use App\Support\RegistrationForm;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * Public-facing event payload for the landing page (no private fields).
 *
 * @mixin Event
 */
class PublicEventResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        // Read once for the whole payload: the roster maps every player and
        // every official through it, and forEvent() would otherwise re-parse
        // the same JSON column for each one.
        $form = RegistrationForm::forEvent($this->resource);

        return [
            'id' => $this->id,
            'name' => $this->name,
            'slug' => $this->slug,
            'sport_type' => $this->sport_type,
            'sport' => $this->sportDefinition(),
            'status' => $this->status,
            'start_date' => $this->start_date?->toDateString(),
            'end_date' => $this->end_date?->toDateString(),
            // Kickoff times are UTC on the wire; this is the zone they mean.
            'timezone' => $this->timezone,
            'registration_open' => $this->registration_open,
            'registration_close' => $this->registration_close,
            // The *effective* answer, schedule AND entitlement, combined here
            // rather than client-side: PublicEventController::register() asks
            // the plan before the window for a reason, and a visitor reading
            // only the window got a live "Daftar" button that 422'd on submit.
            // Two readers of one rule drift, and the drift looks like a working
            // form — the same bug shape as effective_payment_method.
            //
            // Unlike EventResource this publishes no raw `plan`: a visitor has
            // no use for the catalogue, and a second field is a second thing to
            // read by mistake.
            'registration_is_open' => $this->registrationIsPubliclyOpen(),
            // Whether this event has a public registration form *at all*, which
            // is not the same question as whether it is open right now.
            //
            // The pair exists because the page says something different about
            // each: a closed window earns "Pendaftaran ditutup", and an event
            // that never offered the form earns silence — nothing was ever
            // closed, and announcing a door that does not exist is noise at
            // best. Deriving this from the plan client-side is what the
            // `registration_is_open` docblock refuses; a second boolean the
            // server already knows is the cheaper answer.
            //
            // **Two halves, and the sport is the one added last.** The plan
            // alone answered this until `scoring: 'ticket'` existed, and it was
            // the same answer for twelve sports — every one of them had some
            // form for the plan to gate. An Acara Umum has none: no
            // `event_categories`, no `race_categories`, nothing for
            // `/register` to render. On a plan that grants
            // `online_registration` the plan half says true, so the page put up
            // "Pendaftaran ditutup" over an event that was never open and never
            // could be — the exact noise this field exists to prevent, arriving
            // through the field itself. `takesEntrants()` is the same reader
            // `registrationIsPubliclyOpen()` uses, so the two cannot disagree
            // about whether the door exists.
            'online_registration_enabled' => Catalog::takesEntrants($this->sport_type)
                && app(PlanGate::class)->allows($this->resource, 'online_registration'),
            // This event presents itself as its own site: the page drops the
            // "Didukung flo-event" back-link and the platform footer, and the
            // catalogue does not list it.
            //
            // Published rather than derived client-side from a hostname, for the
            // reason `registration_is_open` gives at length: the page is served
            // on two hosts and the one answer has to come from one place.
            // Reading `window.location` instead would also be wrong twice over —
            // it mismatches on the server render, and an event with a live
            // domain is white-labelled on BOTH hosts, including the
            // `/{org}/{event}` URL that still resolves.
            'white_label' => $this->isWhiteLabel(),
            // The *shape* of the form, which the public register page has to
            // have to render itself. The answers given to it stay organizer-side
            // — see the roster below, trimmed for the same reason: an address or
            // an ID number is exactly the class of field this resource filters.
            'registration_form' => $form->toArray(),
            'location_name' => $this->location_name,
            'location_address' => $this->location_address,
            'description' => $this->description,
            'banner_url' => $this->banner_url,
            // Each category runs its own format at its own price.
            'categories' => EventCategoryResource::collection($this->whenLoaded('categories')),
            'tickets_on_sale' => $this->ticketCategories()->where('is_active', true)->exists(),
            // Apakah checkout menanyakan No. HP pembeli, dan apakah wajib.
            //
            // Terbit ke pengunjung — beda dari `plan` di atas — karena form
            // pembeli yang merender pertanyaannya, dan ini bentuk form itu
            // (sama seperti `registration_form` di sebelahnya). Diturunkan di
            // server lewat `ticketPhoneMode()`, bukan disusun klien dari kolom
            // lain: pembaca kedua atas satu aturan adalah bug
            // `effective_payment_method`, dan di sini bentuknya field yang
            // tampil opsional lalu 422 saat submit.
            'ticket_buyer_phone' => $this->ticketPhoneMode(),
            // UI-only: whether the checkout/register flow must show the
            // channel picker before paying. The money decision is still made
            // exactly once, in destinationFor() when the order is written —
            // this never substitutes for it.
            'requires_payment_channel' => app(PaymentRails::class)->methodFor($this->resource) === 'gateway',
            'organization' => [
                'name' => $this->organization?->name,
                'slug' => $this->organization?->slug,
                'logo_url' => $this->organization?->logo_url,
            ],
            'sponsors' => $this->whenLoaded('sponsors', fn () => $this->sponsors->map(fn ($s) => [
                'id' => $s->id,
                'name' => $s->name,
                'logo_url' => $s->logo_url,
                'website_url' => $s->website_url,
                'tier' => $s->tier,
            ])),
            'photos' => $this->whenLoaded('photos', fn () => $this->photos->map(fn ($p) => [
                'id' => $p->id,
                'album' => $p->album,
                'photo_url' => $p->photo_url,
                'caption' => $p->caption,
            ])),
            'approved_teams_count' => $this->teams()->where('status', 'approved')->count(),
            'approved_teams' => $this->whenLoaded('teams', fn () => $this->teams->map(fn ($t) => [
                'id' => $t->id,
                'name' => $t->name,
                'logo_url' => $t->logo_url,
                // Which competition they entered, and — in a hybrid — which
                // group they were drawn into. Both are already published by the
                // schedule and the standings; carrying them here is what lets a
                // roster say what it is a roster *of*.
                'category' => $t->relationLoaded('category') && $t->category ? [
                    'id' => $t->category->id,
                    'name' => $t->category->name,
                    'slug' => $t->category->slug,
                    'participant_type' => $t->category->participant_type,
                ] : null,
                'group_name' => $t->group_name,
                // Two scopes of the same answers, paired with their labels —
                // see RegistrationForm::publicAnswers() and the class docblock
                // for why `show_on_card` and `show_in_detail` are independent
                // flags. `card_fields` is what the dense squad-list card has
                // room for; `custom_fields` (unchanged key, for the roster
                // dialog a card opens into) is the fuller set. Everything else
                // the organizer asked stays organizer-side.
                'card_fields' => $form->publicAnswers('team', $t->custom_fields, 'card'),
                'custom_fields' => $form->publicAnswers('team', $t->custom_fields, 'detail'),
                // Roster is public, but only the on-pitch fields — no birth dates
                // or contact details.
                'players' => $t->relationLoaded('players') ? $t->players->map(fn ($p) => [
                    'id' => $p->id,
                    'full_name' => $p->full_name,
                    'jersey_number' => $p->jersey_number,
                    'position' => $p->position,
                    'photo_url' => $p->photo_url,
                    'custom_fields' => $form->publicAnswers('player', $p->custom_fields, 'detail'),
                ])->values() : null,
                // The bench is public for the same reason the roster is, and
                // holds nothing private either — name, role, photo.
                'officials' => $t->relationLoaded('officials') ? $t->officials->map(fn ($o) => [
                    'id' => $o->id,
                    'full_name' => $o->full_name,
                    'role' => $o->role,
                    'photo_url' => $o->photo_url,
                    'custom_fields' => $form->publicAnswers('official', $o->custom_fields, 'detail'),
                ])->values() : null,
            ])),
        ];
    }
}
