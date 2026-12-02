<?php

namespace App\Http\Requests\Certificate;

use App\Support\CertificateNumber;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

class GenerateCertificatesRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * Drop the blank `number` keys before anything looks at them.
     *
     * `distinct` is what forces this: a batch of two hundred auto-numbered
     * recipients arrives from the form as two hundred empty strings, and
     * `distinct` reads those as duplicates of each other — so the normal case
     * would be rejected by the rule that exists to protect the hand-typed one.
     * Trimming here also means the service and the validator agree on what
     * "typed" means, instead of each deciding for itself.
     */
    protected function prepareForValidation(): void
    {
        $recipients = $this->input('recipients');

        if (! is_array($recipients)) {
            return;
        }

        $this->merge([
            'recipients' => array_map(function ($recipient) {
                if (! is_array($recipient)) {
                    return $recipient;
                }

                if (! array_key_exists('number', $recipient)) {
                    return $recipient;
                }

                $number = is_string($recipient['number']) ? trim($recipient['number']) : $recipient['number'];

                if ($number === null || $number === '') {
                    unset($recipient['number']);

                    return $recipient;
                }

                $recipient['number'] = $number;

                return $recipient;
            }, $recipients),
        ]);
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'certificate_template_id' => ['required', 'uuid'],
            'award_title' => ['required', 'string', 'max:120'],

            'recipients' => ['required', 'array', 'min:1', 'max:500'],
            'recipients.*.type' => ['required', Rule::in(['team', 'player'])],
            'recipients.*.id' => ['required', 'uuid'],

            /*
             * The number for this one recipient, typed by hand. Absent or blank
             * means "mint it from the event's format" — which is the normal
             * case, so it is `nullable` and not a mode flag.
             *
             * Three rules, and each one closes a hole the others leave open:
             *
             *  - `unique` against the column, because the index behind it is a
             *    500, not a message — an organizer re-typing a number they
             *    already used is an ordinary mistake and has to come back as a
             *    field error.
             *  - `distinct`, because `unique` only sees rows that already
             *    exist: two identical numbers inside ONE payload both pass it,
             *    and the second insert then hits the index with the first half
             *    of the batch already issued.
             *  - the character rule, because this number is a URL segment
             *    (`/verify/{number}`) and a filename inside the zip. `/` is
             *    deliberately allowed — `001/JUARA/XII/2026` is the shape being
             *    asked for — which is why the verify routes are spelled
             *    catch-all. It also catches a FORMAT typed here, which is the
             *    mistake this field invites.
             *
             * The closure runs BEFORE `distinct`/`unique`, and the order is
             * load-bearing: Laravel stops at the first failing rule, and a
             * format pasted onto two recipients is two identical strings — so
             * with `distinct` in front, the one message that explains the
             * mistake ("this box takes a finished number, the format lives on
             * the event") is never the one shown. The organizer is told their
             * number is a duplicate instead, which is true and useless. That is
             * exactly what happened in testing.
             */
            'recipients.*.number' => [
                'nullable',
                'string',
                'max:120',
                function (string $attribute, mixed $value, callable $fail): void {
                    $number = is_string($value) ? trim($value) : '';

                    if ($number === '') {
                        return;
                    }

                    /*
                     * A format typed where a number belongs.
                     *
                     * This happens, and the failure it causes says nothing
                     * useful: `sertifku-{SEQ}` on two recipients is two
                     * identical strings, so the organizer is told their number
                     * is a duplicate — true, and no help at all in working out
                     * that this box never expands tokens. The format belongs to
                     * the event; this field is one literal number for one
                     * recipient. Caught on the brace rather than on `{SEQ}`
                     * specifically, because every near-miss (`{no urut}`,
                     * `{nomor}`) is the same mistake.
                     */
                    if (str_contains($number, '{')) {
                        $fail('Kolom ini diisi nomor jadi, bukan format. '
                            .'Untuk penomoran otomatis, atur formatnya di Sertifikat → tab '
                            .'Pengaturan, lalu kosongkan kolom ini.');

                        return;
                    }

                    if (! CertificateNumber::isPrintable($number)) {
                        $fail('Nomor sertifikat tidak boleh memuat spasi atau karakter \\ ? # % & " \' < >.');
                    }
                },
                'distinct',
                Rule::unique('certificates', 'certificate_number'),
            ],

            // Only honoured when the plan includes `certificate_email`; the
            // controller rejects it otherwise rather than silently ignoring it.
            'send_email' => ['nullable', 'boolean'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            // Laravel's own wording here reads "The recipients.0.number field
            // has a duplicate value" — it names an array index nobody can see
            // and says nothing about what to do. These are rendered next to the
            // recipient's own row, so they can simply say what is wrong.
            'recipients.*.number.distinct' => 'Nomor ini dipakai dua kali di daftar penerima. Tiap sertifikat harus bernomor unik.',
            'recipients.*.number.unique' => 'Nomor ini sudah dipakai sertifikat lain.',
            'recipients.*.number.max' => 'Nomor sertifikat maksimal 120 karakter.',
        ];
    }
}
