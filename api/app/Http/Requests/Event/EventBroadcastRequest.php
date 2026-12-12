<?php

namespace App\Http\Requests\Event;

use App\Support\BroadcastAudiences;
use App\Support\HtmlSanitizer;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/**
 * The audience rules, written once for both doors.
 *
 * Abstract with a `contentPresence()` hook, the PayoutDestinationRequest shape:
 * the preview is asked about the audience alone and has no letter yet, while the
 * send must have both. Two independent copies would mean one door accepting an
 * audience the other refuses — which, here, is a count on screen that the send
 * then disagrees with.
 *
 * `audiences.*` is checked against the catalogue because `plan_features` taught
 * the lesson: the value is only a string, so a typo saves successfully and then
 * nothing reads it. An unknown key resolves to nobody, so the failure would be a
 * green toast over an announcement that reached no one.
 *
 * `distinct` is load-bearing for the reason it is on `metrics` in
 * UpdateLandingStatsRequest: a key sent twice is resolved twice, and the second
 * pass contributes nothing after dedupe — so the per-rail report would print the
 * rail again with a count of zero behind it.
 */
abstract class EventBroadcastRequest extends FormRequest
{
    /**
     * `required` on the send, `sometimes` on the preview.
     *
     * @return list<string>
     */
    abstract protected function contentPresence(): array;

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        $presence = $this->contentPresence();

        return [
            // Capped where an inbox truncates it anyway: the rest of a longer
            // subject is invisible to the person it was written for.
            'subject' => [...$presence, 'string', 'max:150'],
            // The body is the editor's HTML, so the cap counts markup as well as
            // words — a few paragraphs with a link and a list is already a couple
            // of thousand characters of tags. Sized for a letter, not an article.
            'body' => [...$presence, 'string', 'max:20000'],
            'audiences' => ['required', 'array', 'min:1', 'max:'.count(BroadcastAudiences::keys())],
            'audiences.*' => ['string', 'distinct', Rule::in(BroadcastAudiences::keys())],
        ];
    }

    /**
     * A body that is only markup is an empty letter.
     *
     * `required` cannot see this: `<p></p>` is what an emptied editor posts and
     * it is eleven characters long, and a body of nothing but a stripped tag
     * survives validation and then sanitises down to nothing — a letter sent to
     * hundreds of people with a blank page in it. Asked of the TEXT, the same
     * call `Event::cleanDescription()` makes, and `<img>`/`<hr>` count as
     * content there for the same reason: a letter that is one poster image is a
     * letter.
     */
    public function after(): array
    {
        return [
            function (Validator $validator): void {
                $body = $this->input('body');

                if (! is_string($body) || $body === '') {
                    return;
                }

                $clean = HtmlSanitizer::clean($body);

                if (HtmlSanitizer::toText($clean) === '' && ! preg_match('/<(img|hr)\b/i', $clean)) {
                    $validator->errors()->add('body', 'Isi email wajib diisi.');
                }
            },
        ];
    }

    /**
     * @return array<string, string>
     */
    public function messages(): array
    {
        return [
            'audiences.required' => 'Pilih minimal satu penerima.',
            'audiences.min' => 'Pilih minimal satu penerima.',
            'audiences.*.in' => 'Penerima itu tidak dikenal.',
            'audiences.*.distinct' => 'Penerima yang sama dipilih dua kali.',
            'subject.required' => 'Judul email wajib diisi.',
            'body.required' => 'Isi email wajib diisi.',
        ];
    }
}
