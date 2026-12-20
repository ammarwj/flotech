<?php

namespace App\Http\Requests\Event;

use App\Models\MatchRubber;
use App\Models\Sport;
use App\Services\Catalog;
use App\Support\HybridConfig;
use Closure;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/**
 * Validation rules for the `categories[]` block shared by the create and update
 * event requests. Each category carries its own format, bracket config, fee and
 * team cap; the bracket-config sub-rules are the same catalog-driven ones the
 * event used to use, re-prefixed under `categories.*`.
 */
class EventCategoryRules
{
    /**
     * @param  string  $presence  'required' (create), 'sometimes' (update), or
     *                            'nullable' for a sport with no competition
     *                            categories at all — see StoreEventRequest.
     * @return array<string, mixed>
     */
    public static function make(string $presence): array
    {
        $rules = [
            // `min:1` only where the list is required. A fun run passes
            // `nullable` here and sends nothing at all; keeping `min:1`
            // unconditional would refuse `[]` as well, which is the shape a
            // client sends when it has no categories to send.
            'categories' => array_values(array_filter([
                $presence,
                'array',
                $presence === 'required' ? 'min:1' : null,
            ])),
            'categories.*.id' => ['nullable', 'uuid'],
            'categories.*.name' => ['required', 'string', 'max:255'],
            'categories.*.slug' => ['nullable', 'string', 'max:100', 'alpha_dash'],
            'categories.*.tournament_format' => ['required', Rule::in(Catalog::keys('tournament_format'))],
            'categories.*.registration_fee' => ['nullable', 'numeric', 'min:0'],
            'categories.*.max_teams' => ['nullable', 'integer', 'min:2'],

            // Whether this shape is one the *sport* supports, and whether it may
            // still be changed, both need the event — checked in the controller.
            // Omitted means 'team', which is what a category has always been.
            'categories.*.participant_type' => ['nullable', Rule::in(Sport::MODES)],

            // The partai a squad-vs-squad tie is played over. Only meaningful for
            // a squad category on a racket sport; EventController drops it
            // elsewhere rather than storing a template nothing will ever read.
            'categories.*.rubber_format' => ['nullable', 'array', 'max:12'],
            'categories.*.rubber_format.*.label' => ['required', 'string', 'max:60'],
            'categories.*.rubber_format.*.type' => ['required', Rule::in(array_keys(MatchRubber::TYPES))],
        ];

        // HybridConfig::validationRules() keys everything under `bracket_config`;
        // re-home them under each category.
        foreach (HybridConfig::validationRules() as $key => $ruleSet) {
            $rules['categories.*.'.$key] = $ruleSet;
        }

        return $rules;
    }

    /**
     * Cross-field checks on each hybrid category's qualification rules, for
     * the requests' `after()` hook. Per-field rules cannot see that "best third
     * place = 2" is impossible in a one-group event — see
     * HybridConfig::qualificationErrors().
     *
     * Only categories on the hybrid engine: league and Swiss share the
     * `bracket_config` column but never read `qualification`, and a leftover
     * value there must not block their save.
     */
    public static function after(FormRequest $request): Closure
    {
        return function (Validator $validator) use ($request) {
            $categories = $request->input('categories');

            if (! is_array($categories)) {
                return;
            }

            foreach ($categories as $i => $category) {
                $config = is_array($category) ? ($category['bracket_config'] ?? null) : null;

                $format = $category['tournament_format'] ?? null;

                if (! is_array($config) || Catalog::engineOf($format) !== 'hybrid') {
                    continue;
                }

                // Judge what EventController::syncCategories() will store: the
                // format preset's defaults under the payload, same merge.
                $config = [...Catalog::formatDefaults($format), ...$config];

                foreach (HybridConfig::qualificationErrors($config) as $path => $message) {
                    $validator->errors()->add("categories.{$i}.bracket_config.{$path}", $message);
                }
            }
        };
    }
}
