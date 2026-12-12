@component('mail::message')
@if ($recipient->name)
Halo **{{ $recipient->name }}**,
@endif

{{-- Rich text the organizer laid out, already sanitised: the column only ever
     holds what `EventBroadcast::body()` let through HtmlSanitizer, so printing it
     raw is the correct read and `{{ }}` would show `<p>` tags as text. The outer
     markdown parser passes it through as an HTML block, and premailer then
     inlines the mail theme's styles onto the tags inside it — which is why no
     stylesheet of ours needs to reach an inbox. --}}
{!! $broadcast->body !!}

@component('mail::subcopy')
Kamu menerima email ini karena terdaftar di **{{ $event?->name }}**@if ($organization?->name), diselenggarakan oleh {{ $organization->name }}@endif. Email ini dikirim otomatis dan balasannya tidak dibaca.@if ($eventUrl) Info lengkap ada di [halaman event]({{ $eventUrl }}).@endif
@endcomponent
@endcomponent
