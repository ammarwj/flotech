"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Phone } from "lucide-react";

import { updateEvent } from "@/lib/api/events";
import { parseApiError } from "@/lib/api/errors";
import { BUYER_PHONE_OPTIONS, ticketPhoneMode } from "@/lib/tickets";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FieldError } from "@/components/ui/field-error";
import { cn } from "@/lib/utils";
import type { SportEvent, TicketPhoneMode } from "@/types/api";

/**
 * Whether this event's ticket checkout asks the buyer for a phone number.
 *
 * Lives on the tickets page rather than in `EventForm`, the same call
 * `CertificateNumberSettingsPanel` makes: the organizer configures the checkout
 * where they configure what it sells, and saving one field through `updateEvent`
 * touches nothing else — a page that knows about the buyer form cannot blank the
 * dates somebody set on the form.
 *
 * Its own writer, not a prop drilled from the page, for the same reason: there
 * is exactly one save semantic here and it belongs with the control.
 */
export function BuyerPhoneSettingsCard({
  orgId,
  event,
}: {
  orgId?: string | null;
  event?: SportEvent;
}) {
  const queryClient = useQueryClient();

  /**
   * What has been picked, falling back to the stored value rather than being
   * seeded by an effect — the call `CertificateNumberSettingsPanel` documents:
   * an effect that writes on every change of the stored value also wipes the
   * pick the moment the save lands and the event refetches.
   */
  const [draft, setDraft] = useState<TicketPhoneMode | null>(null);
  const [error, setError] = useState<string | undefined>();

  const stored = ticketPhoneMode(event);
  const mode = draft ?? stored;

  const save = useMutation({
    mutationFn: () => {
      setError(undefined);

      // Only this field — see the docblock.
      return updateEvent(orgId!, event!.id, { ticket_buyer_phone: mode });
    },
    onSuccess: () => {
      // Hand the control back to the stored value; the event is what it falls
      // back to, so a stale copy would show the previous pick again.
      setDraft(null);
      queryClient.invalidateQueries({ queryKey: ["event", orgId, event?.id] });
      queryClient.invalidateQueries({ queryKey: ["events", orgId] });
      toast.success("Pengaturan No. HP pembeli disimpan.");
    },
    onError: (err) => {
      const parsed = parseApiError(err);
      // The field has no input of its own to paint — it is a radio group — so
      // the message is shown under the group either way, rather than only as a
      // toast that scrolls away.
      setError(parsed.fieldErrors.ticket_buyer_phone ?? parsed.message);
    },
  });

  // Dirty against the stored value, so Save is dead until something really
  // changed and an organizer who opened the page to look leaves no save behind.
  const dirty = mode !== stored;
  const locked = !event || save.isPending;

  return (
    <Card className="p-5">
      <div className="flex items-start gap-3">
        <Phone className="mt-0.5 h-5 w-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0">
          <h2 className="font-semibold">No. HP pembeli</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Berlaku di checkout publik <b className="text-foreground">dan</b> di
            loket. Nama dan email selalu ditanyakan karena e-tiket dikirim ke
            sana.
          </p>
        </div>
      </div>

      {/* A real radio group: one `name`, so the browser gives arrow-key
          navigation and announces "1 of 3" without any of it rebuilt here. */}
      <fieldset className="mt-4 grid gap-2" disabled={locked}>
        <legend className="sr-only">No. HP pembeli</legend>

        {BUYER_PHONE_OPTIONS.map((option) => {
          const active = mode === option.value;

          return (
            <label
              key={option.value}
              className={cn(
                "flex cursor-pointer gap-3 rounded-xl border p-3 transition-colors",
                active
                  ? "border-[var(--brand-600)] bg-[var(--tint)]"
                  : "border-border hover:border-[var(--border-strong)]",
                locked && "cursor-not-allowed opacity-60",
              )}
            >
              <input
                type="radio"
                name="ticket-buyer-phone"
                value={option.value}
                checked={active}
                // `sr-only`, not `hidden`: a hidden input is unfocusable, which
                // would take the keyboard behaviour away again.
                className="sr-only"
                onChange={() => {
                  setDraft(option.value);
                  setError(undefined);
                }}
              />

              {/* Drawn, not a native dot: the input is visually hidden, so the
                  ring has to come from here. */}
              <span
                aria-hidden
                className={cn(
                  "mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border",
                  active
                    ? "border-[var(--brand-600)]"
                    : "border-[var(--border-strong)]",
                )}
              >
                {active && (
                  <span className="size-2 rounded-full bg-[var(--brand-600)]" />
                )}
              </span>

              <span className="min-w-0 flex-1">
                <span className="block text-sm font-medium">{option.label}</span>
                <span className="mt-1 block text-xs text-muted-foreground">
                  {option.hint}
                </span>
              </span>
            </label>
          );
        })}
      </fieldset>

      <FieldError message={error} />

      <div className="mt-4 flex justify-end">
        <Button onClick={() => save.mutate()} disabled={!dirty || locked}>
          {save.isPending ? "Menyimpan…" : "Simpan"}
        </Button>
      </div>
    </Card>
  );
}
