<?php

namespace App\Support;

use App\Models\Event;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

/**
 * The one thing that spells a certificate number's format.
 *
 * Organizers number certificates the way their own paperwork already does —
 * `001/JUARA/XII/2026` is as common here as `CERT-2026-12-0001` — so the shape
 * is a template string on the event (`events.certificate_number_format`, null =
 * `config('certificate.number_format')`), not a constant in a service.
 *
 * Every reader goes through here: CertificateService when it mints one, the
 * validation rule that accepts a format, and the preview endpoint the event form
 * calls. The preview deliberately does NOT re-derive the tokens in the browser —
 * that is the `effective_payment_method` bug in another shape, and the drift
 * would show up as a form promising a number the API never issues.
 *
 * > **Invarian: urutan DITURUNKAN dari baris tersimpan, tidak pernah disimpan
 * > sebagai counter.** Bagian format yang sudah dirender di sekitar `{SEQ}`
 * > **adalah** scope urutannya: ganti `{MM}` dan bulan baru mulai dari 1, taruh
 * > `{AWARD}` dan tiap penghargaan punya deretnya sendiri, buang keduanya dan
 * > satu deret jalan selamanya. Tidak ada aturan kedua yang harus dijaga
 * > sejalan, dan tidak ada kolom pencacah yang bisa berselisih dengan barisnya
 * > (pelajaran `discount_codes`: pemakaian diturunkan, tidak pernah disimpan).
 * > Konsekuensi yang justru diinginkan: nomor yang **diketik manual** ikut
 * > menempati urutan selama bentuknya cocok, jadi nomor otomatis sesudahnya
 * > tidak menabraknya.
 *
 * Tanggalnya dibaca di `config('wallet.timezone')`, bukan UTC: app timezone UTC,
 * jadi sertifikat yang diterbitkan 00:30 WIB akan bernomor hari sebelumnya —
 * alasan yang sama yang sudah ditulis untuk jam venue dan `displayValue()`.
 */
final class CertificateNumber
{
    /**
     * Placeholder yang boleh dipakai organizer, beserta penjelasannya.
     *
     * Dibaca katalog ini oleh pesan validasi **dan** oleh hint di form (lewat
     * endpoint pratinjau), jadi token yang ditambahkan di sini langsung bisa
     * dipakai tanpa menyentuh frontend — pola `config('certificate.fields')`.
     *
     * `{SEQ}` menerima lebar opsional (`{SEQ:3}` → `001`); sisanya tidak.
     *
     * @var array<string, string>
     */
    public const TOKENS = [
        'SEQ' => 'Nomor urut otomatis (beri lebar dengan {SEQ:3} → 001)',
        'YYYY' => 'Tahun empat angka (2026)',
        'YY' => 'Tahun dua angka (26)',
        'MM' => 'Bulan dua angka (12)',
        'MONTH_ROMAN' => 'Bulan angka Romawi (XII)',
        'DD' => 'Tanggal dua angka (02)',
        'AWARD' => 'Penghargaan, huruf besar tanpa spasi (JUARA-1)',
        'EVENT' => 'Slug event (liga-mahasiswa-2026)',
        'PREFIX' => 'Prefix platform dari CERTIFICATE_PREFIX (CERT)',
    ];

    /** Lebar `{SEQ}` kalau organizer tidak menyebutkannya. */
    public const DEFAULT_PAD = 4;

    /** Pad maksimum — `{SEQ:99}` akan menghasilkan nomor yang tak masuk ke kolomnya. */
    public const MAX_PAD = 8;

    private function __construct(
        /** Potongan literal sebelum `{SEQ}`, token-tokennya sudah dirender. */
        public readonly string $prefix,
        /** Potongan literal sesudah `{SEQ}`, token-tokennya sudah dirender. */
        public readonly string $suffix,
        /** Lebar zero-pad urutannya. */
        public readonly int $pad,
    ) {}

    /** Format efektif sebuah event: miliknya sendiri, atau default platform. */
    public static function formatFor(?Event $event): string
    {
        $own = trim((string) ($event?->certificate_number_format ?? ''));

        return $own !== '' ? $own : (string) config('certificate.number_format');
    }

    /**
     * Pecah sebuah format jadi dua literal yang mengapit urutannya.
     *
     * `$award` dan `$event` ikut dirender di sini, bukan ditinggalkan sebagai
     * token, karena keduanya **bagian dari scope**: dua penghargaan di satu event
     * punya deret masing-masing kalau formatnya menyebut `{AWARD}`, dan itu jatuh
     * dari literalnya tanpa aturan tambahan.
     */
    public static function parse(string $format, ?Event $event = null, string $award = ''): self
    {
        $pad = self::DEFAULT_PAD;

        // Cari `{SEQ}` / `{SEQ:n}` lebih dulu: ia yang membelah formatnya, dan
        // token tanggal di kedua sisi dirender sesudahnya supaya nilai yang
        // kebetulan memuat kata "SEQ" tidak bisa membelahnya lagi.
        if (preg_match('/\{SEQ(?::(\d{1,2}))?\}/', $format, $m, PREG_OFFSET_CAPTURE)) {
            if (($m[1][0] ?? '') !== '') {
                $pad = max(1, min(self::MAX_PAD, (int) $m[1][0]));
            }

            $before = substr($format, 0, $m[0][1]);
            $after = substr($format, $m[0][1] + strlen($m[0][0]));
        } else {
            // Format tanpa `{SEQ}` ditolak validasi, tapi parse() juga dipanggil
            // oleh pratinjau atas teks yang sedang diketik — jadi urutannya
            // ditempel di belakang alih-alih melempar.
            $before = $format;
            $after = '';
        }

        return new self(
            self::renderLiterals($before, $event, $award),
            self::renderLiterals($after, $event, $award),
            $pad,
        );
    }

    /** Nomor lengkap untuk satu urutan. */
    public function format(int $seq): string
    {
        return $this->prefix.str_pad((string) max(1, $seq), $this->pad, '0', STR_PAD_LEFT).$this->suffix;
    }

    /**
     * Urutan yang dibawa sebuah nomor tersimpan, atau null kalau bentuknya tidak
     * cocok dengan format ini.
     *
     * Null-nya load-bearing: nomor manual yang bentuknya lain sama sekali
     * (`SK-KHUSUS-REKTOR`) tidak boleh dibaca sebagai urutan apa pun, kalau tidak
     * ia menggeser deret otomatis ke tempat acak.
     */
    public function sequenceIn(string $number): ?int
    {
        if ($this->prefix !== '' && ! str_starts_with($number, $this->prefix)) {
            return null;
        }

        if ($this->suffix !== '' && ! str_ends_with($number, $this->suffix)) {
            return null;
        }

        $middle = substr($number, strlen($this->prefix));

        if ($this->suffix !== '') {
            $middle = substr($middle, 0, strlen($middle) - strlen($this->suffix));
        }

        return ctype_digit($middle) && $middle !== '' ? (int) $middle : null;
    }

    /**
     * Pola `LIKE` yang memuat tiap nomor dari deret ini.
     *
     * Wildcard SQL di literal organizer di-escape — sebuah format yang memuat
     * `_` (dan beberapa memuatnya) akan mencocoki nomor deret lain tanpa itu,
     * lalu melanjutkan urutan dari angka yang bukan miliknya.
     */
    public function likePattern(): string
    {
        return self::escapeLike($this->prefix).'%'.self::escapeLike($this->suffix);
    }

    /**
     * Karakter escape yang dipakai `likePattern()`, diteruskan ke klausa
     * `ESCAPE` di SQL-nya.
     *
     * `!`, bukan backslash: backslash di dalam literal string SQL dimaknai
     * berbeda oleh tiap driver (dan oleh setelan `standard_conforming_strings`
     * di Postgres), jadi klausa yang sama bisa berarti dua hal di dua tempat.
     * `!` tidak pernah istimewa di mana pun, dan ia tidak muncul di format
     * nomor mana pun yang masuk akal — kalaupun muncul, ia di-escape juga di
     * bawah ini.
     */
    public const LIKE_ESCAPE = '!';

    private static function escapeLike(string $value): string
    {
        return str_replace(
            [self::LIKE_ESCAPE, '%', '_'],
            [self::LIKE_ESCAPE.self::LIKE_ESCAPE, self::LIKE_ESCAPE.'%', self::LIKE_ESCAPE.'_'],
            $value,
        );
    }

    /**
     * Semua token selain `{SEQ}`.
     *
     * Token tak dikenal **dibiarkan apa adanya** alih-alih dikosongkan: organizer
     * yang salah ketik `{TAHUN}` melihat kurung kurawalnya tercetak di nomor dan
     * langsung tahu, sementara dikosongkan ia cuma kehilangan sepotong nomor
     * tanpa ada yang mengatakan kenapa. Validasinya tetap menolak sebelum
     * tersimpan; ini yang dilihat di pratinjau.
     */
    private static function renderLiterals(string $part, ?Event $event, string $award): string
    {
        $now = Carbon::now(config('wallet.timezone', 'Asia/Jakarta'));

        $map = [
            '{YYYY}' => $now->format('Y'),
            '{YY}' => $now->format('y'),
            '{MM}' => $now->format('m'),
            '{DD}' => $now->format('d'),
            '{MONTH_ROMAN}' => self::roman((int) $now->format('n')),
            '{AWARD}' => self::slugUpper($award),
            '{EVENT}' => (string) ($event?->slug ?: ($event?->name ? Str::slug($event->name) : '')),
            '{PREFIX}' => (string) config('certificate.number_prefix', 'CERT'),
        ];

        return str_replace(array_keys($map), array_values($map), $part);
    }

    /**
     * Penghargaan sebagai potongan nomor: huruf besar, spasi jadi tanda hubung.
     *
     * Bukan slug penuh milik `Str::slug()` karena nomor ini **adalah** segmen
     * URL verifikasi dan nama berkas PDF — tanda baca yang ikut lolos di sana
     * membuat QR mengarah ke tempat lain.
     */
    private static function slugUpper(string $award): string
    {
        return Str::upper(Str::slug($award));
    }

    private static function roman(int $month): string
    {
        return [
            1 => 'I', 2 => 'II', 3 => 'III', 4 => 'IV', 5 => 'V', 6 => 'VI',
            7 => 'VII', 8 => 'VIII', 9 => 'IX', 10 => 'X', 11 => 'XI', 12 => 'XII',
        ][$month] ?? (string) $month;
    }

    /**
     * Token yang dipakai sebuah format tapi tidak ada di katalog.
     *
     * Dipakai pesan validasi supaya organizer ditegur dengan nama tokennya,
     * bukan dengan "format tidak valid" di atas teks yang kelihatan benar.
     *
     * @return array<int, string>
     */
    public static function unknownTokens(string $format): array
    {
        preg_match_all('/\{([A-Z_]+)(?::\d{1,2})?\}/', $format, $m);

        return array_values(array_unique(array_diff($m[1] ?? [], array_keys(self::TOKENS))));
    }

    public static function hasSequence(string $format): bool
    {
        return self::sequenceCount($format) > 0;
    }

    /**
     * Berapa kali `{SEQ}` muncul di sebuah format.
     *
     * Dua-nya **wajib ditolak**, dan sebabnya tidak kelihatan dari luar:
     * `parse()` membelah pada kemunculan **pertama**, jadi yang kedua ikut ke
     * potongan literal — lalu `renderLiterals()` membiarkan token tak dikenal
     * apa adanya, sehingga nomor yang terbit benar-benar berbunyi
     * `sertif-0001-{SEQ}`, lengkap dengan kurung kurawalnya, di dokumen dan di
     * URL verifikasinya. `unknownTokens()` tidak bisa melihatnya (`SEQ` ada di
     * katalog) dan `isPrintable()` juga tidak (kurawal bukan karakter
     * terlarang) — jadi ini satu-satunya tempat yang bisa menolaknya.
     */
    public static function sequenceCount(string $format): int
    {
        return preg_match_all('/\{SEQ(?::\d{1,2})?\}/', $format);
    }

    /**
     * Token urutan yang benar-benar tertulis di sebuah format (`{SEQ:3}`), atau
     * null kalau belum ada.
     *
     * Ada supaya form bisa menampilkan **lebar yang sedang berlaku** di
     * dropdown-nya alih-alih tebakan lokal: kontrol yang mengatakan "empat
     * angka" di atas format ber-`{SEQ:3}` adalah dua jawaban untuk satu
     * pertanyaan, dan yang salah justru yang dibaca orang. Dijawab di sini dan
     * bukan dengan regex kedua di browser, alasan yang sama dengan `samples` —
     * pola tokennya dieja sekali.
     */
    public static function sequenceToken(string $format): ?string
    {
        return preg_match('/\{SEQ(?::\d{1,2})?\}/', $format, $m) ? $m[0] : null;
    }

    /**
     * Karakter yang tidak boleh ada di sebuah nomor, format maupun manual.
     *
     * Nomor ini duduk di URL publik (`/verify/{number}`) dan jadi nama berkas di
     * dalam zip, jadi `?`, `#`, `\`, dan kutip harus ditolak di pintu masuk —
     * dibersihkan belakangan berarti kertas dan tautannya berselisih. `/` justru
     * **diizinkan**: `001/JUARA/XII/2026` adalah bentuk yang dipakai, dan itulah
     * alasan rute verifikasi dieja catch-all.
     */
    public const DISALLOWED = '/[\\\\?#%&"\'<>\s]{1}/';

    public static function isPrintable(string $value): bool
    {
        return $value !== '' && ! preg_match(self::DISALLOWED, $value);
    }

    /**
     * The rules for the `certificate_number_format` field, spelled once.
     *
     * Both event doors merge this, the same way they merge
     * `SquadRules::validationRules()`: two copies means one door accepting a
     * format the other rejects, and the organizer finds out when the save they
     * made on create cannot be made again on edit.
     *
     * Null and empty string are both accepted and both mean "inherit the
     * platform default" — the field is cleared by emptying it, so refusing `''`
     * would leave no way back off a custom format.
     *
     * @return array<string, mixed>
     */
    public static function validationRules(string $key = 'certificate_number_format'): array
    {
        return [
            $key => [
                'sometimes',
                'nullable',
                'string',
                'max:120',
                function (string $attribute, mixed $value, callable $fail): void {
                    $format = is_string($value) ? trim($value) : '';

                    if ($format === '') {
                        return; // cleared = inherit
                    }

                    $unknown = self::unknownTokens($format);

                    if ($unknown !== []) {
                        // Named, not "format tidak valid": the organizer is
                        // looking at text that reads perfectly well to them, and
                        // the only useful thing to say is which word we do not
                        // know. Same call as the nearest-key guess in
                        // SyncPlanFeaturesRequest.
                        // `{SEQ}` named first and by its purpose, because the
                        // one token everybody needs is the one they guess the
                        // name of — `{no urut}`, `{nomor}`, `{n}`. Listing the
                        // catalogue alphabetically leaves them matching their
                        // own words against nine names.
                        $fail('Token tidak dikenal: {'.implode('}, {', $unknown).'}. '
                            .'Nomor urutnya ditulis {SEQ}. '
                            .'Token lain yang tersedia: {'.implode('}, {', array_keys(self::TOKENS)).'}.');

                        return;
                    }

                    if (self::sequenceCount($format) > 1) {
                        $fail('Format hanya boleh memuat satu {SEQ} — yang kedua akan tercetak apa adanya di nomor sertifikat.');

                        return;
                    }

                    if (! self::hasSequence($format)) {
                        // Without {SEQ} every certificate in the event would get
                        // the same number: the first insert succeeds and the
                        // second dies on the unique index, halfway through a
                        // batch. Refused here rather than silently appended, so
                        // the format on screen is the format that will print.
                        $fail('Format wajib memuat {SEQ} — tanpa nomor urut, sertifikat kedua akan bernomor sama.');

                        return;
                    }

                    // Checked against the RENDERED number, not the template:
                    // `{AWARD}` and `{EVENT}` expand to values an organizer
                    // typed elsewhere, so a space can arrive from there. Award is
                    // slugged by renderLiterals(), which is exactly what this
                    // asserts still holds.
                    if (! self::isPrintable(self::parse($format)->format(1))) {
                        $fail('Nomor yang dihasilkan memuat spasi atau karakter \\ ? # % & " \' < > — '
                            .'nomor sertifikat dipakai sebagai alamat halaman verifikasi.');
                    }
                },
            ],
        ];
    }
}
