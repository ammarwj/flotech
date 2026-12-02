<?php

namespace Database\Seeders;

use App\Models\BankAccount;
use App\Models\Event;
use App\Models\Organization;
use App\Models\Plan;
use App\Models\Sport;
use App\Models\TicketCategory;
use App\Models\TicketCategoryDay;
use App\Models\TicketOrder;
use App\Models\User;
use App\Services\PaymentFeeCalculator;
use App\Services\TicketService;
use Illuminate\Database\Seeder;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;

/**
 * Sebuah **Acara Umum** (`sports.scoring = 'ticket'`) yang tiketnya sudah
 * terjual: tidak ada kategori lomba, tidak ada peserta, tidak ada satu pun
 * fixture — tiket penonton adalah keseluruhan event.
 *
 *   php artisan db:seed --class=GeneralEventSeeder
 *
 * Seeder demo lain tidak bisa menghasilkan keadaan ini. `DemoEventSeeder` dan
 * `BadmintonOpenSeeder` membangun turnamen, dan satu-satunya seeder yang
 * menyentuh paket pun tidak pernah menulis `ticket_orders` — jadi sampai
 * sekarang gerbang tiket, antrean verifikasi bukti transfer, dan pemindai QR
 * hanya bisa dilihat dengan mengetik ulang seluruh alur checkout lewat UI.
 *
 * **Keempat kategorinya memuat ketiga `day_mode` plus satu kategori gratis**,
 * dan itu bukan hiasan: `none`/`per_day`/`pass` adalah tiga aritmetika kuota
 * yang berbeda (lihat `TicketCategory::pricedDays()`), dan harga Rp 0 adalah
 * cabang keempat yang tidak menerbitkan dokumen sama sekali.
 *
 *   Reguler        none      75.000   tanpa tanggal, satu QR per orang
 *   Tiket Harian   per_day   50.000   bayar per hari yang dipilih
 *   Pas 3 Hari     pass     120.000   sekali bayar, masuk tiap hari
 *   Undangan       none           0   tanpa tagihan, tanpa kwitansi
 *
 * **Pesanannya lewat `TicketService::purchase()`/`markPaid()`**, write path yang
 * sama dengan loket dan checkout publik — bukan `TicketOrder::create()`
 * langsung. Itu yang membuat kuota, baris `ticket_category_days.sold`, nomor
 * invoice/kwitansi, dan kredit dompet lahir dari aturan yang sebenarnya alih-alih
 * dari angka yang diketik di sini. Konsekuensinya tiga rail bisa **dibandingkan**
 * di satu event: `gateway` mengkredit dompet, `onsite` dan `manual` tidak
 * (uangnya tidak pernah lewat platform), dan itulah invarian yang tiap seeder
 * tiket berikutnya harus menjaga.
 *
 * **Event-nya `ongoing` dan mulai HARI INI**, bukan di masa depan seperti seeder
 * turnamen di sebelahnya. Pemindai membandingkan `tickets.event_date` dengan
 * hari ini di zona event, jadi event yang dimulai minggu depan memberi antrean
 * tiket yang tak satu pun bisa di-scan — satu-satunya hal yang seeder ini
 * dibuat untuk diperlihatkan.
 *
 * **Idempoten.** Organisasi, event, kategori, dan baris hari dicari dulu lewat
 * kunci alaminya. Penjualannya **dilewati seluruhnya** kalau event ini sudah
 * punya pesanan: `purchase()` memang tidak idempoten (ia menaikkan kuota dan
 * menerbitkan QR tiap dipanggil), dan menjalankan ulang seeder tidak boleh
 * menjual kursi kedua atas nama orang yang sama.
 */
class GeneralEventSeeder extends Seeder
{
    private const SLUG = 'festival-kota-2026';

    private const SPORT = 'general_event';

    /** Zona event, yang juga dipakai pemindai untuk memutuskan "hari ini". */
    private const TIMEZONE = 'Asia/Jakarta';

    public function run(): void
    {
        if (! Sport::where('slug', self::SPORT)->exists()) {
            $this->command?->warn('GeneralEventSeeder dilewati: cabang "general_event" belum ada (jalankan `php artisan migrate` dulu).');

            return;
        }

        $org = Organization::where('slug', 'demo-organizer')->first();

        if (! $org) {
            $this->command?->warn('GeneralEventSeeder dilewati: organisasi "demo-organizer" belum ada (jalankan UserSeeder dulu).');

            return;
        }

        $this->makePayoutDestination($org);

        $event = $this->makeEvent($org);
        $days = $this->eventDays($event);

        $reguler = $this->makeCategory($event, 'Reguler', 'none', 75_000, 500, [
            'description' => 'Masuk sekali, berlaku kapan saja selama festival.',
            'benefits' => ['Akses area utama', 'Gelang masuk'],
        ]);

        $harian = $this->makeCategory($event, 'Tiket Harian', 'per_day', 50_000, 200, [
            'description' => 'Pilih hari yang kamu datangi. Satu harga per hari.',
            'benefits' => ['Akses area utama pada hari yang dipilih'],
        ], $days);

        $pass = $this->makeCategory($event, 'Pas 3 Hari', 'pass', 120_000, 100, [
            'description' => 'Sekali bayar, masuk setiap hari festival.',
            'benefits' => ['Akses tiga hari', 'Jalur masuk khusus', 'Merchandise'],
        ], $days);

        $undangan = $this->makeCategory($event, 'Undangan', 'none', 0, 50, [
            'description' => 'Tamu undangan penyelenggara. Tidak dijual.',
            'is_transferable' => false,
        ]);

        if ($event->ticketOrders()->exists()) {
            $this->command?->info("Event \"{$event->name}\" sudah punya pesanan — penjualan dilewati.");
            $this->report($org, $event);

            return;
        }

        $this->sell($event, $reguler, $harian, $pass, $undangan, $days);

        $this->report($org, $event);
    }

    // ---- organisasi & event ----

    /**
     * Rekening tujuan organizer.
     *
     * Dibutuhkan bukan oleh pesanan mana pun di sini, melainkan oleh **panel
     * transfer manual yang dibaca pembeli**: tanpa rekening primer, halaman
     * pesanan manual di bawah menampilkan instruksi transfer tanpa tujuan.
     * `firstOrCreate` pada nomornya, jadi menjalankan ulang tidak melahirkan
     * rekening kedua yang ikut mengklaim `is_primary`.
     */
    private function makePayoutDestination(Organization $org): void
    {
        BankAccount::firstOrCreate(
            ['organization_id' => $org->id, 'account_number' => '1230045678'],
            [
                'account_type' => 'bank',
                'bank_name' => 'Bank Mandiri',
                'bank_code' => '008',
                'account_holder' => 'Demo Organizer',
                'is_primary' => true,
            ],
        );
    }

    private function makeEvent(Organization $org): Event
    {
        // Paket ditempel langsung, tidak dibeli: ini fixture lokal, dan
        // menjalankannya lewat checkout akan membelanjakan kredit yang tidak
        // sedang diuji apa pun di sini (pola yang sama dengan PanraCupSeeder).
        // `professional`, karena `qr_tickets` adalah entitlement yang menggerbangi
        // seluruh isi seeder ini.
        $plan = Plan::where('slug', 'professional')->first() ?? Plan::where('slug', 'pro')->first();

        $today = Carbon::today(self::TIMEZONE);

        return Event::updateOrCreate(
            ['organization_id' => $org->id, 'slug' => self::SLUG],
            [
                'plan_id' => $plan?->id,
                'name' => 'Festival Kota 2026',
                'sport_type' => self::SPORT,
                // Sedang berlangsung, mulai hari ini: lihat docblock kelas —
                // pemindai tidak punya apa pun untuk di-scan kalau tidak.
                'status' => 'ongoing',
                'start_date' => $today->toDateString(),
                'end_date' => $today->copy()->addDays(2)->toDateString(),
                'timezone' => self::TIMEZONE,
                // Null, bukan jendela yang sopan. Acara Umum tidak punya pintu
                // pendaftaran sama sekali (`registrationIsPubliclyOpen()`
                // menjawab false lewat cabang cabang-olahraganya), jadi tanggal
                // di sini akan jadi keterangan tentang pintu yang tidak ada.
                'registration_open' => null,
                'registration_close' => null,
                'payment_method' => 'gateway',
                'location_name' => 'Lapangan Merdeka',
                'location_address' => 'Jl. Merdeka No. 1, Surabaya',
                'description' => '<p>Tiga hari musik, kuliner, dan pasar kreatif di jantung kota. '
                    .'Tiket harian dan pas tiga hari dijual terpisah.</p>',
            ],
        );
    }

    /**
     * Hari-hari festival sebagai `Y-m-d`.
     *
     * Diturunkan dari rentang event, bukan dituliskan: baris
     * `ticket_category_days` di luar rentang adalah tanggal yang form kategori
     * sendiri menolak (lihat `TicketCategoryController::syncDays()`).
     *
     * @return list<string>
     */
    private function eventDays(Event $event): array
    {
        $days = [];

        for ($date = $event->start_date->copy(); $date->lte($event->end_date); $date->addDay()) {
            $days[] = $date->toDateString();
        }

        return $days;
    }

    // ---- kategori ----

    /**
     * @param  array<string, mixed>  $extra
     * @param  list<string>  $days
     */
    private function makeCategory(
        Event $event,
        string $name,
        string $dayMode,
        int $price,
        ?int $quota,
        array $extra = [],
        array $days = [],
    ): TicketCategory {
        $category = TicketCategory::updateOrCreate(
            ['event_id' => $event->id, 'name' => $name],
            [
                'day_mode' => $dayMode,
                'price' => $price,
                'quota' => $quota,
                'sale_start' => Carbon::now()->subDays(30),
                'sale_end' => $event->end_date->copy()->endOfDay(),
                'is_active' => true,
                ...$extra,
            ],
        );

        // Baris hari **adalah** katalog tanggal yang sah (lihat migrasinya),
        // jadi kategori yang menjual per hari tanpa baris ini tidak bisa
        // menjual apa pun. `quota` null = warisi kuota kategori.
        foreach ($category->usesDays() ? $days : [] as $date) {
            TicketCategoryDay::firstOrCreate(
                ['ticket_category_id' => $category->id, 'event_date' => $date],
                ['quota' => null],
            );
        }

        return $category->fresh()->load('days');
    }

    // ---- penjualan ----

    /** @param  list<string>  $days */
    private function sell(
        Event $event,
        TicketCategory $reguler,
        TicketCategory $harian,
        TicketCategory $pass,
        TicketCategory $undangan,
        array $days,
    ): void {
        // Email konfirmasi dipalsukan di sini, bukan dibiarkan jalan.
        // `markPaid()` mengantre `TicketPurchasedMail` ke queue sungguhan, dan
        // worker akan mencoba mengirimkannya ke alamat karangan di bawah.
        Mail::fake();

        $operator = User::where('email', 'operator@floevent.id')->value('id')
            ?? User::where('email', 'owner@floevent.id')->value('id');

        $today = $days[0];
        $tickets = app(TicketService::class);

        // (A) Gateway, lunas, tanpa tanggal — dua kursi, keduanya sudah masuk.
        // Pesanan tanpa tanggal memasukkan seluruh tiketnya sekaligus: tidak
        // ada hari lain yang bisa dipakainya.
        $a = $this->order($event, $reguler, 'Sinta Nurhaliza', 'sinta@example.com', 2, [], 'gateway');
        $tickets->markPaid($a);
        $tickets->checkInOrder($a->fresh(), $operator);

        // (B) Gateway, lunas, per hari — dua kursi × dua hari = empat unit
        // terbayar. Hanya baris hari ini yang di-scan: hari kedua masih harus
        // bisa dipakai besok.
        $b = $this->order($event, $harian, 'Bagas Priyatno', 'bagas@example.com', 2, [$days[0], $days[1]], 'gateway');
        $tickets->markPaid($b);
        $tickets->checkInOrder($b->fresh(), $operator);

        // (C) Gateway, lunas, pas tiga hari — sekali bayar, tiga QR. Hari ini
        // masuk; dua sisanya menunggu harinya masing-masing.
        $c = $this->order($event, $pass, 'Maria Goretti', 'maria@example.com', 1, $days, 'gateway');
        $tickets->markPaid($c);
        $tickets->checkInOrder($c->fresh(), $operator);

        // (D) Transfer manual, bukti sudah diunggah — ini isi antrean
        // verifikasi di `/organizer/events/{id}/payments`. Event ini memilih
        // rail `gateway`, jadi pesanan manual hanya bisa lahir saat switch
        // global dimatikan; rail di-SNAPSHOT per pesanan, jadi ia tetap manual
        // seumur hidupnya walau gateway sudah menyala lagi.
        $d = $this->order(
            $event,
            $reguler,
            'Hendra Saputra',
            'hendra@example.com',
            3,
            [],
            'manual',
            Carbon::now()->addDay(),
        );
        $d->attachProof('https://placehold.co/600x900/png?text=Bukti+Transfer');

        // (E) Gateway, belum dibayar — kursinya sudah ditahan. Inilah bentuk
        // pesanan yang kuotanya dikembalikan kalau pembelinya tidak pernah
        // menyelesaikan pembayaran.
        $this->order($event, $harian, 'Yulia Rahman', 'yulia@example.com', 1, [$today], 'gateway');

        // (F) Tunai di loket, lunas, langsung masuk. `onsite` adalah rail
        // ketiga dan **tidak pernah** mengkredit dompet: uangnya ada di tangan
        // petugas, tidak pernah lewat platform.
        $f = $this->order($event, $reguler, 'Pembeli Loket', 'loket@example.com', 1, [], 'onsite');
        $tickets->markPaid($f);
        $tickets->checkInOrder($f->fresh(), $operator);

        // (G) Undangan gratis. Rp 0 berarti tanpa invoice, tanpa kwitansi, dan
        // tanpa baris dompet — `credit()` mengembalikan null untuk net ≤ 0.
        $g = $this->order($event, $undangan, 'Tamu Pemkot', 'protokol@example.com', 2, [], 'gateway');
        $tickets->markPaid($g);
    }

    /**
     * Satu pesanan lewat write path yang sebenarnya.
     *
     * `$seats` adalah orang, `quantity` adalah unit terbayar — keduanya sama
     * untuk semua kecuali `pass`, yang dibayar sekali dan masuk setiap hari.
     * Angkanya diturunkan lewat `pricedDays()`, bukan diketik, supaya seeder
     * ini tidak jadi pembaca kedua atas aturan itu.
     *
     * Fee gateway dihitung dari `PaymentFeeCalculator` dengan jumlah **unit
     * terbayar**, sama seperti loket: biaya layanan ditagih per tiket, jadi
     * basket tiga hari membawa tiga di antaranya.
     *
     * @param  list<string>  $dates
     */
    private function order(
        Event $event,
        TicketCategory $category,
        string $buyer,
        string $email,
        int $seats,
        array $dates,
        string $method,
        ?Carbon $deadline = null,
    ): TicketOrder {
        $units = $seats * $category->pricedDays($dates);
        $total = (float) $category->price * $units;

        $channel = null;
        $gatewayFee = 0.0;
        $gatewayTax = 0.0;
        $serviceFee = 0.0;

        if ($method === 'gateway' && $total > 0) {
            $breakdown = app(PaymentFeeCalculator::class)->forChannel(
                'ewallet',
                $total,
                PaymentFeeCalculator::AUDIENCE_TICKET,
                $units,
            );
            $channel = $breakdown['channel'];
            $gatewayFee = $breakdown['gateway_fee'];
            $gatewayTax = $breakdown['gateway_tax'];
            $serviceFee = $breakdown['service_fee'];
        }

        return app(TicketService::class)->purchase(
            $category,
            [
                'buyer_name' => $buyer,
                'buyer_email' => $email,
                'buyer_phone' => '08'.str_pad((string) random_int(1_000_000, 9_999_999), 10, '0'),
                'quantity' => $units,
            ],
            [],
            // Prefix `TIX-` di ketiga rail: itulah yang merutekan callback
            // Midtrans, dan prefix lain jatuh ke arm pesanan paket lalu 404.
            'TIX-'.Str::upper(Str::random(10)),
            null,
            $method,
            $deadline,
            $channel,
            $gatewayFee,
            $serviceFee,
            $gatewayTax,
            $dates,
            $seats,
        );
    }

    // ---- laporan ----

    private function report(Organization $org, Event $event): void
    {
        $this->command?->info("Seeded Acara Umum \"{$event->name}\" untuk \"{$org->name}\".");

        $this->command?->table(
            ['Kategori', 'Mode hari', 'Harga', 'Kuota', 'Terjual', 'Hari'],
            $event->ticketCategories()->with('days')->orderBy('name')->get()
                ->map(fn (TicketCategory $c) => [
                    $c->name,
                    $c->day_mode,
                    number_format((float) $c->price, 0, ',', '.'),
                    $c->quota ?? '∞',
                    $c->sold,
                    $c->days->count(),
                ])->all(),
        );

        $this->command?->table(
            ['Pembeli', 'Rail', 'Status', 'Kursi', 'Unit', 'Total', 'Tiket masuk'],
            $event->ticketOrders()->with('tickets')->orderBy('created_at')->get()
                ->map(fn (TicketOrder $o) => [
                    $o->buyer_name,
                    $o->isAwaitingVerification() ? 'manual (menunggu verifikasi)' : $o->payment_method,
                    $o->status,
                    $o->seats,
                    $o->quantity,
                    number_format((float) $o->total_price, 0, ',', '.'),
                    $o->tickets->where('is_used', true)->count().'/'.$o->tickets->count(),
                ])->all(),
        );

        $this->command?->info("Halaman publik: /{$org->slug}/{$event->slug}");
        $this->command?->info('Login: owner@floevent.id / password');
    }
}
