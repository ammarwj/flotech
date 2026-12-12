<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/**
 * Apakah checkout tiket menanyakan No. HP pembeli — dan kalau ya, wajib atau
 * tidak. `off|optional|required`.
 *
 * Per EVENT, alasan yang sama dengan invarian "paket milik event": satu
 * organizer boleh menjalankan konser yang mem-blast WA ke tiap pembeli dan
 * pertandingan sore yang cuma butuh email, dan tiap pintu harus bisa
 * mengatakannya. Bukan per `ticket_categories`: form pembeli satu untuk satu
 * keranjang, jadi dua kategori di satu checkout tidak bisa menjawab berbeda.
 *
 * **Tiga keadaan, bukan boolean**, karena ketiganya dijawab oleh satu kolom
 * yang dibaca dua kali dengan dua operator (pola `SquadRules::starters`):
 * `off` menghapus field-nya, `required` menolak submit yang mengosongkannya.
 * Boolean `asks_phone` + boolean `phone_required` adalah dua kolom yang bisa
 * berselisih ("tidak ditanya tapi wajib") dan satu di antaranya harus
 * di-clamp oleh aturan kedua.
 *
 * **Default non-null `optional`, bukan nullable**, dan di sini itu benar
 * meski invarian `landing_stat_settings` berkata sebaliknya: tidak ada lapis
 * platform di bawahnya untuk diwarisi, jadi null cuma akan jadi ejaan kedua
 * dari `optional`. `optional` **adalah** perilaku sebelum kolom ini ada, jadi
 * tiap event lama bertanya persis seperti kemarin tanpa satu baris pun
 * disentuh.
 */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->string('ticket_buyer_phone', 16)->default('optional')->after('certificate_number_format');
        });
    }

    public function down(): void
    {
        Schema::table('events', function (Blueprint $table) {
            $table->dropColumn('ticket_buyer_phone');
        });
    }
};
