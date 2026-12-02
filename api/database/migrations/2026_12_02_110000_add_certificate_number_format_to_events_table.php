<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Bentuk nomor sertifikat yang diterbitkan event ini, mis.
 * `{SEQ:3}/JUARA/{MONTH_ROMAN}/{YYYY}`.
 *
 * Per EVENT, bukan per organisasi dan bukan per template. Alasannya sama dengan
 * invarian "paket milik event": dua turnamen milik organizer yang sama berhak
 * menjawab berbeda soal penomorannya — satu memakai penomoran surat keputusan
 * universitas, satu lagi penomoran liga — dan setiap pintu harus bisa
 * mengatakannya. Template sertifikat sengaja bukan tempatnya: ia milik org dan
 * dipakai ulang lintas musim, jadi format yang menempel di sana akan membuat
 * mengganti desain diam-diam mengganti penomoran.
 *
 * **Nullable tanpa backfill**, dan null adalah keadaan produksi yang benar:
 * `CertificateNumber::formatFor()` menjatuhkannya ke
 * `config('certificate.number_format')`, yang mengeja persis skema
 * `CERT-2026-12-0001` yang sudah dipakai sebelum kolom ini ada. Jadi tiap event
 * lama menerbitkan nomor yang sama bentuknya seperti kemarin, dan tidak ada satu
 * baris pun yang perlu disentuh.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->string('certificate_number_format', 120)->nullable()->after('rules_config');
        });
    }

    public function down(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->dropColumn('certificate_number_format');
        });
    }
};
