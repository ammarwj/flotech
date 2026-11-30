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
Buka tautan di bawah untuk membuat password-mu. Begitu tersimpan, kamu langsung
masuk ke event ini — tidak ada langkah lain.

@component('mail::button', ['url' => $url])
Buat Password & Mulai
@endcomponent

Akunmu memakai alamat **{{ $invite->email }}**.
@else
Kamu sudah punya akun dengan email ini. Buka tautan di bawah, masuk seperti
biasa, dan undangannya langsung diterima.

@component('mail::button', ['url' => $url])
Buka Undangan
@endcomponent
@endif

Tautan ini berlaku selama 7 hari sejak dikirim. Kalau sudah kedaluwarsa, minta
penyelenggara mengirim ulang undangannya. Jangan teruskan email ini — tautannya
memberi akses ke event di atas.
@endcomponent
