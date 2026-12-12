import { dayChipLabel } from "@/lib/match-dates";
import type { TicketCategory, TicketDayMode, TicketPhoneMode } from "@/types/api";

/**
 * Every per-day branch the ticket UI makes, in one file.
 *
 * Mirrors the API's day rules the way `lib/plan.ts` mirrors `PlanGate` and
 * `lib/swiss.ts` mirrors `SwissService`: components ask these questions, they
 * never re-derive them from `day_mode` or from whether `days` is empty. The
 * price a buyer is shown and the price the server bills come from the same
 * formula here, so a per-day order cannot be quoted one number and charged
 * another.
 */

export const DAY_MODE_LABELS: Record<TicketDayMode, string> = {
  none: "Seluruh event",
  per_day: "Harian (pilih tanggal)",
  pass: "Terusan (semua hari)",
};

/**
 * What each mode does, phrased around the one thing that actually differs:
 * who picks the days, and how many times the price is charged.
 *
 * Both day-selling modes show the organizer the same date picker, so the copy
 * is what carries the difference — a hint that only said "pilih tanggal" left
 * the two modes looking identical on the form that configures them.
 */
export const DAY_MODE_HINTS: Record<TicketDayMode, string> = {
  none: "Satu tiket untuk seluruh event. Pembeli tidak memilih tanggal.",
  per_day:
    "Tanggal di bawah jadi pilihan pembeli. Dia bisa ambil satu hari saja, dan tiap hari dihitung satu harga tiket — 3 hari = 3× harga.",
  pass: "Tanggal di bawah jadi masa berlaku, bukan pilihan. Pembeli bayar satu harga untuk semua hari itu dan dapat satu QR per hari.",
};

/** The date picker's own label, which means different things per mode. */
export const DAY_FIELD_LABELS: Record<TicketDayMode, string> = {
  none: "Tanggal",
  per_day: "Tanggal yang dijual",
  pass: "Tanggal yang dicakup",
};

/**
 * What the price beside a category means, per mode.
 *
 * "/ hari" is the whole point of a per-day category: the number is one day's
 * price, not the trip's.
 */
export function priceUnitLabel(mode: TicketDayMode): string | null {
  return mode === "per_day" ? "/ hari" : null;
}

export function dayModeLabel(mode: TicketDayMode): string {
  return DAY_MODE_LABELS[mode] ?? DAY_MODE_LABELS.none;
}

/** Whether this category sells by the day at all. */
export function usesDays(category: TicketCategory): boolean {
  return category.day_mode !== "none";
}

/** The dates this category sells, earliest first. */
export function sellingDates(category: TicketCategory): string[] {
  return (category.days ?? []).map((day) => day.event_date);
}

/**
 * How many ticket prices one seat costs for the given dates.
 *
 * The whole per-day/pass difference, and the mirror of
 * `TicketCategory::pricedDays()`: a per-day buyer pays once per date picked, a
 * pass buyer pays once for all of them.
 */
export function pricedDays(mode: TicketDayMode, dates: string[]): number {
  return mode === "per_day" ? Math.max(1, dates.length) : 1;
}

/**
 * Which dates an order covers, given what the buyer picked.
 *
 * A pass covers every date it sells whatever the buyer touched, which is why
 * the pass panel is read-only — mirrors the controller's `datesFor()`.
 */
export function coveredDates(
  category: TicketCategory,
  picked: string[],
): string[] {
  if (category.day_mode === "pass") return sellingDates(category);
  if (category.day_mode !== "per_day") return [];

  return [...picked].sort();
}

/** Seats still free on one date, or null when unlimited. */
export function remainingOn(
  category: TicketCategory,
  date: string,
): number | null {
  const day = (category.days ?? []).find((d) => d.event_date === date);

  return day ? day.remaining : null;
}

/**
 * Whether this category can be bought at all right now.
 *
 * A day-selling category whose every date is full is sold out even though its
 * own `remaining` says otherwise — that counter answers the category's
 * question, not the venue's. A category with no dates can sell nothing.
 */
export function isSoldOut(category: TicketCategory): boolean {
  if (!usesDays(category)) {
    return category.remaining !== null && category.remaining <= 0;
  }

  const dates = sellingDates(category);
  if (dates.length === 0) return true;

  return dates.every((date) => {
    const left = remainingOn(category, date);

    return left !== null && left <= 0;
  });
}

/**
 * The dates a buyer may still pick, with why a chip is disabled.
 *
 * The remaining count travels with it so the chip can say so: a buyer who
 * learns "sisa 1" before clicking does not have to discover it through a 422.
 */
export function selectableDates(
  category: TicketCategory,
  seats: number,
): { date: string; remaining: number | null; disabled: boolean }[] {
  return (category.days ?? []).map((day) => ({
    date: day.event_date,
    remaining: day.remaining,
    disabled: day.remaining !== null && day.remaining < seats,
  }));
}

/**
 * The dates a freshly picked category starts with.
 *
 * A per-day category that sells exactly one date asks a question with one
 * possible answer: the buyer has to click the single chip before the form will
 * submit, and a form that refuses to proceed until you confirm the only option
 * is a step, not a choice. So it starts ticked. Everything else starts empty —
 * two dates is a real question, and a pass never asks one (`coveredDates()`
 * resolves its own).
 *
 * `seats` is what the quantity is at that moment, so the one date is only
 * pre-picked when it actually has room for them; a chip the picker would draw
 * disabled must not arrive already selected. Lives here rather than in the two
 * callers because the box office and the public shop have to open on the same
 * state — a till that starts blank where the shop starts ticked is the same
 * class of split as two readers of a plan limit.
 */
export function defaultDates(
  category: TicketCategory | null,
  seats = 1,
): string[] {
  if (category?.day_mode !== "per_day") return [];

  const days = selectableDates(category, seats);

  return days.length === 1 && !days[0].disabled ? [days[0].date] : [];
}

/**
 * A range of days as one line: "14 – 16 Nov" for a run, chips joined otherwise.
 *
 * Dates are expected sorted. Gaps matter to a buyer who picked Friday and
 * Sunday, so a non-contiguous pick is never flattened into a range.
 */
export function dateRangeLabel(dates: string[]): string {
  if (dates.length === 0) return "—";
  if (dates.length === 1) return dayChipLabel(dates[0]);

  const contiguous = dates.every((date, i) => {
    if (i === 0) return true;
    const previous = new Date(`${dates[i - 1]}T12:00:00Z`);
    previous.setUTCDate(previous.getUTCDate() + 1);

    return previous.toISOString().slice(0, 10) === date;
  });

  return contiguous
    ? `${dayChipLabel(dates[0])} – ${dayChipLabel(dates[dates.length - 1])}`
    : dates.map(dayChipLabel).join(", ");
}

/** "2 orang × 3 hari", or just the seats when days do not multiply the price. */
export function unitBreakdownLabel(
  mode: TicketDayMode,
  seats: number,
  dates: string[],
): string {
  const days = pricedDays(mode, dates);

  return days > 1 ? `${seats} orang × ${days} hari` : `${seats} orang`;
}

/**
 * "6 tiket" — the paid units a basket comes to, spelled as a count.
 *
 * Kept beside unitBreakdownLabel() rather than inlined: the two halves of the
 * same sentence ("2 orang × 3 hari" = "6 tiket") would otherwise be worded in
 * one place and counted in another.
 */
export function unitCountLabel(
  mode: TicketDayMode,
  seats: number,
  dates: string[],
): string {
  return `${seats * pricedDays(mode, dates)} tiket`;
}

/**
 * The hard per-order ceiling, mirroring `TicketService::MAX_SEATS_PER_ORDER`.
 *
 * A loop guard, not a sales cap: what limits an order is the quota. It lives
 * here so no component writes the number itself — a form offering more seats
 * than the API accepts hands the buyer a 422 at the last click, having let them
 * fill in the whole form first.
 *
 * Keep it equal to the PHP constant. Higher and the stepper offers seats the
 * order path refuses; lower and a party the API would have served is turned
 * away by the form alone, which nothing server-side can report.
 */
export const MAX_SEATS_PER_ORDER = 100;

/**
 * The most seats one order may still take, given the days it covers.
 *
 * Capped by the *tightest* day picked, not by the category's own paid-unit
 * count: the latter would offer seats no single day has, and the buyer would
 * only find out through a 422 naming a date they already chose. Mirrors
 * `ensureSeatsAvailable()` on the API side, which refuses per date for the same
 * reason.
 *
 * An unlimited category comes out as the hard ceiling, not a token number: a
 * category with no quota genuinely has none, and a stepper that stopped at 20
 * sent a group of 300 through fifteen checkouts. The clamp is applied to the
 * quota branch too, so callers get one number that is always safe to offer and
 * never re-derive the ceiling themselves. Dates empty on a day-selling category
 * means nothing is picked yet, so every day it sells is considered.
 */
export function seatCeiling(category: TicketCategory | null, dates: string[]): number {
  const cap = (left: number) => Math.max(1, Math.min(MAX_SEATS_PER_ORDER, left));

  if (!category) return MAX_SEATS_PER_ORDER;
  if (!usesDays(category)) {
    return category.remaining === null ? MAX_SEATS_PER_ORDER : cap(category.remaining);
  }

  const limits = (category.days ?? [])
    .filter((day) => dates.length === 0 || dates.includes(day.event_date))
    .map((day) => day.remaining)
    .filter((left): left is number => left !== null);

  return limits.length > 0 ? cap(Math.min(...limits)) : MAX_SEATS_PER_ORDER;
}

// ---- Buyer phone ------------------------------------------------------------

/**
 * What a checkout does with the buyer's phone number, mirroring
 * `Event::ticketPhoneMode()`.
 *
 * `undefined` is the event not being loaded yet — not a fourth state and never
 * `off`: a field that appears one render late reads as a form that changed its
 * mind, so callers fall back to the column's own default (`optional`) exactly
 * as the server does for a row written before the column existed.
 */
export function ticketPhoneMode(
  event?: { ticket_buyer_phone?: TicketPhoneMode | null } | null,
): TicketPhoneMode {
  const mode = event?.ticket_buyer_phone;

  return mode === "off" || mode === "required" ? mode : "optional";
}

/** Whether to render the field at all. */
export function asksBuyerPhone(
  event?: { ticket_buyer_phone?: TicketPhoneMode | null } | null,
): boolean {
  return ticketPhoneMode(event) !== "off";
}

/**
 * Whether an empty one blocks submit.
 *
 * The mirror of the server's refusal, which stays the real one — this only
 * decides whether the button is offered, the way `filledByByesOnly()` only
 * decides whether the pencil is.
 */
export function buyerPhoneRequired(
  event?: { ticket_buyer_phone?: TicketPhoneMode | null } | null,
): boolean {
  return ticketPhoneMode(event) === "required";
}

/**
 * The label the field carries, which is the one place the three states are
 * spelled for a buyer. `off` has no label because it has no field; it is in the
 * map so a mode added tomorrow fails to compile instead of rendering blank.
 */
export const BUYER_PHONE_LABELS: Record<TicketPhoneMode, string> = {
  off: "No. HP",
  optional: "No. HP (opsional)",
  required: "No. HP",
};

/** What each setting does, phrased for the organizer who picks it. */
export const BUYER_PHONE_OPTIONS: {
  value: TicketPhoneMode;
  label: string;
  hint: string;
}[] = [
  {
    value: "off",
    label: "Tidak ditanyakan",
    hint: "Field No. HP tidak ditampilkan di checkout maupun di loket. Pesanan lama yang sudah punya nomor tetap menyimpannya.",
  },
  {
    value: "optional",
    label: "Opsional",
    hint: "Ditampilkan, boleh dikosongkan. Ini yang berlaku kalau belum pernah diatur.",
  },
  {
    value: "required",
    label: "Wajib diisi",
    hint: "Pesanan tanpa nomor ditolak. Pilih ini kalau kamu memang menghubungi pembeli lewat WhatsApp.",
  },
];
