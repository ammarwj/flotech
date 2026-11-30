<?php

namespace App\Http\Requests\Auth;

use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rules\Password;

class ClaimInviteRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    /**
     * Just the new password.
     *
     * No `current_password`, unlike ChangePasswordRequest, and that is the
     * whole point of this route: the invite token in the URL is the proof,
     * exactly as a reset-password token is. It was mailed to the address the
     * organizer typed, so holding it proves control of that inbox — the same
     * thing logging in with the shared default `welcomefloevent1` proved, one
     * step earlier and with a credential left sitting in the mailbox.
     *
     * Same strength rule as ChangePasswordRequest and ResetPasswordRequest,
     * kept in sync by hand; the web form mirrors it again in zod.
     *
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'password' => ['required', 'confirmed', Password::min(8)->letters()->numbers()],
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'password.required' => 'Password wajib diisi.',
            'password.confirmed' => 'Konfirmasi password tidak cocok.',
        ];
    }
}
