"use client";

import dynamic from "next/dynamic";
import { useMemo, useState, type ReactNode } from "react";
import { selectTransfers } from "@/groups/application/group-transfers";
import { selectMoneyRead } from "@/groups/application/money-read";
import type { GroupSnapshot } from "@/groups/domain/group";
import { isAcceptedMember } from "@/groups/domain/membership";
import { groupNetCents } from "@/groups/domain/position";
import type { Transfer } from "@/ledger/domain/balances";
import { displayNames } from "@/people/domain/display-name";
import { recordSettlement } from "@/settlements/application/save-payment";
import { canSettleInApp, counterpartyIdOf, settlementPeople } from "@/settlements/domain/settlement-people";
import { BalanceBars } from "@/settlements/ui/balances/balance-bars";
import { MyPosition } from "@/settlements/ui/balances/my-position";
import { SettledMessage } from "@/settlements/ui/balances/settled-message";
import { SuggestedTransfers } from "@/settlements/ui/balances/suggested-transfers";
import { TransferPlan, type SelectedTransfer } from "@/settlements/ui/balances/transfer-plan";
import { GuestSettlementSheet } from "@/settlements/ui/pay/guest-settlement-sheet";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { preloadCelebration } from "@/shared/ui/celebration";
import { ModalLoadingSkeleton } from "@/shared/ui/skeleton";
import { useAppStore } from "@/store/app-store";

const PixQrModal = dynamic(
  () =>
    import("@/settlements/ui/pay/pix-qr-modal").then((m) => ({
      default: m.PixQrModal,
    })),
  { ssr: false, loading: () => <ModalLoadingSkeleton /> }
);

interface GroupSettlementViewProps {
  groupId: string;
  snapshot: GroupSnapshot;
  meId: string;
  /** Takes the balances' place while they cannot be read. An open payment stays. */
  unread: ReactNode;
}

type PixTarget = { counterpartyId: string; recipientName: string; mode: "pay" | "collect" };

export function GroupSettlementView({ groupId, snapshot, meId, unread }: GroupSettlementViewProps) {
  const transfers = useAppStore((s) => selectTransfers(s, groupId));
  const receiptReady = useAppStore((s) => selectMoneyRead(s, groupId) === "ready");
  const [guestReceipt, setGuestReceipt] = useState<{ id: string; name: string; creditorId: string } | null>(null);
  const [pixTarget, setPixTarget] = useState<PixTarget | null>(null);
  const [selected, setSelected] = useState<SelectedTransfer>(null);

  const settled = snapshot.balances.every((balance) => balance.netCents === 0);
  // Decided again after each unread spell, so a failed read does not replay the celebration.
  const [openedSettled, setOpenedSettled] = useState<boolean | null>(null);
  const settledAtRead = unread === null ? (openedSettled ?? settled) : null;
  if (openedSettled !== settledAtRead) setOpenedSettled(settledAtRead);
  if (!settled) preloadCelebration("brinde");

  const { members, formerMembers, guests, formerGuests } = snapshot;
  const people = useMemo(
    () => settlementPeople({ members, formerMembers, guests, formerGuests }),
    [members, formerMembers, guests, formerGuests],
  );
  const peopleById = useMemo(() => new Map(people.map((person) => [person.id, person])), [people]);
  const labels = displayNames(people, { style: "short", viewerId: meId });
  const fullNames = displayNames(people, { style: "full" });
  const pixPerson = pixTarget ? peopleById.get(pixTarget.counterpartyId) : undefined;
  const pixOpen = pixTarget !== null && !pixPerson?.isDeparted;

  const mine = transfers.filter((transfer) => transfer.fromId === meId || transfer.toId === meId);
  const others = transfers.filter((transfer) => transfer.fromId !== meId && transfer.toId !== meId);
  // With a single payment to make, the card on top carries it and the list would only repeat it.
  const only = mine.length === 1 && canSettleInApp(mine[0], peopleById) ? mine[0] : null;

  function openTransfer(transfer: Transfer) {
    const counterparty = peopleById.get(counterpartyIdOf(transfer, meId));
    if (!counterparty || counterparty.isDeparted) return;
    haptics.tap();
    setPixTarget({
      counterpartyId: counterparty.id,
      recipientName: counterparty.name,
      mode: transfer.fromId === meId ? "pay" : "collect",
    });
  }

  const highlighted = transfers.find(({ fromId, toId }) => fromId === selected?.from && toId === selected.to);
  const nameOf = (id: string) => peopleById.get(id)?.name ?? id;
  const announcement = highlighted
    ? `Transferência selecionada: ${nameOf(highlighted.fromId)} paga ${formatBRL(highlighted.amountCents)} para ${nameOf(highlighted.toId)}`
    : "";

  const transferList = (title: string, rows: Transfer[]) => (
    <SuggestedTransfers
      title={title}
      transfers={rows}
      peopleById={peopleById}
      labels={labels}
      meId={meId}
      selected={selected}
      canReceive={receiptReady && isAcceptedMember(members, meId)}
      onReceiveGuest={(guest) =>
        setGuestReceipt({ id: guest.id, name: fullNames.get(guest.id) ?? guest.name, creditorId: meId })
      }
      onOpenTransfer={openTransfer}
    />
  );

  return (
    <>
      {unread}
      {unread === null && settled && (
        <SettledMessage
          hadExpenses={snapshot.expenseCount > 0}
          still={settledAtRead === true || pixOpen || guestReceipt !== null}
        />
      )}
      {unread === null && !settled && (
        <div className="space-y-6">
          <p aria-live="polite" className="sr-only">
            {announcement}
          </p>
          <MyPosition
            balanceCents={groupNetCents(snapshot, meId)}
            only={only}
            peopleById={peopleById}
            labels={labels}
            meId={meId}
            onOpenTransfer={openTransfer}
          />
          <div className="grid items-start gap-6 md:grid-cols-2">
            <div className="min-w-0 space-y-6">
              {only === null && mine.length > 0 && transferList("Seus acertos", mine)}
              {others.length > 0 && transferList("Entre os outros", others)}
            </div>
            <div className="min-w-0 space-y-3">
              <BalanceBars balances={snapshot.balances} viewerId={meId} people={people} />
              <TransferPlan
                people={people}
                transfers={transfers}
                rawTransfers={snapshot.pairwiseEdges}
                meId={meId}
                selected={selected}
                onSelect={setSelected}
              />
            </div>
          </div>
        </div>
      )}
      {/* Kept outside the settled branch: an open dialog survives the moment
          the last balance clears and shows its own settled state. */}
      {pixTarget && pixOpen && (
        <PixQrModal
          open
          onClose={() => setPixTarget(null)}
          recipientName={fullNames.get(pixTarget.counterpartyId) ?? pixTarget.recipientName}
          counterpartyId={pixTarget.counterpartyId}
          counterpartyAvatarUrl={pixPerson?.avatarUrl}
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
      )}
      {guestReceipt && (
        <GuestSettlementSheet
          groupId={groupId}
          creditorId={guestReceipt.creditorId}
          guest={guestReceipt}
          onClose={() => setGuestReceipt((current) => current === guestReceipt ? null : current)}
        />
      )}
    </>
  );
}
