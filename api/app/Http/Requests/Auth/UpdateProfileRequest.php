<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;

class UpdateProfileRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * Name and phone, and deliberately nothing else.
     *
     * `email` is absent on purpose: it is the login itself and the address
     * every invite is matched against (see `EventOperatorService::accept()`,
     * which pairs an invite to an account by exact address), so changing it
     * has to be its own flow with a verification step. Letting it through here
     * would hand anyone with a borrowed session a way to take the account.
     * `role`, `is_verified` and `default_mode` are all in `$fillable` too and
     * are refused for the same reason — the controller spells out the two
     * columns it writes rather than passing `validated()` through.
     *
     * Same rules as RegisterRequest, kept in sync by hand: an account must not
     * be able to save a name the sign-up form would have rejected.
     *
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'full_name' => ['required', 'string', 'max:255'],
            'phone' => ['required', 'string', 'max:20'],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'full_name.required' => 'Nama wajib diisi.',
            'phone.required' => 'Nomor HP wajib diisi.',
            'phone.max' => 'Nomor HP terlalu panjang.',
        ];
    }
}
