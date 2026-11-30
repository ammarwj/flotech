<?php

namespace App\Rules;

use Closure;
use Illuminate\Contracts\Validation\ValidationRule;

/**
 * A URL that is safe to render as an `href` on a page strangers read.
 *
 * Laravel's own `url` rule is about *shape*, not about scheme: `javascript:`
 * and `data:text/html,...` both pass it, and both execute when a visitor clicks
 * the link. Every value this guards is typed by one organizer and clicked by
 * everybody who opens their public event page, so the scheme is the part that
 * has to be checked.
 *
 * An allow-list rather than a deny-list, deliberately: a list of bad schemes is
 * a list somebody has to keep adding to, and the one that gets forgotten is the
 * one that ships. Only `http` and `https` are ever wanted here.
 */
class SafeUrl implements ValidationRule
{
    /** @var array<int, string> */
    public const SCHEMES = ['http', 'https'];

    public function validate(string $attribute, mixed $value, Closure $fail): void
    {
        $scheme = strtolower((string) parse_url((string) $value, PHP_URL_SCHEME));

        if (! in_array($scheme, self::SCHEMES, true)) {
            $fail('Tautan harus diawali http:// atau https://.');
        }
    }
}
