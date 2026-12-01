<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Concerns\HasUuids;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;

/**
 * One statistic column of a sport (goals, assists, aces…). The lowest
 * sort_order is the primary stat the leaderboard ranks by.
 */
class SportStat extends Model
{
    use HasUuids;

    /**
     * Meanings the engine understands; anything else is a plain counter.
     *
     * 'goal' cross-checks the score and 'assist' can't outnumber it. 'yellow'
     * and 'red' are what the suspension engine reads: it may not look for a
     * stat_key literal, because an admin can rename keys from /admin/sports and
     * a sport whose card is called `kartu_kuning` would silently lose the
     * feature. A sport with neither simply doesn't book players.
     *
     * 'own_goal' is the one role whose value counts for the *other* team, and
     * that crossing-over lives in App\Support\GoalTally so the write door and
     * the editor cannot disagree about it. It is a role rather than a key for
     * the same reason the cards are: the column may be named anything.
     */
    public const ROLES = ['goal', 'own_goal', 'assist', 'yellow', 'red'];

    /**
     * Whether this stat may be typed below zero.
     *
     * Per stat rather than per sport, because both kinds sit in one column set:
     * basketball's efisiensi is legitimately −4 on a bad night, while −3
     * rebounds in the column beside it is a typo nobody can spot afterwards.
     * The engine reads this flag, never a stat_key literal — an admin renames
     * keys from /admin/sports.
     */
    public function allowsNegative(): bool
    {
        return (bool) $this->allows_negative;
    }

    protected $fillable = [
        'sport_id',
        'stat_key',
        'label',
        'short',
        'role',
        'allows_negative',
        'fair_play_weight',
        'sort_order',
    ];

    protected function casts(): array
    {
        return [
            'allows_negative' => 'boolean',
            'fair_play_weight' => 'integer',
            'sort_order' => 'integer',
        ];
    }

    public function sport(): BelongsTo
    {
        return $this->belongsTo(Sport::class);
    }
}
