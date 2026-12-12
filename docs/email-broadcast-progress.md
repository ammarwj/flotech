# Broadcast email ke peserta — progress

Organizer menyurati peserta sebuah event sekaligus: pembeli tiket, tim terdaftar,
pelari fun run — disaring per rail **dan** per keadaan bayar. Dikarang di
`/organizer/events/{id}/broadcast`, dikirim lewat queue, dan tiap penerimanya
tercatat.

## Keputusan yang sudah diambil (jangan dibuka ulang tanpa alasan baru)

| Keputusan | Nilai | Kenapa |
|---|---|---|
| Gating paket | feature key `email_broadcast`, **kedua paket** dapat | Ada di katalog supaya bisa dijual/dicabut tanpa deploy; hari ini Pro & Professional sama-sama dapat |
| Akses | `org.admin` saja | Mengirim email atas nama organisasi ke ratusan orang itu outward-facing dan tak bisa ditarik kembali; operator scan tiket tidak boleh |
| Isi | Judul + badan **rich text** (`RichTextEditor`) | Awalnya Markdown di textarea; diubah atas permintaan user — tebal/miring/tautan/daftar/gambar. Memakai editor & `HtmlSanitizer` yang sudah ada, bukan yang baru |
| Penjadwalan | Tidak ada | Kirim sekarang; tidak ada kolom `scheduled_at` yang butuh penulis kedua |

## Invarian

> **Penerima di-SNAPSHOT, bukan di-resolve saat kirim.** `create()` menulis satu
> baris `event_broadcast_recipients` per alamat di dalam transaksi yang sama
> dengan broadcast-nya. Audiens bergerak terus — satu tim melunasi tagihan di
> menit yang sama — jadi daftar yang di-resolve ulang di job membuat laporan
> "terkirim ke 412" berbicara tentang himpunan yang sudah tidak ada. Alasan yang
> sama dengan snapshot rekening di `withdrawals`.

> **Idempotensi = unique index `(broadcast_id, email)`, bukan cek di job.**
> Pola `wallet_transactions`: worker yang di-retry setelah timeout tidak boleh
> mengirim surat kedua ke orang yang sama. Job per penerima hanya memproses
> baris ber-`status = 'pending'`, dan menandainya sesudah transport menerima
> (pola `SendCertificateJob` dengan `sendNow()`).

> **Status broadcast DITURUNKAN dari pencacah penerimanya.** Tidak ada kolom
> `status`/`sent_at` di `event_broadcasts`: "masih jalan" adalah "ada baris
> pending", dan kolom yang bisa berselisih dengan hitungan barisnya adalah
> larangan-tersimpan dengan nama lain (pola `DisciplineService`).

> **Dua sumbu di `teams`, dan yang mati wajib dibuang.** `teams.status`
> (organizer menerima) terpisah dari `teams.payment_status` (uang masuk).
> Menyurati 129 tim `rejected` yang berstatus bayar `paid` adalah mengirim info
> peserta ke orang yang sudah ditolak. Audiens tim karena itu disaring
> `status IN ('pending','approved')` **lalu** keadaan bayarnya.

> **Tim entri offline tidak punya email sama sekali.** `teams` menyimpan
> `contact_phone`, bukan email; alamatnya datang dari `manager_user_id → users`.
> Di produksi **1415 dari 1837** tim hidup tidak punya akun manajer, jadi rail
> ini menjangkau ~23% tim. Pratinjau **wajib** menyebut angka yang dilewati —
> organizer yang mengira surat sampai ke semua tim adalah mode gagal fitur ini.

> **Pratinjau memakai resolver yang SAMA dengan kirim** (pola
> `plan-orders/discount-preview` & `upgradeOptions()`), jadi tidak ada audiens
> yang dihitung di layar lalu berbeda isinya di kasir.

## Tahap

- [x] **1. Skema & katalog paket** — 2 migrasi tabel, 1 migrasi baris
      `feature_definitions` + `plan_features`, `PlanSeeder` +
      `FeatureDefinitionSeeder`, `email_broadcast` di `fullPlan()` test
- [x] **2. Backend** — `App\Support\BroadcastAudiences` (katalog + closure
      resolver), `BroadcastBody`, dua model, `EventBroadcastService`,
      `EventBroadcastMail` + view, `SendBroadcastEmailJob`, FormRequest abstrak +
      dua turunan, Resource, Controller, rute `org.admin`, gate `email_broadcast`
- [x] **3. Frontend** — tipe, `lib/api/broadcasts.ts`, `isBroadcastEnabled()` di
      `lib/plan.ts`, baris `EVENT_NAV`, halaman compose + riwayat
- [x] **4. Test** — `EventBroadcastTest`, 13 test / 48 assertion, hijau
- [x] **5. Verifikasi di app sungguhan** — migrasi jalan di Postgres lokal
      (kedua tabel + unique index + baris `email_broadcast` di kedua paket),
      keenam resolver dijalankan atas data nyata (Attention 9.0: 3 pembeli lunas
      yang ter-dedupe jadi 2 alamat; INTEREN PINISI CUP 9: 10 manajer tim),
      image worker di-rebuild, dan satu broadcast uji terkirim lewat Horizon
      (`01a26c7a-…`, dua baris `sent`, Mailtrap sandbox). Surat yang dirender
      terbukti masih membawa `<strong>` dan tautannya.

## Temuan saat implementasi

> **SQLite tidak menolak kolom tak dikenal di select eager-load; Postgres
> menolak.** Keempat bacaan ke `users` ditulis `name`, sementara kolomnya
> `full_name` — dan 15 test tetap hijau sampai organizer membuka halamannya dan
> Postgres menjawab 42703. Dibuktikan empiris: ejaan lama dikembalikan, test rail
> tim dijalankan, lulus. Dua hal lain ikut menyembunyikannya — helper test selalu
> mengisi `contact_name` sehingga `?:` korslet sebelum menyentuh
> `manager->full_name`, dan `author_name` tak pernah diassert siapa pun. Karena
> itu penjaganya **tidak bisa** berupa "request-nya sukses": ia wajib membaca
> balik string-nya, dengan `contact_name` sengaja null supaya satu-satunya jalan
> yang menyentuh kolom itu benar-benar dilewati. Ujilah dengan **membalik
> ejaannya** dan memastikan test-nya jatuh; assert yang kebetulan lolos di kedua
> build bukan penjaga.

> **Laravel TIDAK meng-escape HTML di mail markdown.** Docblock versi pertama
> fitur ini mengklaim sebaliknya, mengutip `html_input => 'escape'` di
> `Illuminate\Mail\Markdown` — baris itu memang ada, tapi **hanya** di cabang
> `withSecuredEncoding()`. `converter()` biasa cuma menyetel
> `allow_unsafe_links`, jadi `html_input` tetap `allow` bawaan CommonMark dan
> `<script>alert(1)</script>` yang diketik organizer terkirim sebagai tag
> sungguhan (premailer bahkan ikut memberinya `style`). Yang menangkapnya test
> yang mengassert **dua** hal sekaligus: emphasis tetap terender (jadi parser-nya
> benar-benar jalan) **dan** tag-nya tidak (jadi jalan dengan escaping). Masing-
> masing assert sendirian lolos — satu di build yang tidak merender apa pun, satu
> di build yang merender segalanya. Penambalnya `App\Support\BroadcastBody`,
> allow-list bergaya `SafeUrl`.
>
> **Sesudah body jadi rich text, penambalnya berpindah**: `BroadcastBody`
> dihapus, dan sanitasinya kini mutator `EventBroadcast::body()` →
> `HtmlSanitizer::clean()`, mekanisme yang sama dengan `events.description`. View
> mail kembali mencetak `$broadcast->body` — benar **karena** kolomnya sudah
> bersih di sisi tulis, bukan karena renderer mail-nya bisa dipercaya.

## Langkah deploy

- `php artisan migrate` (dua tabel + baris katalog fitur).
- **Rebuild image worker** — `SendBroadcastEmailJob` kelas baru, dan
  `worker`/`scheduler` tidak punya volume mount (lihat memory: kelas baru →
  `__PHP_Incomplete_Class`).
