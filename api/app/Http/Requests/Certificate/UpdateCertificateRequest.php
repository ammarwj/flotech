<?php

namespace App\Http\Requests\Certificate;

use App\Support\CertificateNumber;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/**
 * Correcting the number on an already-issued certificate.
 *
 * The only field here, and deliberately: nothing else on that row is a mistake
 * anyone can fix in place. `recipient_name`, `team_name` and `field_values` are
 * snapshots whose entire job is to keep saying what the PDF says, `award_title`
 * is half of the unique key that stops a team being handed two "Juara 1", and
 * `pdf_key`/`issued_at` are the service's to write. Each of those already has
 * exactly one writer, and a second writer over a snapshot is the drift the
 * snapshot was taken to prevent — the same reasoning written out for
 * UpdateRaceEntryRequest, which can reach a runner's contact details and none of
 * their money.
 */
class UpdateCertificateRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    protected function prepareForValidation(): void
    {
        if (is_string($this->input('certificate_number'))) {
            $this->merge(['certificate_number' => trim($this->input('certificate_number'))]);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'certificate_number' => [
                'required',
                'string',
                'max:120',
                // Ignoring this row, so saving a certificate without touching
                // its number is not a collision with itself.
                Rule::unique('certificates', 'certificate_number')
                    ->ignore($this->route('certificate'), 'id'),
                function (string $attribute, mixed $value, callable $fail): void {
                    if (! CertificateNumber::isPrintable((string) $value)) {
                        $fail('Nomor sertifikat tidak boleh memuat spasi atau karakter \\ ? # % & " \' < >.');
                    }
                },
            ],
        ];
    }
}
