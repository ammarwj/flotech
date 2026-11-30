<?php

namespace App\Http\Resources;

use App\Models\GameMatch;
use App\Services\MatchClockService;
use App\Services\MatchNumberService;
use Illuminate\Http\Request;
use Illuminate\Http\Resources\Json\JsonResource;

/**
 * @mixin GameMatch
 */
class MatchResource extends JsonResource
{
    /**
     * @return array<string, mixed>
     */
    public function toArray(Request $request): array
    {
        return [
            'id' => $this->id,
            'category_id' => $this->category_id,
            'stage' => $this->stage,
            'round' => $this->round,
            'group_name' => $this->group_name,
            'bracket' => $this->bracket,
            'order' => $this->order,
            'leg' => $this->leg,
            // Nomor partai dan asal tiap slot — "P12", "Pemenang P5". Diturunkan
            // di server (lihat MatchNumberService) dan ditempel ke baris oleh
            // pembaca jadwal; null berarti pintu ini tidak menempelkannya, dan
            // klien mencetak "TBD" seperti sebelumnya. Jadi pintu yang lupa
            // kehilangan keterangan, tidak pernah salah keterangan.
            'match_no' => $this->numberInfo()['number'] ?? null,
            'home_source' => $this->numberInfo()['home_source'] ?? null,
            'away_source' => $this->numberInfo()['away_source'] ?? null,
            'home_team' => $this->teamSummary($this->whenLoaded('homeTeam')),
            'away_team' => $this->teamSummary($this->whenLoaded('awayTeam')),
            'home_team_id' => $this->home_team_id,
            'away_team_id' => $this->away_team_id,
            'home_score' => $this->home_score,
            'away_score' => $this->away_score,
            'home_penalty' => $this->home_penalty,
            'away_penalty' => $this->away_penalty,
            'sets' => $this->sets,
            // A squad tie carries its partai instead of a run of sets; home/away
            // score above is how many of them each side won. Each partai is
            // handed its parent back so it can name its lineup from the rosters
            // already loaded here, rather than querying for them itself.
            'rubbers' => $this->whenLoaded('rubbers', fn () => RubberResource::collection(
                $this->rubbers->each(fn ($rubber) => $rubber->setRelation('match', $this->resource)),
            )),
            'status' => $this->status,
            'confirmed' => $this->confirmed_at !== null,
            'scheduled_at' => $this->scheduled_at?->toIso8601String(),
            'venue' => $this->venue,
            // Catatan organizer. Tidak ada MatchResource publik tersendiri, dan
            // itu memang yang diinginkan: "tampil kalau terisi" diputuskan saat
            // render — null tidak merender apa pun — bukan dengan menahan
            // field-nya, persis cara `venue` di atas sudah berperilaku.
            'notes' => $this->notes,
            // Tautan siaran, terbit dengan alasan yang sama persis dengan
            // `notes` di atasnya: tidak ada MatchResource publik tersendiri,
            // dan "tampil kalau terisi" diputuskan saat render. Sudah divalidasi
            // http/https saat ditulis (`SafeUrl`) — itu yang membuat ia aman
            // dipasang sebagai href di halaman yang dibaca pengunjung.
            'stream_url' => $this->stream_url,
            // Babak & jam, atau null untuk cabang set dan tie beregu yang tidak
            // punya babak. Diturunkan tiap pembacaan, tidak pernah disimpan —
            // lihat MatchClockService. Di-resolve lewat `app()` karena
            // JsonResource tidak bisa menerima constructor injection.
            'clock' => app(MatchClockService::class)->snapshot($this->resource),
        ];
    }

    /**
     * What MatchNumberService stamped on this row, or an empty array when
     * nothing did.
     *
     * @return array<string, mixed>
     */
    protected function numberInfo(): array
    {
        $info = $this->resource->getAttribute(MatchNumberService::ATTRIBUTE);

        return is_array($info) ? $info : [];
    }

    /**
     * @param  mixed  $team
     * @return array<string, mixed>|null
     */
    protected function teamSummary($team): ?array
    {
        if (! $team) {
            return null;
        }

        // Lewat kategori, dan null kalau relasinya tidak dimuat: setiap pembaca
        // jadwal lewat GameMatch::fixtureRelations() yang memuatnya, dan menarik
        // event per baris di sini adalah 316 query diam-diam yang justru
        // dihindari daftar relasi itu.
        $event = $this->category?->event;

        return [
            'id' => $team->id,
            'name' => $team->name,
            'logo_url' => $team->logo_url,
            // Apa yang tercetak di bawah namanya — nama PB, sekolah, komunitas.
            // Digabung di server, bukan dengan mengirim `custom_fields` mentah
            // lalu membiarkan kartu menjodohkannya dengan skema: itu bug
            // `effective_payment_method` lagi, dan di sini payload mentahnya
            // juga akan memuat jawaban yang tidak pernah diminta terbit.
            // Kosong untuk event yang tidak mencentang apa pun, jadi kartu cukup
            // merender daftar yang diterimanya.
            'tags' => $event
                ? $team->scheduleTags($event->registrationForm())
                : [],
            // Sama seperti 'tags', untuk kartu bracket — flag terpisah
            // (`in_bracket`) karena slot bracket lebih sempit dari kartu
            // jadwal, lihat RegistrationForm::bracketTags().
            'bracket_tags' => $event
                ? $team->bracketTags($event->registrationForm())
                : [],
        ];
    }
}
