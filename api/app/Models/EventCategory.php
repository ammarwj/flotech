<?php

namespace App\Models;

use App\Services\Catalog;
use Illuminate\Database\Eloquent\Casts\Attribute;
use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\HasMany;

/**
 * One competition inside an event (U17, U19, Woman, …). It owns the format,
 * bracket config, registration fee and team cap — everything that used to sit
 * on the event when an event ran a single competition.
 *
 * The scheduler, standings and knockout all operate on a category. To keep them
 * unchanged, a category mirrors the slice of the old Event interface they read:
 * `teams()`, `matches()`, `engine()`, and the sport/date accessors delegated to
 * the parent event (the sport and the calendar are shared across categories).
 */
class EventCategory extends Model
{
    use HasUuids;

    /**
     * The table shapes a category can be ranked in — see standingsContext().
     * A tiebreaker names the ones it belongs to, so this is also what
     * `config_options.meta.applies_to` is validated against.
     */
    public const STANDINGS_CONTEXTS = ['goal', 'set', 'rubber'];

    protected $fillable = [
        'event_id',
        'name',
        'slug',
        'participant_type',
        'tournament_format',
        'bracket_config',
        'rubber_format',
        'knockout_plan',
        // Lebar babak pertama bracket. Ditulis hanya oleh generation, dan wajib
        // ada di sini: `$model->update()` menelan kolom di luar $fillable tanpa
        // error — kegagalan diam yang sudah pernah terjadi di
        // `events:backfill-plan`.
        'bracket_slots',
        'registration_fee',
        'max_teams',
        'sort_order',
    ];

    protected function casts(): array
    {
        return [
            'bracket_config' => 'array',
            'rubber_format' => 'array',
            'knockout_plan' => 'array',
            'bracket_slots' => 'integer',
            'registration_fee' => 'decimal:2',
            'max_teams' => 'integer',
            'sort_order' => 'integer',
        ];
    }

    public function event(): BelongsTo
    {
        return $this->belongsTo(Event::class);
    }

    public function teams(): HasMany
    {
        return $this->hasMany(Team::class, 'category_id');
    }

    public function matches(): HasMany
    {
        return $this->hasMany(GameMatch::class, 'category_id');
    }

    /**
     * The organizer's manual point adjustments for this table — a house rule
     * the fixtures cannot express. Summed, never read one at a time, by
     * StandingService::adjustments().
     */
    public function adjustments(): HasMany
    {
        return $this->hasMany(StandingAdjustment::class, 'category_id');
    }

    /**
     * The engine that runs this category's format. A format is a preset — several
     * may share one engine ("Liga" and "Liga 2 Putaran" are both `league`), so
     * scheduling and standings branch on this, never on `tournament_format`.
     */
    public function engine(): ?string
    {
        return Catalog::engineOf($this->tournament_format);
    }

    public function isSingle(): bool
    {
        return $this->participant_type === 'single';
    }

    public function isDouble(): bool
    {
        return $this->participant_type === 'double';
    }

    /**
     * How many players an entrant of this category has, or null when it fields a
     * squad and the size is the organizer's business.
     */
    public function rosterSize(): ?int
    {
        return match ($this->participant_type) {
            'single' => 1,
            'double' => 2,
            default => null,
        };
    }

    /**
     * Whether a fixture here is a tie played over several partai rather than one
     * scoreline.
     *
     * All three conditions matter. A squad category on a sport that never fields
     * lone players (volleyball, football) is an ordinary team match, and a squad
     * category whose organizer never set a template has nothing to generate.
     */
    public function usesRubbers(): bool
    {
        return $this->participant_type === 'team'
            && in_array('single', Catalog::participantModes($this->sport_type), true)
            && ! empty($this->rubber_format);
    }

    /**
     * What shape this category's table has — the one question the standings,
     * the tiebreaker vocabulary and the points defaults all branch on.
     *
     * The three answers differ in what a match score *means*, which is why one
     * word covers all of them: gol ('goal'), game menang ('set'), or partai
     * menang ('rubber'). Derived here rather than in each reader, so the client
     * never has to rebuild it from sport + participant_type + rubber_format.
     */
    public function standingsContext(): string
    {
        if ($this->usesRubbers()) {
            return 'rubber';
        }

        return $this->isSetBased() ? 'set' : 'goal';
    }

    /**
     * Whether a win here is worth less when it went to the deciding set — the
     * volleyball scale, 3/2/1/0 instead of a flat point per win.
     *
     * Deliberately *not* a fourth standings context. The shape of a volleyball
     * table is the badminton one down to the column headings (game menang, then
     * the raw points behind them), so a fourth context would have to be listed
     * in every tiebreaker's `applies_to`, taught to Tiebreakers::EQUIVALENTS and
     * mirrored in the client's union type, without any of them having a
     * different answer to give. What differs is one thing — the points scale —
     * so one question is asked about it.
     *
     * Derived from the catalog the way `usesRubbers()` is, never from a slug: a
     * set-scored sport that cannot be entered by a lone player is the volleyball
     * family, and one an admin adds tomorrow gets the scale without a deploy.
     * Racket singles and doubles are excluded because 2-1 is the *normal* way a
     * badminton match ends, and a squad tie is excluded because its scoreline
     * counts partai — 3-2 there is five matches, not a deciding set.
     */
    public function usesTightSetPoints(): bool
    {
        return $this->isSetBased()
            && ! $this->usesRubbers()
            && ! in_array('single', Catalog::participantModes($this->sport_type), true);
    }

    /** Catalog entry for the event's sport (name, colour, scoring, stats). */
    public function sportDefinition(): ?array
    {
        return $this->event->sportDefinition();
    }

    public function isSetBased(): bool
    {
        return $this->event->isSetBased();
    }

    /** The sport is shared by every category of the event. */
    protected function sportType(): Attribute
    {
        return Attribute::get(fn () => $this->event->sport_type);
    }

    /** The calendar is shared by every category of the event. */
    protected function startDate(): Attribute
    {
        return Attribute::get(fn () => $this->event->start_date);
    }

    protected function endDate(): Attribute
    {
        return Attribute::get(fn () => $this->event->end_date);
    }

    /** So is the venue's zone, which every kickoff time is written against. */
    protected function timezone(): Attribute
    {
        return Attribute::get(fn () => $this->event->timezone);
    }
}
