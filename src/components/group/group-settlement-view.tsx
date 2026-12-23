"use client";

import { CheckCheck, ChevronDown } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { DebtGraph } from "@/components/settlement/debt-graph";
import { BalanceBars } from "@/components/settlement/balance-bars";
import { GuestSettlementSheet } from "@/components/settlement/guest-settlement-sheet";
import { Celebration, preloadCelebration } from "@/components/shared/celebration";
import { settlementPeople, type SettlementPerson } from "@/components/settlement/settlement-people";
import { TransferRow } from "@/components/settlement/transfer-row";
import { ModalLoadingSkeleton } from "@/components/shared/skeleton";
import { SectionHeading } from "@/components/shared/section-heading";
import { AmountHeroCard } from "@/components/shared/amount-hero-card";
import { SectionCard } from "@/components/ui/section-card";
import { haptics } from "@/hooks/use-haptics";
import { Button } from "@/components/ui/button";
import { formatBRL } from "@/lib/currency";
import { displayNames } from "@/lib/people";
import type { DebtEdge } from "@/types";
import { recordSettlement } from "@/lib/sync/mutations";
import { selectMoneyRead, selectTransfers } from "@/stores/app-selectors";
import { useAppStore } from "@/stores/app-store";
import type { GroupSnapshot, Transfer } from "@/types/ledger";

const PixQrModal = dynamic(
  () =>
    import("@/components/settlement/pix-qr-modal").then((m) => ({
      default: m.PixQrModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> }
);

interface GroupSettlementViewProps {
  groupId: string;
  snapshot: GroupSnapshot;
  meId: string;
}

interface PixTarget {
  counterpartyId: string;
  recipientName: string;
  mode: "pay" | "collect";
}

function toEdge(transfer: Transfer): DebtEdge {
  return {
    fromUserId: transfer.fromId,
    toUserId: transfer.toId,
    amountCents: transfer.amountCents,
  };
}

/** Pix and "registrar" work between two accepted members, never with a guest or someone who left. */
function canSettleInApp(transfer: Transfer, peopleById: ReadonlyMap<string, SettlementPerson>): boolean {
  return [transfer.fromId, transfer.toId].every((id) => {
    const person = peopleById.get(id);
    return person !== undefined && !person.isGuest && !person.isPending && !person.isDeparted;
  });
}

function MyBalance({ cents, only, peopleById, labels, onSettle }: {
  cents: number;
  only: Transfer | null;
  peopleById: ReadonlyMap<string, SettlementPerson>;
  labels: ReadonlyMap<string, string>;
  onSettle: (transfer: Transfer) => void;
}) {
  if (cents === 0) {
    return (
      <section aria-label="Seu saldo" className="flex items-center gap-2 px-1 text-base font-semibold">
        <CheckCheck className="size-5 text-success-text" aria-hidden="true" />
        Você está em dia
      </section>
    );
  }
  const owes = cents < 0;
  let label = owes ? "Você deve nesse grupo" : "Você tem pra receber";
  let action;
  if (only) {
    const otherId = owes ? only.toId : only.fromId;
    const name = peopleById.get(otherId)?.name ?? "";
    const amount = formatBRL(only.amountCents);
    label = `${owes ? "Você deve pra" : "Você recebe de"} ${labels.get(otherId) ?? name}`;
    action = (
      <Button
        className="px-6"
        aria-label={owes ? `Pagar ${amount} para ${name}` : `Cobrar ${amount} de ${name}`}
        onClick={() => onSettle(only)}
      >
        {owes ? "Pagar" : "Cobrar"}
      </Button>
    );
  }
  return (
    <AmountHeroCard
      role="region"
      aria-label="Seu saldo"
      label={label}
      cents={Math.abs(cents)}
      tone={owes ? "negative" : "positive"}
      action={action}
      className="p-4"
    />
  );
}

export function GroupSettlementView({
  groupId,
  snapshot,
  meId,
}: GroupSettlementViewProps) {
  const transfers = useAppStore((s) => selectTransfers(s, groupId));
  const receiptReady = useAppStore((s) => selectMoneyRead(s, groupId) === "ready");
  const [guestReceipt, setGuestReceipt] = useState<{ id: string; name: string; creditorId: string } | null>(null);
  const [pixTarget, setPixTarget] = useState<PixTarget | null>(null);
  const [selected, setSelected] = useState<{ from: string; to: string } | null>(
    null
  );

  const settled = snapshot.balances.every((balance) => balance.netCents === 0);
  const [openedSettled] = useState(settled);
  if (!settled) preloadCelebration("brinde");

  const people = useMemo(() => settlementPeople(snapshot), [snapshot]);

  const peopleById = useMemo(
    () => new Map(people.map((p) => [p.id, p])),
    [people]
  );
  const acceptedViewer = snapshot.members.some(
    (member) => member.userId === meId && member.status === "accepted",
  );
  const labels = displayNames(people, { style: "short", viewerId: meId });
  const fullNames = displayNames(people, { style: "full" });
  const myBalance =
    snapshot.balances.find(
      (balance) => balance.kind === "user" && balance.participantId === meId
    )?.netCents ?? 0;
  const mine = transfers.filter((transfer) => transfer.fromId === meId || transfer.toId === meId);
  const others = transfers.filter((transfer) => transfer.fromId !== meId && transfer.toId !== meId);
  // With a single payment to make, the card on top carries it and the list would only repeat it.
  const only = mine.length === 1 && canSettleInApp(mine[0], peopleById) ? mine[0] : null;
  const openTransfer = (transfer: Transfer) => {
    const paying = transfer.fromId === meId;
    const counterparty = peopleById.get(
      paying ? transfer.toId : transfer.fromId
    );
    if (!counterparty || counterparty.isDeparted) return;
    haptics.tap();
    setPixTarget({
      counterpartyId: counterparty.id,
      recipientName: counterparty.name,
      mode: paying ? "pay" : "collect",
    });
  };
  const graphParticipants = useMemo(() => {
    const involved = new Set<string>();
    for (const edge of [...snapshot.pairwiseEdges, ...transfers]) {
      involved.add(edge.fromId);
      involved.add(edge.toId);
    }
    return people.filter((person) => involved.has(person.id));
  }, [snapshot.pairwiseEdges, transfers, people]);

  const selectedTransfer = selected
    ? transfers.find(
        (t) => t.fromId === selected.from && t.toId === selected.to
      )
    : undefined;
  const announcement = selectedTransfer
    ? `Transferência selecionada: ${
        peopleById.get(selectedTransfer.fromId)?.name ?? selectedTransfer.fromId
      } paga ${formatBRL(selectedTransfer.amountCents)} para ${
        peopleById.get(selectedTransfer.toId)?.name ?? selectedTransfer.toId
      }`
    : "";

  // Built before the settled early return so an open modal survives the
  // moment the last balance clears and shows its own settled state.
  const pixModal = pixTarget && !peopleById.get(pixTarget.counterpartyId)?.isDeparted ? (
    <PixQrModal
      open
      onClose={() => setPixTarget(null)}
      recipientName={fullNames.get(pixTarget.counterpartyId) ?? pixTarget.recipientName}
      counterpartyId={pixTarget.counterpartyId}
      counterpartyAvatarUrl={peopleById.get(pixTarget.counterpartyId)?.avatarUrl}
      recipientUserId={
        pixTarget.mode === "pay" ? pixTarget.counterpartyId : meId
      }
      groupId={groupId}
      mode={pixTarget.mode}
      onMarkPaid={(amountCents: number, operationId: string) =>
        recordSettlement({
          groupId,
          operationId,
          from: {
            kind: "user",
            id: pixTarget.mode === "pay" ? meId : pixTarget.counterpartyId,
          },
          toUserId:
            pixTarget.mode === "pay" ? pixTarget.counterpartyId : meId,
          amountCents,
        }).then(() => undefined)
      }
    />
  ) : null;

  const guestSheet = guestReceipt && (
    <GuestSettlementSheet
      groupId={groupId}
      creditorId={guestReceipt.creditorId}
      guest={guestReceipt}
      onClose={() => setGuestReceipt((current) => current === guestReceipt ? null : current)}
    />
  );

  const transferList = (title: string, rows: Transfer[]) => (
    <section aria-label={title}>
      <SectionHeading title={title} />
      <SectionCard className="divide-y divide-border">
        {rows.map((transfer) => {
          const from = peopleById.get(transfer.fromId);
          const to = peopleById.get(transfer.toId);
          if (!from || !to) return null;
          const canReceiveGuest =
            acceptedViewer && receiptReady && transfer.amountCents > 0 &&
            transfer.fromKind === "guest" && from.isGuest && !from.isDeparted &&
            !to.isGuest && transfer.toId === meId;
          return (
            <TransferRow
              key={`${transfer.fromId}-${transfer.toId}`}
              transfer={transfer}
              from={from}
              to={to}
              fromLabel={labels.get(from.id) ?? from.name}
              toLabel={labels.get(to.id) ?? to.name}
              meId={meId}
              highlighted={selected?.from === transfer.fromId && selected.to === transfer.toId}
              canReceiveGuest={canReceiveGuest}
              onReceiveGuest={() => setGuestReceipt({
                id: from.id,
                name: fullNames.get(from.id) ?? from.name,
                creditorId: meId,
              })}
              onSettle={() => openTransfer(transfer)}
            />
          );
        })}
      </SectionCard>
    </section>
  );

  const balanceContent = settled ? (
    <div role="status" className="flex flex-col items-center py-12 text-center">
      {snapshot.expenseCount > 0 ? (
        <Celebration
          kind="brinde"
          still={openedSettled || pixModal !== null || guestReceipt !== null}
          className="[--size:8rem]"
        />
      ) : (
        <div className="rounded-full bg-success/10 p-3">
          <CheckCheck className="size-7 text-success-text" aria-hidden="true" />
        </div>
      )}
      <h2 className="mt-2 text-lg font-bold">Tudo acertado</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Ninguém deve nada por aqui.
      </p>
    </div>
  ) : (
    <div className="space-y-6">
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <MyBalance cents={myBalance} only={only} peopleById={peopleById} labels={labels} onSettle={openTransfer} />
      <div className="grid items-start gap-6 md:grid-cols-2">
        <div className="min-w-0 space-y-6">
          {only === null && mine.length > 0 && transferList("Seus acertos", mine)}
          {others.length > 0 && transferList("Entre os outros", others)}
        </div>

        <div className="min-w-0 space-y-3">
          <BalanceBars balances={snapshot.balances} viewerId={meId} people={people} />
          <details className="group rounded-2xl border bg-card">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-2xl px-4 py-3 text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Como os pagamentos se simplificam
              <ChevronDown
                className="size-4 shrink-0 group-open:rotate-180"
                aria-hidden="true"
              />
            </summary>
            <section aria-label="Plano sugerido" className="px-2 pb-2">
              <DebtGraph
                participants={graphParticipants}
                viewerId={meId}
                edges={transfers.map(toEdge)}
                rawEdges={snapshot.pairwiseEdges.map(toEdge)}
                selected={selected}
                onSelectEdge={setSelected}
              />
            </section>
          </details>
        </div>
      </div>
    </div>
  );
  return (
    <>
      {balanceContent}
      {pixModal}
      {guestSheet}
    </>
  );
}
