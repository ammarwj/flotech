# Acara Umum — event yang cuma menjual tiket

Cabang ke-13, `sports.scoring = 'ticket'`. Tidak ada pertandingan dan tidak ada
pendaftaran peserta: yang dijual **tiket penonton**, dan itu seluruh event-nya.
Dua kasus yang memintanya:

1. **Closing ceremony di samping turnamennya.** SLEKOORS CUP 2026 menjalankan
   kategori basket di satu event; acara penutupannya event kedua yang cuma
   butuh tiket. Paketnya milik event (invarian paket-milik-event), jadi dua
   event satu organizer memang boleh menjawab beda.
2. **Organizer yang sudah punya web sendiri** dan cuma memakai gerbang tiket
   kami. Jalurnya **white-label yang sudah ada** — add-on domain +
   `Event::isWhiteLabel()`; tidak ada embed/iframe dan tidak ada API publik.

Paket: **Pro / Professional apa adanya.** `qr_tickets` sudah ada di keduanya,
jadi nol baris katalog paket yang disentuh.

## Bentuk: nilai keempat di satu kolom, bukan kolom kedua

`sports.scoring` sudah menjawab bentuk event, bukan cuma cara skor dibaca —
itu yang `'none'` tetapkan. `'ticket'` adalah jawaban keempat di kolom yang
sama, bukan `events.event_kind` di sebelahnya: dua kolom berarti organizer
memilih cabang yang lalu tidak berarti apa-apa, dan tiap gate harus membaca
keduanya lalu sepakat soal mana yang menang — bentuk bug `effective_payment_method`.

```
sports.scoring: goal | set | none | ticket

  goal/set  fixture, klasemen, bracket, pendaftaran tim, tiket
  none      race_categories, BIB, race-scan           (TIDAK jual tiket)
  ticket    tiket penonton saja                       (tanpa fixture, tanpa peserta)
```

> **Invarian: `isCompetitive()` dan `sellsTickets()` adalah DUA pertanyaan.**
> Sampai sekarang keduanya satu — `Catalog::isCompetitive()` dipakai gate
> fixture **dan** gate tiket di `TicketCategoryController::ensureTicketsEnabled()`,
> dan itu kebetulan selaras karena 12 cabang yang ada tidak punya kasus yang
> memisahkannya. Acara Umum **adalah** kasus itu: tidak ada yang dijadwalkan,
> tapi tiketnya justru satu-satunya isi event. Dibiarkan satu, gate tiket
> menolak 422 event yang seluruh gunanya menjual tiket — dengan pesan yang
> menyuruh organizer ke halaman Peserta Lomba yang tidak ada. Ujilah dengan
> **membandingkan** ketiga bentuk pada satu endpoint tiket (kompetisi 201,
> acara umum 201, fun run 422); assert acara umum lolos sendirian akan hijau
> di build yang membuka tiket untuk fun run juga.

> **Invarian: gate yang dieja NEGATIF wajib dibalik jadi POSITIF.** Ini
> pelajaran `'none'` persis terulang, dan dua tempat terjangkit:
> `web/lib/race.ts` `hasFixtures()` dieja `scoring !== "none"`, dan
> `web/lib/scoring.ts` `standingsContextOf()` dieja `=== "set" ? … : "goal"`.
> Nilai keempat lolos dari negasi sebagai **kompetitif** — tab Jadwal,
> Klasemen, dan Pendaftaran menyala di atas event yang tak bisa punya satu pun,
> tanpa error. Yang sudah positif sejak awal (`MatchClockRules`,
> `SquadRules`, keduanya `=== 'goal'`) tidak perlu disentuh, dan itu memang
> alasan keduanya ditulis begitu.

> **Invarian: rail punya TIGA nilai sekarang, jadi `"both"` berhenti jadi nama
> yang benar.** `EVENT_NAV.rail` dulu `competition | race | both`, dan
> `competition` memikul dua arti: "butuh fixture" (Jadwal, Klasemen, Jaminan)
> **dan** "butuh gerbang tiket" (Tiket, Scan Tiket). Acara Umum memisahkannya —
> ia butuh yang kedua dan tidak boleh melihat yang pertama. Jadi satu axis
> `kinds: EventKind[]` menggantikannya: baris menyebut bentuk event yang
> memilikinya, dan `"both"` yang sebenarnya berarti "ketiganya" tidak lagi
> harus diingat sebagai dua. `EventKindGuard` (dulu `RaceRouteGuard`) menerima
> daftar yang sama, jadi menu dan guard tidak bisa berselisih soal ke mana
> sebuah tab bermuara.

## Tiga pertanyaan, bukan satu flag dan dua negasinya

Ini bentuk yang muncul saat dikerjakan, dan ia yang menjelaskan kenapa tiap
test di `GeneralEventTest` membandingkan **tiga** cabang:

|                 | dijadwalkan? | ada yang mendaftar? | jual tiket? |
|-----------------|--------------|---------------------|-------------|
| `football`      | ya           | ya                  | ya          |
| `fun_run`       | tidak        | ya                  | tidak       |
| `general_event` | tidak        | tidak               | ya          |

Tiap **pasang** cabang sepakat di dua dari tiga — itu persis cara satu gate bisa
menggantikan gate lain selama 12 cabang lalu diam-diam berhenti. Jadi ada tiga
pembaca di `Catalog`, bukan satu: `isCompetitive()`, `takesEntrants()`,
`sellsTickets()`. Assert satu sisi tak membuktikan apa pun di kedua arah.

## Migrasi

- [x] `2026_12_02_100000_seed_general_event_sport` — baris cabang disemai di
      migrasi, **bukan** `SportSeeder` (presedens `seed_fun_run_sport`).
      Idempoten, `sort_order` di akhir, `down()` menolak kalau sudah ada event
      memakainya. `general_event` / "Acara Umum" / 🎟️.
- [x] `participant_modes: ['single']` — tidak dibaca siapa pun di cabang ini,
      tapi itu yang mematikan `usesSquadFields()`/`showsPlayerStats()` tanpa
      satu gate pun ditambah.
- [x] Ketiga config rulebook null, `default_match_minutes` 0.

## Backend

- [x] `Sport::SCORING` += `'ticket'` + docblock kolomnya ditulis ulang (empat
      nilai, dua di antaranya bukan gaya skor)
- [x] `Catalog::sellsTickets()` — `goal|set|ticket`
- [x] `Catalog::takesEntrants()` — `goal|set|none`
- [x] `Catalog::isCompetitive()` **tidak berubah** (`goal|set`)
- [x] `TicketCategoryController::ensureTicketsEnabled()` → `sellsTickets()`
- [x] `Event::registrationIsPubliclyOpen()` += `takesEntrants()` — separuh
      ketiga, di samping jendela dan paket. Tanpa itu `registration_is_open`
      true dari kolom jendela saja, dan **empat** surface publik memasang
      tombol "Daftar" atas pintu yang tidak ada
- [x] `PublicEventResource.online_registration_enabled` += `takesEntrants()` —
      **ditemukan saat verifikasi live, bukan saat membaca kode.** Lihat
      section di bawah
- [x] `StoreEventRequest` kategori → `isCompetitive() ? required : nullable`
      (dulu `scoringOf() === 'none'` — negasi yang akan menagih kategori
      kompetisi dari event yang tak bisa punya)
- [x] `EventController::syncCategories()` early-return → `! isCompetitive()`
- [x] `sportTypeFor()` — **tidak disentuh**, empat tabelnya sudah termasuk
      `ticketCategories`
- [x] rail race (`BibController`, `RaceScanController`, `PublicRaceController`,
      `RaceCategoryController`, `RacePeriodController`) — **tidak disentuh**,
      semuanya sudah `!== 'none'` yang menolak nilai keempat

## Frontend

- [x] `web/types/api.ts` — union `scoring` += `"ticket"` + docblock
- [x] `web/lib/event-kind.ts` **baru** — `EventKind`, `ALL_EVENT_KINDS`,
      `eventKind()`, `eventKindOfSport()`, `sellsTickets()`
- [x] `web/lib/race.ts` — `isRaceEvent`/`isRaceSport` delegasi, `hasFixtures()`
      negatif → positif
- [x] `EVENT_NAV.rail` → `kinds: EventKind[]` + empat konstanta bernama
      (`ANY_EVENT`/`COMPETITION`/`RACE`/`TICKETED`) + kedua pembacanya.
      `eventNavFor()` gagal **terbuka** saat loading, `operatorLandingHref()`
      gagal **tertutup** — yang pertama merender menu, yang kedua memilih
      tujuan
- [x] `RaceRouteGuard` → `EventKindGuard` (`allow: EventKind[]`), 10 pemanggil.
      Penolakannya di-key pada **apa event-nya**, bukan apa yang halaman mau —
      versi dua sisi cuma bisa menawarkan rail sebelahnya
- [x] `/registration-form` dapat guard **pertamanya** (`competition|race`):
      acara umum tidak punya pintu yang membaca skema itu
- [x] halaman publik — `isCompetition` di 5 titik, `fallbackTab` → Info
- [x] `PublicEventCard` + `/organizer/events` — tiga angka kompetisi
      disembunyikan
- [x] `event-form.tsx` — `isCompetition` di 6 titik, **cabang kartu ketiga**
      ("Tiket Penonton"), prop preview `isRace` → `showCategories`
- [x] `/organizer/certificates/generate` — acara umum keluar dari dropdown
- [x] `/organizer/tickets` + `/events/{id}/tickets` + `tickets/buyers` — acara
      umum **ikut**, lewat `sellsTickets()` bukan `!isRaceEvent()`
- [x] `/admin/sports` — `<option value="ticket">` + tipe `SportForm.scoring`
      dibaca dari `SportDef["scoring"]` supaya nilai baru tak bisa terlewat
- [x] `bunx tsc --noEmit` bersih

### Yang sengaja TIDAK diubah di frontend

- **`standingsContextOf()`** (`web/lib/scoring.ts`) tetap `=== "set" ? … :
  "goal"`. Terlihat seperti negasi yang sama, tapi ia dipanggil **per
  `event_categories`** — dan acara umum tidak punya satu pun, sama seperti fun
  run sekarang. Secara struktural tak terjangkau; mengubahnya menambah cabang
  yang tak pernah jalan.
- **Tab strip halaman publik** tetap `tabs.length > 1`. Ia bertanya "ada
  pilihan?", bukan "cabang apa" — dan pertanyaan itu sudah benar.
- **`isRace` yang tersisa** di `event-form.tsx` (kartu mana yang mengganti
  editor kategori), halaman edit (`raceSetup`), halaman publik (`registerHref`,
  `registerLabel`), `/organizer/bibs*` (race-only). Keempatnya benar-benar
  tentang lomba.

## Test

- [x] `GeneralEventTest` — 8 test, 54 assertion, semuanya **membandingkan tiga
      cabang**: matriks tiga gate, clock/squad/discipline mati tanpa gate-nya
      disentuh, gate tiket tiga bentuk satu endpoint, gate paket **masih**
      berlaku untuk acara umum (403 + `errors.feature`), kategori kompetisi
      nullable, `syncCategories` tidak menyapu (bandingkan sebelum/sesudah),
      `registrationIsPubliclyOpen()` false sementara `isRegistrationOpen()`
      tetap true
- [x] `CatalogTest` hitungan cabang 10 → 11 + assert `scoring` keempat
- [x] suite penuh: **1369 lolos, 8170 assertion.** Dua gagal, keduanya
      **pre-existing** (`EventOperatorTest` → `EventOperatorInvitedMail::$password`
      undefined) — dikonfirmasi gagal identik di tree bersih lewat `git stash`,
      dan file mail itu tidak termasuk 32 file yang perubahan ini sentuh.
- [x] `bunx eslint` identik baseline (12 problem / 7 error, semuanya
      pre-existing di `useEffect`+`setState` yang sudah ada)
- [x] verifikasi di app sungguhan (lewat API, DB lokal)

## Catatan dari verifikasi live

Satu hal yang tidak terlihat saat membaca kode, hanya saat menjalankannya —
pola yang sama dengan dua temuan live fun run (`EventCategoryRules::make()` dan
early-return `syncCategories()`), dan di tempat yang sama persis: **flag publik
yang menjawab "ada pintunya?" dengan cuma bertanya ke paket.**

`PublicEventResource.online_registration_enabled` dieja
`PlanGate::allows($event, 'online_registration')` saja. Payload acara umum
pertama yang saya periksa menjawab:

```
registration_is_open        False   ← benar (sudah diperbaiki di Event model)
online_registration_enabled True    ← SALAH
tickets_on_sale             True
```

Dan `showRegistrationClosed` di halaman event mensyaratkan **ketiganya**
(`online_registration_enabled && !registration_is_open && belum mulai`) — jadi
acara umum di paket Professional memasang **"Pendaftaran ditutup"** di atas event
yang tidak pernah terbuka dan tidak pernah bisa. Itu persis noise yang flag itu
ada untuk mencegah, datang lewat flag itu sendiri.

Sebabnya struktural: untuk 12 cabang, "paket memberi `online_registration`" dan
"event ini punya form publik" adalah jawaban yang sama — tiap cabang punya
sesuatu untuk digerbang paket. Acara umum tidak punya: tidak ada
`event_categories`, tidak ada `race_categories`, tidak ada yang bisa dirender
`/register`. Keduanya sekarang membaca `Catalog::takesEntrants()` yang sama,
jadi tidak bisa berselisih soal apakah pintunya ada.

Test-nya `test_the_public_payload_offers_tickets_and_says_nothing_about_registration`,
dengan **tiga** event sesuai invarian di CLAUDE.md: (false,false) acara umum,
(true,true) football jendela buka, (true,false) football jendela tutup — dua
event tidak bisa membedakan kedua flag.

### Yang diverifikasi di app sungguhan

- Migrasi: jalan, `general_event`/`Acara Umum`/`ticket`/`['single']`/0 menit,
  `sort_order` 10. **Rollback lalu re-migrate** → tetap tepat satu baris.
- `GET /api/v1/catalog` menerbitkan 13 cabang; `fun_run` dan `general_event`
  berdampingan dengan `scoring` berbeda.
- `POST events` dengan `sport_type: general_event` **tanpa `categories`** → 201.
- `POST ticket-categories` **tiga bentuk, satu endpoint**: acara umum 201,
  fun run 422 (pesan cabang, tanpa `errors.feature`), basket tanpa kategori
  kompetisi 422 di `categories`.
- Publikasi → `GET public/events/{org}/{event}`: kedua flag pendaftaran false,
  `tickets_on_sale` true, `categories` 0, dan **`plan` tidak ada di payload**
  (invarian payload publik tetap utuh).
- Data verifikasi dibersihkan dari DB lokal sesudahnya.

### Belum diuji

- **Belum dibuka di browser.** Yang diverifikasi di atas API + DB; menu event,
  tiga cabang kartu di form, `EventKindGuard`, dan tab halaman publik baru
  diperiksa lewat `tsc` dan pembacaan kode.

## Sengaja TIDAK dikerjakan

- **Paket baru.** Pro Rp350.000 sudah membawa `qr_tickets`. Paket "Tiket" yang
  lebih murah akan menambah baris katalog yang `planCovers()` harus tetap
  monoton terhadapnya — Tiket → Pro belum tentu lolos, dan itu rantai upgrade
  ketiga yang harus dijaga. Layak nanti kalau harganya jadi keberatan nyata,
  bukan sekarang.
- **Embed widget / API publik.** White-label yang sudah ada menjawab kasus
  "sudah punya web sendiri": halaman event dilayani di hostname mereka dan
  tautan balik platform hilang.
- **Pendaftaran peserta.** Acara umum tidak punya peserta. Kalau suatu hari
  butuh RSVP, itu `race_categories` yang dilonggarkan, bukan rail keempat.
