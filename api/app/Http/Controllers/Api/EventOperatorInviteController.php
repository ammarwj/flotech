<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Api\Auth\AuthController;
use App\Http\Controllers\Controller;
use App\Http\Requests\Auth\ClaimInviteRequest;
use App\Http\Resources\EventOperatorInviteResource;
use App\Models\EventOperatorInvite;
use App\Models\User;
use App\Services\AuthService;
use App\Services\EventOperatorService;
use App\Support\ApiResponse;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * The public/auth half of the invite flow — everything that happens OUTSIDE
 * `organizations/{organization}`, since the person clicking the link may not
 * be a member of anything yet.
 *
 * `show()` is unauthenticated on purpose: the preview page has to render
 * before anybody has logged in, to decide whether to offer a login or a
 * register CTA. `accept()` and `pending()` are `auth:api` — accepting IS the
 * proof-of-email step, and listing "my pending invites" only makes sense for
 * a signed-in account.
 */
class EventOperatorInviteController extends Controller
{
    public function __construct(
        protected EventOperatorService $operators,
        protected AuthService $auth,
    ) {}

    public function show(Request $request, string $token): JsonResponse
    {
        $invite = EventOperatorInvite::query()
            ->with(['event.organization', 'invitedBy'])
            ->where('token', $token)
            ->first();

        if (! $invite) {
            return ApiResponse::error('Undangan tidak ditemukan.', null, 404);
        }

        return ApiResponse::success([
            'invite' => new EventOperatorInviteResource($invite),
            'event' => [
                'id' => $invite->event->id,
                'name' => $invite->event->name,
                'banner_url' => $invite->event->banner_url,
            ],
            'organization' => [
                'id' => $invite->event->organization->id,
                'name' => $invite->event->organization->name,
            ],
            'usable' => $invite->isUsable(),
            // Which of the two doors this link opens: a password form for an
            // address whose account `invite()` provisioned and nobody has
            // claimed yet, or a sign-in prompt for someone who already had
            // one. Derived here rather than guessed by the client, which has
            // no way to ask without an endpoint that leaks whether an address
            // is registered.
            //
            // Narrow on purpose: it reports `must_change_password`, not "a
            // user exists". For an address that was already in use the answer
            // is false either way, so this never tells an anonymous visitor
            // whether someone has an account here — only whether THIS invite
            // still has an unclaimed login waiting behind it.
            'needs_password' => $invite->isUsable() && User::query()
                ->whereRaw('LOWER(email) = ?', [strtolower($invite->email)])
                ->where('must_change_password', true)
                ->exists(),
            'email' => $invite->email,
        ]);
    }

    /**
     * Set the password on a provisioned invite account and accept in one go.
     *
     * This is three of the old flow's steps collapsed into one: sign in with
     * the shared default, change it, then press "Terima". None of them asked a
     * question the others had not already answered — logging in with
     * `welcomefloevent1` proved only that you could read the mail carrying it,
     * which is what holding this token proves, and the accept button then
     * re-checked that the signed-in address matched the invited one.
     *
     * Unauthenticated, like `show()` and like password reset, and for the same
     * reason: the token IS the credential. It is refused unless the account is
     * still unclaimed (`must_change_password`), so a leaked link cannot
     * overwrite the password of someone who already set one — that case goes
     * through the sign-in door instead.
     *
     * Returns a session, so the browser lands in the dashboard already signed
     * in rather than being sent back to a login form with a password it typed
     * ten seconds ago.
     */
    public function claim(ClaimInviteRequest $request, string $token): JsonResponse
    {
        $invite = EventOperatorInvite::query()->where('token', $token)->first();

        if (! $invite) {
            return ApiResponse::error('Undangan tidak ditemukan.', null, 404);
        }

        if (! $invite->isUsable()) {
            return ApiResponse::error('Undangan ini sudah tidak berlaku atau sudah kedaluwarsa.', null, 422);
        }

        $user = User::query()
            ->whereRaw('LOWER(email) = ?', [strtolower($invite->email)])
            ->first();

        // No row, or one whose owner has already chosen a password: either way
        // this door is closed. The second case is the account-takeover guard —
        // without it, anyone holding an old invite link could reset the
        // password of an established account.
        if (! $user || ! $user->must_change_password) {
            return ApiResponse::error(
                'Undangan ini butuh kamu masuk dulu dengan akun yang sudah ada.',
                null,
                409,
            );
        }

        $user->forceFill([
            'password' => $request->string('password'),
            'must_change_password' => false,
            // Mirrors updatePassword(): whatever was minted against the shared
            // default stops working the moment a real one is set.
            'remember_token' => Str::random(60),
        ])->save();

        $this->operators->accept($invite, $user);

        $tokens = $this->auth->issueTokens($user, $request);

        return ApiResponse::success([
            'access_token' => $tokens['access_token'],
            'token_type' => 'bearer',
            'expires_in' => $tokens['expires_in'],
            'event_id' => $invite->event_id,
        ], 'Selamat datang')->withCookie(
            cookie(
                name: AuthController::REFRESH_COOKIE,
                value: $tokens['refresh_token'],
                minutes: AuthService::REFRESH_TTL_DAYS * 24 * 60,
                path: '/',
                domain: config('session.domain'),
                secure: app()->environment('production'),
                httpOnly: true,
                raw: false,
                sameSite: 'lax',
            )
        );
    }

    public function accept(Request $request, string $token): JsonResponse
    {
        $invite = EventOperatorInvite::query()->where('token', $token)->first();

        if (! $invite) {
            return ApiResponse::error('Undangan tidak ditemukan.', null, 404);
        }

        $operator = $this->operators->accept($invite, $request->user());

        return ApiResponse::success(
            ['event_id' => $operator->event_id],
            'Undangan diterima',
        );
    }

    /**
     * Pending invites addressed to the signed-in account's own email.
     *
     * Exact match on purpose, not case-insensitive. `users.email` is unique
     * per-casing but registration never requires verifying it first, so two
     * rows can disagree only on case (`victim@x.com` vs `VICTIM@x.com`) and
     * belong to two different people. A case-insensitive match here would let
     * the second account read the first's pending invites — event name, org,
     * permission category, expiry. `EventOperatorService::normalizeEmail()`
     * already lowercases every invite's `email` at write time, so a real
     * invite only ever needs to match the lowercase address an organizer
     * typed, and an account signed in with that same casing matches it exactly.
     */
    public function pending(Request $request): JsonResponse
    {
        $invites = EventOperatorInvite::query()
            ->with(['event.organization', 'invitedBy'])
            ->where('status', EventOperatorInvite::STATUS_PENDING)
            ->where('expires_at', '>', now())
            ->where('email', $request->user()->email)
            ->latest()
            ->get();

        return ApiResponse::success(EventOperatorInviteResource::collection($invites));
    }

    /**
     * Events this account operates — the landing page for a user who holds
     * no `organization_members` seat at all. See
     * `docs/event-operator-design.md` section 9: the frontend's dashboard
     * mode logic needs this list before it can decide where such an account
     * lands instead of `/onboarding`.
     */
    public function myEvents(Request $request): JsonResponse
    {
        $operators = $request->user()->operatorAssignments()
            ->with(['event.organization'])
            ->get();

        return ApiResponse::success($operators->map(fn ($operator) => [
            'event' => [
                'id' => $operator->event->id,
                'name' => $operator->event->name,
                'banner_url' => $operator->event->banner_url,
                'status' => $operator->event->status,
                // Which kind of event this is, so the client can pick a landing
                // page that exists for it: a fun run has no fixtures, a
                // tournament has no race pack, and an Acara Umum has neither —
                // without this the picker sends a `registration` operator to
                // the team list on an event that sells no teams. Read by
                // `operatorLandingHref()` through `eventKind()`. Derived from
                // the catalog in `Event::sportDefinition()`, so there is
                // nothing to eager-load — same field `EventResource` publishes.
                'sport' => $operator->event->sportDefinition(),
            ],
            'organization' => [
                'id' => $operator->event->organization->id,
                'name' => $operator->event->organization->name,
            ],
            'can_ticketing' => $operator->can_ticketing,
            'can_scheduling' => $operator->can_scheduling,
            'can_registration' => $operator->can_registration,
            'can_documents' => $operator->can_documents,
        ])->values());
    }
}
