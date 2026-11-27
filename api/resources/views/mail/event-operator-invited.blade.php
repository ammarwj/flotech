@component('mail::message')
# Undangan jadi operator event

Halo,

{{ $invitedBy->full_name ?? 'Penyelenggara' }} dari **{{ $organization->name }}** mengundang
kamu untuk membantu mengelola event **{{ $event->name }}** di flo-event.

@component('mail::table')
| | |
|:--- |:--- |
| **Event** | {{ $event->name }} |
| **Penyelenggara** | {{ $organization->name }} |
| **Akses yang diberikan** | {{ implode(', ', $permissionLabels) }} |
@endcomponent

@if ($withPassword)
Akun untuk masuk sudah dibuatkan dengan password sementara di bawah ini.

@component('mail::panel')
**Email:** {{ $invite->email }}
**Password sementara:** {{ $password }}
@endcomponent

Password di atas hanya untuk masuk pertama kali. Begitu kamu masuk, sistem akan
langsung meminta kamu menggantinya — sampai diganti, tidak ada halaman lain
yang bisa dibuka. Jangan pakai ulang password ini di tempat lain.
@else
Kamu sudah punya akun dengan email ini — masuk dengan password yang sudah kamu
pakai selama ini, lalu klik tombol di bawah untuk menerima undangannya.
@endif

@component('mail::button', ['url' => $url])
Lihat Undangan
@endcomponent

Tautan ini berlaku selama 7 hari sejak dikirim. Kalau sudah kedaluwarsa, minta
penyelenggara mengirim ulang undangannya.
@endcomponent
