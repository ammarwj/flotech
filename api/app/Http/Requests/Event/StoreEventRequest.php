<?php

namespace App\Http\Requests\Event;

use App\Services\Catalog;
use App\Support\CertificateNumber;
use App\Support\DisciplineRules;
use App\Support\MatchClockRules;
use App\Support\SquadRules;
use DateTimeZone;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class StoreEventRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'name' => ['required', 'string', 'max:255'],
            // Which paid credit to spend. Optional — the controller falls back to
            // the oldest unspent one. Ownership and state are checked there,
            // since both need the organization.
            'plan_order_id' => ['nullable', 'uuid'],
            'slug' => ['nullable', 'string', 'max:100', 'alpha_dash'],
            // Which rail this event sells on. Absent = the column default
            // (`gateway`), exactly how every event behaved before the column
            // existed. Whether this org and this plan may actually use the
            // chosen rail is EventController::paymentMethodFor()'s job — it
            // needs the claimed plan, which only exists inside the transaction.
            'payment_method' => ['sometimes', Rule::in(['gateway', 'manual'])],
            'sport_type' => ['required', Rule::in(Catalog::sportSlugs())],
            'start_date' => ['required', 'date'],
            'end_date' => ['required', 'date', 'after_or_equal:start_date'],
            // The venue's zone; kickoff times typed by the organizer mean this
            // zone. Absent = the column default (Asia/Jakarta).
            'timezone' => ['nullable', 'string', Rule::in(DateTimeZone::listIdentifiers())],
            'registration_open' => ['nullable', 'date'],
            'registration_close' => ['nullable', 'date', 'after_or_equal:registration_open'],
            'location_name' => ['nullable', 'string', 'max:255'],
            'location_address' => ['nullable', 'string'],
            'courts' => ['nullable', 'array', 'max:50'],
            'courts.*' => ['string', 'max:255'],
            // Rich text. Sanitised by the mutator on the Event model, so no HTML
            // rule here — same call as `body` on BlogPostRequest.
            'description' => ['nullable', 'string'],
            'banner_url' => ['nullable', 'string'],
            // Competition rules, namespaced because this column will get
            // neighbours. A cleared field arrives as null and means "follow the
            // sport default" — DisciplineRules::clean() is what honours that.
            'rules_config' => ['sometimes', 'nullable', 'array'],
            'rules_config.discipline' => ['sometimes', 'nullable', 'array'],
            ...DisciplineRules::validationRules('rules_config.discipline.'),
            // Bentuk nomor sertifikat event ini. Kolom sendiri, BUKAN namespace
            // di `rules_config`: yang itu aturan pertandingan yang di-merge per
            // namespace dan punya lapis default cabang, sementara ini satu
            // string yang tidak diwarisi dari mana pun selain default platform.
            ...CertificateNumber::validationRules(),
            // No `ticket_buyer_phone` here, deliberately — unlike the numbering
            // format above, which both doors accept. A brand-new event has no
            // ticket categories yet, so there is no checkout to configure and
            // the create form never asks; the column's own default (`optional`)
            // is the answer until the organizer changes it on the tickets page.

            // Berapa babak dan berapa lama, di atas default cabangnya. Field yang
            // dikosongkan datang absen (bukan null), dan MatchClockRules::clean()
            // yang menjatuhkannya kembali ke lapis cabang.
            'rules_config.clock' => ['sometimes', 'nullable', 'array'],
            ...MatchClockRules::validationRules('rules_config.clock.'),

            // Berapa pemain inti & cadangan di team sheet, di atas default
            // cabangnya. Bentuk dan alasan yang sama dengan blok `clock`.
            'rules_config.squad' => ['sometimes', 'nullable', 'array'],
            ...SquadRules::validationRules('rules_config.squad.'),
            // Security deposit: flat per event, no sport layer to fall back to,
            // so an empty field just means 0 / feature off rather than "inherit".
            'rules_config.deposit' => ['sometimes', 'nullable', 'array'],
            'rules_config.deposit.amount' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'rules_config.deposit.yellow_deduction' => ['sometimes', 'nullable', 'integer', 'min:0'],
            'rules_config.deposit.red_deduction' => ['sometimes', 'nullable', 'integer', 'min:0'],
            // Whether a squad-type entry must carry at least one player row /
            // one official row before it is accepted. Flat per event, no
            // sport layer to fall back to — same shape as `deposit` above.
            // Singles/doubles are unaffected: their roster is already
            // mandatory via EventCategory::rosterSize(), which this ignores.
            'rules_config.registration' => ['sometimes', 'nullable', 'array'],
            'rules_config.registration.require_players' => ['sometimes', 'nullable', 'boolean'],
            'rules_config.registration.require_officials' => ['sometimes', 'nullable', 'boolean'],
            // Format, bracket config, fee and team cap live on each category.
            // `required` normally, because a competition event with no
            // category is an event nothing can be entered in — but two sports
            // have no competition categories at all: a fun run's own live in
            // `race_categories`, and an Acara Umum takes no entrant whatsoever.
            // Demanding one would make both impossible to create.
            //
            // Asked through `Catalog::isCompetitive()` rather than
            // `scoringOf() === 'none'`, which is what this read until there was
            // a fourth value: that spelling is the negation its docblock warns
            // about, and it would have demanded a competition category from an
            // event that can never have one. Read off the payload rather than a
            // stored row — this is the create path, there is no event yet, and
            // `sport_type` is required above so it is always there to read.
            ...EventCategoryRules::make(
                Catalog::isCompetitive($this->input('sport_type')) ? 'required' : 'nullable',
            ),
        ];
    }

    /**
     * Qualification rules that span two fields of a hybrid category — see
     * EventCategoryRules::after().
     *
     * @return array<int, callable>
     */
    public function after(): array
    {
        return [EventCategoryRules::after($this)];
    }
}
