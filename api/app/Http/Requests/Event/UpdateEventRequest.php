<?php

namespace App\Http\Requests\Event;

use App\Models\Event;
use App\Services\Catalog;
use App\Support\CertificateNumber;
use App\Support\DisciplineRules;
use App\Support\MatchClockRules;
use App\Support\SquadRules;
use DateTimeZone;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class UpdateEventRequest extends FormRequest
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
            'name' => ['sometimes', 'string', 'max:255'],
            'sport_type' => ['sometimes', Rule::in(Catalog::sportSlugs())],
            // `status` is intentionally not here: transitions run through
            // EventController@updateStatus, which enforces Event::TRANSITIONS.
            // Accepting it on the form save would let a caller jump straight to
            // `finished` — and that pays the organizer out.
            // Same as the store request; see there. Switching rails is allowed
            // with orders already outstanding — each order snapshots its own
            // method, so nothing already issued changes.
            'payment_method' => ['sometimes', Rule::in(['gateway', 'manual'])],
            'start_date' => ['sometimes', 'date'],
            'end_date' => ['sometimes', 'date', 'after_or_equal:start_date'],
            'timezone' => ['sometimes', 'string', Rule::in(DateTimeZone::listIdentifiers())],
            'registration_open' => ['nullable', 'date'],
            'registration_close' => ['nullable', 'date'],
            'location_name' => ['nullable', 'string', 'max:255'],
            'location_address' => ['nullable', 'string'],
            'courts' => ['nullable', 'array', 'max:50'],
            'courts.*' => ['string', 'max:255'],
            // Rich text; see the store request.
            'description' => ['nullable', 'string'],
            'banner_url' => ['nullable', 'string'],
            // Same shape as the store request. The controller merges this into
            // the stored column per namespace rather than replacing it, so a
            // form that only knows about `discipline` can't wipe its neighbours.
            'rules_config' => ['sometimes', 'nullable', 'array'],
            'rules_config.discipline' => ['sometimes', 'nullable', 'array'],
            ...DisciplineRules::validationRules('rules_config.discipline.'),
            // Satu ejaan untuk kedua pintu — lihat catatan di store request.
            ...CertificateNumber::validationRules(),
            // Apakah checkout tiket menanyakan No. HP pembeli, dan apakah
            // wajib. Katalognya `Event::TICKET_PHONE_MODES`, dan nilai di luar
            // itu ditolak di sini alih-alih dibiarkan tersimpan: kolomnya cuma
            // string, jadi salah ketik akan tersimpan sukses lalu
            // `ticketPhoneMode()` menjatuhkannya ke `optional` — setelan yang
            // tampak tersimpan dengan toast hijau lalu tidak pernah berlaku
            // (bentuk bug yang sama dengan `plan_features.feature_key`).
            //
            // `sometimes`: panel di halaman tiket mengirim field ini saja, dan
            // form event tidak mengirimnya sama sekali.
            'ticket_buyer_phone' => ['sometimes', Rule::in(Event::TICKET_PHONE_MODES)],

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
            // Categories are only touched when the client sends them; the
            // controller full-replaces the list when present.
            ...EventCategoryRules::make('sometimes'),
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
