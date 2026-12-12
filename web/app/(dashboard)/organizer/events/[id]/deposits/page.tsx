"use client";

import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Wallet } from "lucide-react";

import { getEvent, getEventDeposits } from "@/lib/api/events";
import { useActiveOrg } from "@/lib/hooks/use-active-org";
import { tracksDiscipline } from "@/lib/scoring";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { PageHeader } from "@/components/shared/page-header";
import { DepositTable } from "@/components/event/deposit-table";
import { EventKindGuard } from "@/components/event/event-kind-guard";
import { COMPETITION } from "@/lib/event-nav";

export default function EventDepositsPage() {
  const params = useParams<{ id: string }>();
  const { orgId } = useActiveOrg();

  const query = useQuery({
    queryKey: ["deposits", orgId, params.id],
    queryFn: () => getEventDeposits(orgId!, params.id),
    enabled: !!orgId,
  });

  // The only page here that did not already load the event, and it needs it for
  // two reasons now: a deposit is posted by a competing squad (a fun run has
  // none), and it is drawn down by cards (a cabang without them has nothing to
  // deduct — which is what the empty state below has to say instead of pointing
  // at a form field that cabang does not render). Shares the `["event", …]` key
  // with every other page, so this costs nothing on arrival from the event list.
  const eventQuery = useQuery({
    queryKey: ["event", orgId, params.id],
    queryFn: () => getEvent(orgId!, params.id),
    enabled: !!orgId,
  });

  return (
    <div>
      <PageHeader
        title="Jaminan"
        description="Saldo jaminan tiap tim, terpotong otomatis sesuai kartu yang mereka terima."
      />

      <EventKindGuard event={eventQuery.data} eventId={params.id} allow={COMPETITION}>

      {query.isPending && (
        <div className="grid gap-3">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-12 rounded-xl" />
          ))}
        </div>
      )}

      {query.isError && (
        <p className="text-sm text-[var(--danger)]">Gagal memuat data jaminan.</p>
      )}

      {/* Two reasons for an empty state, and they need different words: a
          cabang without cards has nothing to deduct, so sending its organizer
          to a form field that is not rendered there (see EventForm) would be
          directions to a door that does not exist. The sport is asked through
          `tracksDiscipline`, the same answerer the form and DepositService use. */}
      {query.data && !query.data.enabled && (
        <Card className="flex flex-col items-center gap-2 p-10 text-center">
          <Wallet className="h-8 w-8 text-muted-foreground" />
          {eventQuery.data && !tracksDiscipline(eventQuery.data.sport) ? (
            <>
              <p className="font-semibold">Jaminan tidak berlaku di cabang ini</p>
              <p className="text-sm text-muted-foreground">
                {eventQuery.data.sport?.name ?? "Cabang ini"} tidak mencatat kartu kuning atau
                kartu merah, jadi tidak ada potongan yang bisa dihitung dari jaminan.
              </p>
            </>
          ) : (
            <>
              <p className="font-semibold">Jaminan belum diaktifkan</p>
              <p className="text-sm text-muted-foreground">
                Atur nominal jaminan dan potongan kartu di halaman Edit Event untuk mulai memantau
                saldo tiap tim.
              </p>
            </>
          )}
        </Card>
      )}

      {query.data && query.data.enabled && (
        <Card className="p-4">
          <DepositTable
            teams={query.data.teams}
            amount={query.data.amount}
            yellowDeduction={query.data.yellow_deduction}
            redDeduction={query.data.red_deduction}
          />
        </Card>
      )}
      </EventKindGuard>
    </div>
  );
}
