{{--
  Shared layout for the plan-order billing documents. dompdf renders an old
  HTML/CSS subset: tables for layout, no flexbox or grid.
--}}
@php
    // Only the plan-order documents use these two; participant documents
    // override every block that reads them.
    $org = $order->organization ?? null;
    $plan = $order->plan ?? null;
@endphp
<!DOCTYPE html>
<html lang="id">
<head>
    <meta charset="utf-8">
    <title>@yield('title')</title>
    <style>
        @page { margin: 32px 40px; }
        body { font-family: DejaVu Sans, sans-serif; font-size: 11px; color: #1f2430; }
        table { width: 100%; border-collapse: collapse; }
        .muted { color: #6b7280; }
        .head-title { font-size: 26px; font-weight: bold; letter-spacing: 1px; text-align: right; }
        .head-number { text-align: right; margin-top: 4px; }
        .issuer-name { font-size: 15px; font-weight: bold; }
        .section { margin-top: 28px; }
        .meta td { padding: 3px 0; vertical-align: top; }
        .meta .key { width: 120px; }
        .items { margin-top: 10px; }
        .items th { background: #f3f4f6; text-align: left; padding: 8px 10px; border-bottom: 1px solid #d1d5db; }
        .items td { padding: 10px; border-bottom: 1px solid #e5e7eb; }
        .right, .items th.right { text-align: right; }
        .total td { padding: 10px; font-size: 13px; font-weight: bold; border-bottom: 2px solid #1f2430; }
        .stamp { margin-top: 26px; display: inline-block; border: 3px solid #15803d; color: #15803d;
                 font-size: 20px; font-weight: bold; letter-spacing: 3px; padding: 6px 18px; transform: rotate(-4deg); }
        .footer { margin-top: 36px; padding-top: 10px; border-top: 1px solid #e5e7eb; font-size: 10px; color: #6b7280; }
    </style>
</head>
<body>
    <table>
        <tr>
            <td style="width: 55%; vertical-align: top;">
                {{-- Who is selling. The platform for plan orders, the organizer
                     for tickets and registration fees — that money lands in
                     their wallet, so the document is theirs to issue. --}}
                @hasSection('issuer')
                    @yield('issuer')
                @else
                    <div class="issuer-name">{{ $issuer['issuer_name'] }}</div>
                    <div class="muted">{{ $issuer['issuer_address'] }}</div>
                    <div class="muted">{{ $issuer['issuer_email'] }}</div>
                    @if (! empty($issuer['issuer_npwp']))
                        <div class="muted">NPWP: {{ $issuer['issuer_npwp'] }}</div>
                    @endif
                @endif
            </td>
            <td style="vertical-align: top;">
                <div class="head-title">@yield('title')</div>
                <div class="head-number muted">@yield('number')</div>
            </td>
        </tr>
    </table>

    <div class="section">
        <table>
            <tr>
                <td style="width: 55%; vertical-align: top;">
                    <div class="muted">Ditagihkan kepada</div>
                    @hasSection('billed-to')
                        @yield('billed-to')
                    @else
                        <div style="font-weight: bold; margin-top: 4px;">{{ $org->name }}</div>
                        @if ($org->contact_email)
                            <div class="muted">{{ $org->contact_email }}</div>
                        @endif
                        @if ($org->contact_phone)
                            <div class="muted">{{ $org->contact_phone }}</div>
                        @endif
                    @endif
                </td>
                <td style="vertical-align: top;">
                    <table class="meta">
                        @yield('meta')
                    </table>
                </td>
            </tr>
        </table>
    </div>

    <table class="items">
        <tr>
            <th>Deskripsi</th>
            <th style="width: 140px;">Event</th>
            <th class="right" style="width: 140px;">Jumlah</th>
        </tr>
        @hasSection('items')
            @yield('items')
        @else
            @php($addon = (float) ($order->domain_addon_amount ?? 0))
            {{-- The add-on rides inside `amount`, so it has to come back out
                 before the plan line can print a plan price. An add-on bought on
                 its own has no plan at all, and printing "Paket —" above a
                 domain charge would name a purchase that never happened. --}}
            @if ($plan)
                <tr>
                    <td>
                        <div style="font-weight: bold;">Paket {{ $plan->name }}</div>
                        {{-- A top-up bills the difference, not the plan: saying so
                             is what keeps a "Paket Professional Rp 450.000" line
                             from reading as a mispriced plan. --}}
                        <div class="muted">{{ ($order->upgrade_of_id ?? null) ? 'Upgrade, selisih dari paket sebelumnya' : 'Berlaku untuk 1 event' }}</div>
                    </td>
                    {{-- A credit that has not been spent yet is still a valid document. --}}
                    <td class="muted">{{ $order->event?->name ?? 'Belum dipakai' }}</td>
                    {{-- The catalogue price, reconstructed: `amount` is already net
                         of the discount and gross of the add-on, and a discount line
                         needs something above it to be a discount *off*. Without a
                         code and without an add-on the two are equal. --}}
                    <td class="right">{{ $money($order->amount - $addon + ($order->discount_amount ?? 0)) }}</td>
                </tr>
            @endif
            @if (($order->domain_kind ?? null) !== null)
                {{-- Two lines in one cell, not two rows: the registration price
                     and the configuration fee are bought together and the
                     organizer is never charged one without the other. Printing
                     them separately would also make the add-on look like two
                     purchases on a receipt that settled once. --}}
                <tr>
                    <td>
                        <div style="font-weight: bold;">
                            Add-on domain
                            @if ($order->domain_name)
                                — {{ $order->domain_name }}
                            @endif
                        </div>
                        <div class="muted">
                            @if ((float) $order->domain_register_amount > 0)
                                Registrasi domain 1 tahun {{ $money($order->domain_register_amount) }}
                                + biaya konfigurasi {{ $money($order->domain_setup_amount) }}
                            @else
                                Biaya konfigurasi domain
                            @endif
                        </div>
                    </td>
                    <td class="muted">{{ $order->domainEvent?->name ?? $order->event?->name ?? '—' }}</td>
                    <td class="right">{{ $money($addon) }}</td>
                </tr>
            @endif
        @endif
        {{-- Only plan orders carry a discount; the null-coalesce is what keeps
             this one shared layout printing ticket and registration documents
             that have no such column. --}}
        @if (($order->discount_amount ?? 0) > 0)
            <tr>
                <td colspan="2">
                    Diskon {{ $order->discount_code }}
                    @if ($order->discount_type === 'percent')
                        <div class="muted">{{ rtrim(rtrim(number_format((float) $order->discount_value, 2, ',', '.'), '0'), ',') }}% dari {{ ($order->upgrade_of_id ?? null) ? 'selisih upgrade' : 'harga paket' }}</div>
                    @endif
                </td>
                <td class="right">&minus;{{ $money($order->discount_amount) }}</td>
            </tr>
        @endif
        @if ($order->service_fee > 0)
            {{-- Per unit, not per transaction: a ticket order of three carries
                 three fees, so the document spells the arithmetic out rather
                 than printing a total the buyer cannot reconcile. Only
                 ticket_orders have a quantity; the other two documents are
                 single-unit and fall through to the plain line. --}}
            @php($feeUnits = (int) ($order->quantity ?? 1))
            <tr>
                <td colspan="2">
                    Biaya layanan
                    @if ($feeUnits > 1)
                        <div class="muted">
                            {{ $money($order->service_fee / $feeUnits) }} &times; {{ $feeUnits }} tiket
                        </div>
                    @endif
                </td>
                <td class="right">{{ $money($order->service_fee) }}</td>
            </tr>
        @endif
        {{-- Only plan orders store the tax apart from the fee; ticket_orders and
             teams carry the taxed total alone, so they print one combined line
             rather than a split nothing in their row backs. --}}
        @if ($order->gateway_fee > 0)
            <tr>
                <td colspan="2">{{ $taxSplit ?? false ? 'Biaya payment gateway' : 'Biaya pembayaran' }}</td>
                <td class="right">
                    {{ $money($taxSplit ?? false ? $order->gateway_fee - $order->gateway_tax : $order->gateway_fee) }}
                </td>
            </tr>
        @endif
        @if (($taxSplit ?? false) && $order->gateway_tax > 0)
            <tr>
                <td colspan="2">PPN</td>
                <td class="right">{{ $money($order->gateway_tax) }}</td>
            </tr>
        @endif
        <tr class="total">
            <td colspan="2" class="right">Total</td>
            <td class="right">{{ $money($order->gross_amount) }}</td>
        </tr>
    </table>

    @yield('body')

    <div class="footer">
        Dokumen ini dibuat otomatis oleh sistem {{ $issuer['issuer_name'] }} dan sah tanpa tanda tangan.
        @yield('footer-note')
    </div>
</body>
</html>
