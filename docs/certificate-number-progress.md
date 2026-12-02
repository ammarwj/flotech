# Nomor sertifikat: manual + format otomatis per event

Status: **selesai** — 2026-12-03. `CertificateNumberTest` 27 lolos; suite penuh
lolos dengan 2 gagal di `EventOperatorTest`
(`EventOperatorInvitedMail::$password` tidak ada) yang **tidak** disentuh kerja
ini — berasal dari suntingan paralel di jalur operator event.

## Keputusan (dikonfirmasi user)

1. **Format otomatis disetel per EVENT** — kolom `events.certificate_number_format`,
   nullable. `null` = ikut default `config('certificate.number_format')`. Sejalan
   invarian "paket milik event": dua event satu organizer boleh menjawab berbeda,
   dan event lama tidak berubah perilakunya sama sekali.
2. **Nomor manual per penerima, opsional** — `recipients[].number` di payload
   terbitkan. Terisi = dipakai apa adanya; kosong = auto dari format. Satu pintu,
   tidak ada mode batch yang harus dijaga sejalan.
3. **Nomor boleh diedit sesudah terbit**, dengan **render ulang PDF**:
   `PATCH certificates/{certificate}`. Nomor manual pasti ada yang salah ketik,
   dan nomor itu tercetak di PDF **dan** di QR verifikasi.

## Invarian yang wajib dijaga

- **`CertificateNumber` satu-satunya yang mengeja format.** Token dibaca di satu
  tempat, dan pratinjau di klien memanggil endpoint yang sama
  (`POST certificate-number-preview`) alih-alih menyusun ulang di klien — bug
  `effective_payment_method` dalam bentuk lain. Lebar `{SEQ:n}` juga dibaca dari
  jawaban server (`sequence_token`), **bukan** dari state dropdown: versi
  pertama menyimpannya lokal dan dropdown-nya berbunyi "empat angka" di atas
  format ber-`{SEQ:3}`.
- **Satu pintu tulis untuk formatnya: tab Pengaturan di `/organizer/certificates`.**
  Kartunya **tidak** ada di form edit event — dua pintu untuk satu kolom berarti
  satu di antaranya menulis nilai basi, dan form event adalah pintu yang
  mengirim seluruh event sekaligus. Panel di tab itu mem-PATCH **hanya**
  `certificate_number_format`. Halaman terbitkan menautkannya lewat
  `CERTIFICATE_SETTINGS_HREF`, satu-satunya ejaan URL-nya.
- **Kolom nomor per penerima menolak `{`.** Format yang diketik di sana adalah
  kesalahan yang field itu undang, dan tanpa cabang ini pesannya "nomor ini
  dipakai dua kali" (benar, tak berguna). Closure-nya **wajib di atas**
  `distinct`/`unique`: Laravel berhenti di rule pertama yang gagal.
- **Urutan DITURUNKAN dari baris tersimpan, tidak pernah disimpan sebagai
  counter.** Bagian literal format yang sudah dirender **adalah** scope-nya
  (bulan, tahun, event, prefix) — tidak ada aturan kedua. Konsekuensi yang
  justru diinginkan: **nomor manual ikut menempati urutan** kalau bentuknya
  cocok, jadi auto sesudahnya tidak bentrok.
- **Tanpa kolom `number_source`.** Nomor manual dan otomatis duduk di kolom yang
  sama dengan unique index yang sama; provenance tidak dibaca siapa pun, dan
  mengedit nomor membuat kolom itu bohong satu langkah kemudian.
- **Ganti nomor = render ulang PDF.** Nomor tercetak di dokumen dan di QR
  (`verifyUrl()`); menulis kolomnya saja membuat kertas dan catatan berselisih.
- **Nomor boleh memuat `/`** (`001/JUARA/XII/2026` adalah bentuk yang dipakai di
  Indonesia), jadi rute verifikasi **wajib** catch-all: `->where('number','.*')`
  di API dan `[...number]` di Next. Rute `{number}` biasa tidak akan pernah
  cocok dan QR-nya 404.

## Langkah

- [x] Baca permukaan yang ada (service, controller, config, blade, verify page)
- [x] `App\Support\CertificateNumber` — token + render + urutan
- [x] Migrasi `add_certificate_number_format_to_events_table`
- [x] `Event::$fillable` + `EventResource`
- [x] `config/certificate.php`: `number_format` default
- [x] `CertificateService`: `nextNumber(Event)`, nomor manual, `renumber()`
- [x] `GenerateCertificatesRequest`: `recipients.*.number`
- [x] `UpdateCertificateRequest` + `CertificateController@update` + rute
- [x] Rute verifikasi catch-all (API + Next `[...number]`)
- [x] Pratinjau format: `POST certificate-number-preview`
- [x] `Store/UpdateEventRequest`: `certificate_number_format`
- [x] Frontend: kartu format (`certificate-number-card.tsx`) — dua mode radio
      (otomatis sistem / format sendiri), dropdown lebar `{SEQ:n}`, token lain
      di `<details>` klik-untuk-sisipkan, tiga contoh nomor
- [x] Frontend: tab **Pengaturan** di `/organizer/certificates` (`?tab=settings`,
      `number-settings-panel.tsx`) — pemilih event + simpan satu field
- [x] Frontend: kartu dihapus dari `EventForm` (satu pintu tulis)
- [x] Frontend: input nomor manual di halaman terbitkan + tombol terbitkan
      sticky di bawah
- [x] Frontend: edit nomor di daftar sertifikat
- [x] Tests
