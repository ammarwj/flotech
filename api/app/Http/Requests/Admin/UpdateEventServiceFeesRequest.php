<?php

namespace App\Http\Requests\Admin;

use App\Services\PlatformSettings;
use App\Support\ServiceFees;
use Illuminate\Foundation\Http\FormRequest;

/**
 * Per-event overrides of the three participant-paid platform margins.
 *
 * > **Invariant: `nullable` is load-bearing, and empty string is normalized to
 * > null.** `null` means "inherit the platform rate" and `0` means "charge
 * > nothing" — two different answers that must stay tellable apart all the way
 * > from the form to the column. An empty text field posts `''`, which
 * > `numeric` would reject and a cast would turn into `0`: either way the
 * > admin's "clear this override" becomes something else. prepareForValidation()
 * > is where that is settled, once, for all three keys.
 *
 * Bounds are read from PlatformSettings::definitions() — the same source the
 * platform-wide fields use — so an event can never be priced outside what the
 * global setting allows.
 */
class UpdateEventServiceFeesRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    protected function prepareForValidation(): void
    {
        $merge = [];

        foreach (ServiceFees::OVERRIDABLE as $key) {
            if ($this->exists($key) && $this->input($key) === '') {
                $merge[$key] = null;
            }
        }

        if ($merge !== []) {
            $this->merge($merge);
        }
    }

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        $definitions = PlatformSettings::definitions();
        $rules = [];

        foreach (ServiceFees::OVERRIDABLE as $key) {
            $rules[$key] = [
                // `present` with `nullable`: the dialog sends all three every
                // time, and absence would otherwise be a third meaning next to
                // null and 0. Clearing one field must not depend on which other
                // fields happened to be filled in.
                'present',
                'nullable',
                'numeric',
                'min:'.($definitions[$key]['min'] ?? 0),
                'max:'.($definitions[$key]['max'] ?? 100_000),
            ];
        }

        return $rules;
    }

    /**
     * @return array<string, string>
     */
    public function attributes(): array
    {
        $definitions = PlatformSettings::definitions();
        $out = [];

        foreach (ServiceFees::OVERRIDABLE as $key) {
            $out[$key] = strtolower($definitions[$key]['label'] ?? $key);
        }

        return $out;
    }
}
