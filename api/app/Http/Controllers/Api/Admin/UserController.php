<?php

namespace App\Http\Controllers\Api\Admin;

use App\Http\Controllers\Controller;
use App\Http\Requests\Admin\ResetUserPasswordRequest;
use App\Http\Requests\Admin\UpdateUserRequest;
use App\Http\Resources\UserResource;
use App\Models\User;
use App\Services\AuthService;
use App\Support\ApiResponse;
use App\Support\Search;
use Illuminate\Database\Eloquent\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;

/**
 * Super-admin management of platform users.
 *
 * The platform role is a plain `role` column (super_admin | user) — not a pivot.
 * Per-organization roles (admin | operator) live in organization_members and are
 * NOT touched here.
 */
class UserController extends Controller
{
    public function __construct(protected AuthService $auth) {}

    /**
     * Relasi yang membentuk konteks satu user di layar admin.
     *
     * Satu daftar untuk semua respons di controller ini karena
     * `UserResource::account_types` hanya terisi kalau **keempatnya** dimuat —
     * memuat sebagian di salah satu endpoint membuat badge jenis akun hilang
     * diam-diam di respons itu saja.
     *
     * `personnelAssignments` ikut di sini karena alasan yang sama dengan
     * ketiganya, di respons yang berbeda: `impersonate()` mengembalikan
     * `UserResource` dan **itu yang dipakai shell sebagai user-nya**, jadi tanpa
     * relasi ini `officiating` absen dan seluruh deteksi petugas di frontend
     * (`ModeSwitcher`, halaman tujuan) diam-diam mati untuk sesi login-sebagai —
     * admin mendarat di dashboard organizer kosong milik seorang wasit. Di
     * `index()` ia juga yang memberi badge Wasit/Staf datanya, dan itu satu query
     * eager untuk seluruh halaman, bukan satu per baris.
     *
     * @return array<string, mixed>
     */
    private function contextRelations(): array
    {
        return [
            'ownedOrganizations',
            'organizationMemberships.organization',
            // Kolomnya dibatasi: `teams` lebar (snapshot pembayaran, bukti
            // transfer, dll) dan satu peserta bisa punya banyak tim.
            'managedTeams' => fn ($q) => $q->select('id', 'manager_user_id', 'event_id', 'name')
                ->with('event:id,name')
                ->latest('created_at'),
            // Jejak peserta yang kedua, dan kolomnya dibatasi dengan alasan
            // yang sama: `race_entries` lebih lebar lagi (snapshot harga,
            // diskon, fee, bukti transfer, QR). Yang dibutuhkan kartu cuma
            // nama kategori dan event-nya.
            'raceEntries' => fn ($q) => $q->select('id', 'user_id', 'event_id', 'race_category_id', 'status')
                ->with(['event:id,name', 'category:id,name'])
                ->latest('created_at'),
            'personnelAssignments' => fn ($q) => $q->select('id', 'user_id', 'event_id', 'kind')
                ->with('event:id,name'),
            // Rides beside `personnelAssignments` for the same reason it does
            // in AuthController::withAuth(): `UserResource` publishes
            // `operating` through `whenLoaded`, so leaving it out does not
            // return an empty list — it drops the key entirely, and the client
            // reads the absence as "not an operator". That is what made
            // "login sebagai" land an event operator on /onboarding: their one
            // exemption is computed from this list, and impersonation is the
            // only door that builds the identity payload here instead of
            // there. Columns are trimmed like the two above; the shell only
            // needs to know the rows exist and which events they name.
            'operatorAssignments' => fn ($q) => $q->select('id', 'user_id', 'event_id')
                ->with('event:id,name'),
        ];
    }

    /**
     * Semua jalan dari sebuah user ke sebuah event, sebagai kondisi OR.
     *
     * Ada lima, dan mengabaikan salah satunya membuat kotak pencarian menjawab
     * "tidak ada" untuk orang yang jelas-jelas ada di event itu: manajer tim,
     * pemilik organisasi penyelenggara, anggota organisasi itu, petugas
     * (wasit/staf) yang ditugaskan ke event-nya, dan **pelari yang mendaftar
     * fun run-nya** — satu-satunya jalan ke event bagi akun yang tidak punya
     * tim sama sekali. Nama kolomnya datang dari kode; yang di-bind cuma
     * `$term` (lihat `Search`).
     *
     * @param  Builder<User>  $query
     */
    private function orWhereInEvent($query, string $term): void
    {
        $matches = fn ($q) => Search::anyColumn($q, ['events.name'], $term);

        $query
            ->orWhereHas('managedTeams.event', $matches)
            ->orWhereHas('raceEntries.event', $matches)
            ->orWhereHas('ownedOrganizations.events', $matches)
            ->orWhereHas('organizationMemberships.organization.events', $matches)
            ->orWhereHas('personnelAssignments.event', $matches);
    }

    /** Paginated, searchable list with each user's org context. */
    public function index(Request $request): JsonResponse
    {
        $page = User::query()
            // Satu kotak, tiga pertanyaan: nama, email, dan **nama event** yang
            // user ini terlibat di dalamnya. Satu kotak dan bukan dua karena yang
            // dicari super admin adalah orangnya — "siapa saja di Piala Kaboax"
            // dan "siapa yang emailnya kaboax" adalah pencarian yang sama dari
            // sisi si pencari, dan kotak kedua yang hampir selalu kosong cuma
            // memindahkan beban memilih ke dia.
            //
            // Bungkus `where(...)` di luar wajib: tanpanya `orWhereHas` di
            // `orWhereInEvent()` bocor ke level teratas dan meng-OR dirinya
            // dengan filter role/type di sebelahnya — filternya terbaca mati.
            //
            // Search::anyColumn, bukan LIKE polos: LIKE case-sensitive di
            // Postgres, jadi mencari "Kaboax" tidak menemukan kaboax@gmail.com.
            ->when($request->query('q'), function ($query, $q) {
                $term = (string) $q;

                $query->where(function ($w) use ($term) {
                    Search::anyColumn($w, ['full_name', 'email'], $term);
                    $this->orWhereInEvent($w, $term);
                });
            })
            ->when($request->query('role'), fn ($query, $role) => $query->where('role', $role))
            // Filter jenis akun memakai definisi yang sama persis dengan
            // User::accountTypes() — kalau keduanya menyimpang, badge di kartu
            // dan hasil filter akan saling membantah di layar yang sama.
            ->when($request->query('type'), fn ($query, $type) => match ($type) {
                'organizer' => $query->where(fn ($w) => $w
                    ->whereHas('ownedOrganizations')
                    ->orWhereHas('organizationMemberships')),
                // Dua jejak, sama dengan `accountTypes()`: mendaftarkan tim,
                // atau mendaftar fun run. `managedTeams` saja membuat filter
                // ini mengembalikan daftar tanpa satu pun pelari, sementara
                // kartu mereka berbadge "Tim Peserta" — filter dan badge
                // saling membantah, persis yang dijaga docblock di atas.
                'participant' => $query->where(fn ($w) => $w
                    ->whereHas('managedTeams')
                    ->orWhereHas('raceEntries')),
                // Petugas bukan `account_types` (itu diturunkan dari organisasi &
                // tim saja) — ia hidup di `officiating`. Filternya di sini dan
                // bukan di filter `role`: `users.role` cuma super_admin|user, dan
                // wasit adalah penugasan per event, bukan peran platform.
                'crew' => $query->whereHas('personnelAssignments'),
                // "Belum ada aktivitas" wajib ikut mengecualikan petugas, kalau
                // tidak filter ini mengembalikan baris yang kartunya justru
                // berbadge Wasit — dan yang dijaga docblock di atas persis itu:
                // filter dan badge tidak boleh saling membantah di satu layar.
                'none' => $query
                    ->whereDoesntHave('ownedOrganizations')
                    ->whereDoesntHave('organizationMemberships')
                    ->whereDoesntHave('managedTeams')
                    ->whereDoesntHave('raceEntries')
                    ->whereDoesntHave('personnelAssignments'),
                default => $query,
            })
            ->with($this->contextRelations())
            ->orderByDesc('created_at')
            ->paginate(min((int) $request->query('per_page', 20), 100));

        return ApiResponse::success([
            'items' => UserResource::collection($page->items()),
            'meta' => [
                'page' => $page->currentPage(),
                'last_page' => $page->lastPage(),
                'total' => $page->total(),
            ],
        ]);
    }

    public function update(UpdateUserRequest $request, User $user): JsonResponse
    {
        $data = $request->validated();

        // Guard the last door: a super_admin must not be able to demote their own
        // account and lock everyone out of the admin panel.
        if (array_key_exists('role', $data) && $user->id === auth('api')->id() && $data['role'] !== $user->role) {
            return ApiResponse::error('Tidak bisa mengubah role akun sendiri.', null, 422);
        }

        if (array_key_exists('role', $data)) {
            $user->role = $data['role'];
        }

        // email_verified_at tracks is_verified: verifying stamps a timestamp,
        // un-verifying clears it, so the two never disagree.
        if (array_key_exists('is_verified', $data)) {
            $user->is_verified = $data['is_verified'];
            $user->email_verified_at = $data['is_verified'] ? ($user->email_verified_at ?? now()) : null;
        }

        $user->save();

        $user->load($this->contextRelations());

        return ApiResponse::success(new UserResource($user), 'User diperbarui');
    }

    /**
     * "Login as" — hand the super admin an access token that acts as $user, so
     * support can reproduce a user's view without knowing their password.
     *
     * The response deliberately carries NO refresh cookie: the admin's own
     * refresh cookie stays untouched so they can drop this token and refresh
     * back into their own account. See AuthService::issueImpersonationToken().
     */
    public function impersonate(User $user): JsonResponse
    {
        /** @var User $admin */
        $admin = auth('api')->user();

        if ($user->id === $admin->id) {
            return ApiResponse::error('Tidak bisa login sebagai akun sendiri.', null, 422);
        }

        // A super admin impersonating another super admin would let one admin act
        // with full platform powers under someone else's name — and nothing here
        // records it. Keep impersonation pointed at ordinary users only.
        if ($user->role === 'super_admin') {
            return ApiResponse::error('Tidak bisa login sebagai sesama super admin.', null, 403);
        }

        $token = $this->auth->issueImpersonationToken($user, $admin);

        $user->load($this->contextRelations());

        return ApiResponse::success([
            'access_token' => $token,
            'token_type' => 'bearer',
            'expires_in' => (int) config('jwt.ttl') * 60,
            'user' => new UserResource($user),
        ], 'Masuk sebagai '.($user->full_name ?: $user->email));
    }

    /**
     * Set a user's password on their behalf — the support path for someone who
     * lost their email or never received the reset link.
     *
     * Same target restriction as impersonate(), for the same reason: handing one
     * super admin the keys to another's account is a silent takeover of the
     * whole platform, and nothing here records who did it. A super admin changes
     * their own password from /account like everyone else, which is also why
     * self is refused rather than special-cased — that path asks for the current
     * password, and this one deliberately doesn't.
     */
    public function resetPassword(ResetUserPasswordRequest $request, User $user): JsonResponse
    {
        if ($user->id === auth('api')->id()) {
            return ApiResponse::error('Ubah password akun sendiri lewat halaman Akun Saya.', null, 422);
        }

        if ($user->role === 'super_admin') {
            return ApiResponse::error('Tidak bisa mereset password sesama super admin.', null, 403);
        }

        $user->forceFill([
            'password' => $request->string('password'),
            'remember_token' => Str::random(60),
        ])->save();

        // Every session of theirs dies: a reset that left the old sessions alive
        // would be useless for the case this exists for (a compromised account).
        $this->auth->revokeAllFor($user);

        return ApiResponse::success(null, 'Password user direset. Sampaikan password barunya lewat kanal yang aman.');
    }

    public function destroy(User $user): JsonResponse
    {
        if ($user->id === auth('api')->id()) {
            return ApiResponse::error('Tidak bisa menghapus akun sendiri.', null, 422);
        }

        // owner_id is nullOnDelete: deleting an owner would leave a live org
        // (events + wallet intact) with no owner. Force the admin to reassign or
        // delete those organizations first.
        if ($user->ownedOrganizations()->exists()) {
            return ApiResponse::error(
                'User masih memiliki organisasi. Alihkan atau hapus organisasinya dulu.',
                null,
                409,
            );
        }

        $user->delete();

        return ApiResponse::success(null, 'User dihapus');
    }
}
