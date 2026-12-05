---
name: produk-flo-event
description: Konteks produk & bisnis flo-event untuk keputusan scope, prioritas, harga, dan user story. Load saat membahas APA yang dibangun dan untuk siapa — fitur baru, memutuskan in/out scope, menentukan prioritas, menilai dampak ke monetisasi, menulis acceptance criteria, atau menjawab "paket mana yang dapat fitur ini". Bukan untuk keputusan teknis (itu CLAUDE.md).
---

# Konteks produk flo-event

SaaS manajemen event olahraga Indonesia. Ini konteks **produk**; invarian teknis ada di `CLAUDE.md` dan jangan diulang di sini.

Rujukan lain: `PRD.md`, `docs/*-progress.md` (~30 fitur yang sudah jalan beserta keputusan & gap yang disengaja), `docs/*-release-notes.md`.

## Tiga pengguna, tiga kepentingan

Tiap keputusan scope wajib menyebut yang mana:

- **Organizer** — yang membayar. Member `operator` di bawahnya cuma scan tiket & jalankan pertandingan: tidak boleh membeli paket, membuat event, mengganti rekening, menarik dana, atau meng-acc bukti transfer.
- **Peserta** — manajer tim, pemain, pelari fun run, penonton pembeli tiket. **Bisa tiba dari email tanpa pernah login** — itu alasan beberapa endpoint sengaja publik di balik id (bukti, invoice, kwitansi, QR, sertifikat).
- **Super admin** (kami) — katalog paket & cabang olahraga, harga, verifikasi bukti transfer, pencairan dana, fulfilment domain, refund.

## Model bisnis

- **Paket dibeli sekali per EVENT**, bukan langganan organisasi. Tidak ada tier gratis, tidak ada trial, tidak ada kedaluwarsa. Org baru lahir tanpa apa pun dan wajib checkout sebelum event pertamanya ada.
- Dua paket aktif: **Pro Rp350.000**, **Professional Rp800.000**. `basic` & `starter` dipensiunkan tapi barisnya tidak dihapus (order lama menunjuknya).
- **Empat fitur memisahkan Pro dari Professional**: `online_registration`, `id_card_generator`, `sponsor_logos`, `organizer_profile`. Pro **tidak** dapat — keputusan harga, bukan data rusak. Menggeser salah satunya menggeser alasan orang membayar Professional; itu keputusan harga, tanyakan ke user.
- **Pendapatan kedua: `platform_fee_percent`** dari tiket & biaya pendaftaran (Starter 3%, Professional 1%). **Hanya berlaku di rail `gateway`** — transfer manual uangnya masuk langsung ke rekening organizer dan tidak bisa dipotong. Jadi pendapatan ini bergantung pada organizer yang memilih gateway; trade-off ini sudah diambil sadar. Scope yang mendorong organizer ke manual mengurangi pendapatan.
- **Add-on domain** dijual terpisah (biaya setup + harga registrasi), berlaku di paket mana pun. Bukan feature key.
- **Uang masuk ke satu akun Midtrans platform; transfer ke organizer MANUAL** oleh super admin. Tiap fitur yang menambah volume transaksi juga menambah kerja manual kami — hitung itu di scope.
- **Kode diskon** ada dua jenis: milik super admin untuk checkout paket, dan milik organizer untuk biaya pendaftaran peserta.

## Cara memutuskan scope

- **Siapa yang minta, dan apa yang ia lakukan hari ini tanpa fitur ini?** Workaround yang sudah ada sering sudah cukup. `docs/*-progress.md` penuh "gap yang dinyatakan terbuka" — gap yang disadari dan **sengaja** dibiarkan, bukan kelupaan.
- **Organizer butuh katup, bukan otomatisasi penuh.** Pola yang berulang: sistem **memperingatkan**, manusia **memutuskan**. Larangan bermain diperingatkan di mana-mana, diblokir cuma di dokumen yang manajer tulis sendiri. Refund diputuskan organizer kasus per kasus, tanpa kebijakan per event. Order manual yang sudah ada buktinya tidak pernah hangus otomatis. **Scope yang mengambil keputusan dari organizer biasanya scope yang salah.**
- **Satu fitur, satu pertanyaan.** Produk ini menolak flag yang melipat dua sebab jadi satu: "jendela pendaftaran tutup" dan "paket ini tidak punya form publik" pantas berbunyi berbeda. Kalau user story-mu punya dua "atau", itu dua fitur.
- **Berapa surface yang harus ikut berubah?** Satu fitur sering menyentuh lima tempat: dashboard organizer, halaman publik event, PDF, email, panel super admin. Scope yang lupa satu di antaranya terbit setengah jalan.
- **Milik event atau milik organisasi?** Hampir selalu event — dua event milik organizer yang sama boleh menjawab berbeda. Hanya dua hal yang benar-benar milik organisasi: profil publik organizer dan template sertifikat.
- **Prioritas**: memblokir organizer berjualan > memblokir peserta mendaftar > menambah kerja manual kami > kenyamanan.

## Acceptance criteria

Dari sisi pengguna, bisa diuji, dan **sebutkan keadaan kosong / sebagian / penuh** — produk ini punya kelas bug yang bentuknya "benar saat data penuh, bohong saat data kosong" (strip kosong jadi jahitan terlihat; "Pendaftaran ditutup" di atas event yang tak pernah punya form publik). Sebutkan juga apa yang **sengaja tidak masuk** scope ini; itu separuh nilai dokumennya.

## Batas

- Harga, nama paket, isi paket, dan arah produk: **usulkan, jangan putuskan** — tanya user.
- Jangan merancang skema, memilih kolom, atau memutuskan bentuk API. Itu agent `tech-lead`.
- Effort dinyatakan dalam jumlah tahap + surface yang disentuh, bukan hari.

## Serah terima

Begitu scope jelas, serahkan ke agent `tech-lead` untuk rencana bertahap + `docs/<fitur>-progress.md`.
