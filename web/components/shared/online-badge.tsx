import { cn } from "@/lib/utils";
import { formatDistanceToNow } from "date-fns";
import { id as idLocale } from "date-fns/locale/id";

/**
 * Whether an account is online, or how long ago it last was.
 *
 * `online` is read from the server, never derived here from `lastSeen` — the
 * threshold is `App\Support\Presence::ONLINE_MINUTES`, and a client that
 * compared timestamps itself would be a second reader of it against a clock
 * the server does not control (a device an hour out of sync paints everyone
 * online). `lastSeen` only feeds the relative wording, which cannot
 * contradict the dot.
 *
 * Shared by `/admin/active-sessions` and the organizer's operators page: the
 * copy used to live inside the admin page, and a second one would have let
 * the same person read as online on one screen and away on the other.
 */
export function OnlineBadge({
  online,
  lastSeen,
}: {
  online: boolean;
  lastSeen: string | null;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium",
        online
          ? "bg-[color-mix(in_srgb,var(--success)_14%,transparent)] text-[var(--success)]"
          : "bg-[var(--surface-2)] text-muted-foreground"
      )}
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          online ? "bg-[var(--success)]" : "bg-muted-foreground/60"
        )}
      />
      {online ? "Online" : `Aktif ${relativeSeen(lastSeen)}`}
    </span>
  );
}

/** "3 menit lalu", or "belum pernah" for an account that never signed in. */
export function relativeSeen(iso: string | null): string {
  return iso
    ? formatDistanceToNow(new Date(iso), { addSuffix: true, locale: idLocale })
    : "belum pernah";
}
