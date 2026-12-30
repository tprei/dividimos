"use client";

import { useMemo, useState, type ReactNode } from "react";
import { selectTransfers } from "@/groups/application/group-transfers";
import type { GroupSnapshot } from "@/groups/domain/group";
import { isAcceptedMember } from "@/groups/domain/membership";
import { groupNetCents } from "@/groups/domain/position";
import type { Transfer } from "@/ledger/domain/balances";
import { displayNames } from "@/people/domain/display-name";
import { canSettleInApp, counterpartyIdOf, settlementPeople } from "@/settlements/domain/settlement-people";
import { BalanceBars } from "@/settlements/ui/balances/balance-bars";
import { MyPosition } from "@/settlements/ui/balances/my-position";
import { SettledMessage } from "@/settlements/ui/balances/settled-message";
import { SuggestedTransfers } from "@/settlements/ui/balances/suggested-transfers";
import { TransferPlan, type SelectedTransfer } from "@/settlements/ui/balances/transfer-plan";
import { GuestSettlementSheet } from "@/settlements/ui/pay/guest-settlement-sheet";
import { PixDebtDialog } from "@/settlements/ui/pay/pix-debt-dialog";
import { haptics } from "@/shared/device/haptics";
import { formatBRL } from "@/shared/kernel/cents";
import { preloadCelebration } from "@/shared/ui/celebration";
import { useAppStore } from "@/store/app-store";

interface GroupSettlementViewProps {
  groupId: string;
  snapshot: GroupSnapshot;
  meId: string;
  /** Takes the balances' place while they cannot be read. An open payment stays. */
  unread: ReactNode;
}

type PixTarget = { counterpartyId: string; recipientName: string; mode: "pay" | "collect" };

/** Stays mounted while the balances can be read, so a failed read does not replay the celebration. */
function SettledBalances({
  settled,
  hadExpenses,
  paying,
}: {
  settled: boolean;
  hadExpenses: boolean;
  paying: boolean;
}) {
  const [openedSettled] = useState(settled);
  return settled && <SettledMessage hadExpenses={hadExpenses} still={openedSettled || paying} />;
}

export function GroupSettlementView({ groupId, snapshot, meId, unread }: GroupSettlementViewProps) {
  const transfers = useAppStore((s) => selectTransfers(s, groupId));
  const [guestReceipt, setGuestReceipt] = useState<{ id: string; name: string; creditorId: string } | null>(null);
  const [pixTarget, setPixTarget] = useState<PixTarget | null>(null);
  const [selected, setSelected] = useState<SelectedTransfer>(null);

  const settled = snapshot.balances.every((balance) => balance.netCents === 0);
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
      canReceive={isAcceptedMember(members, meId)}
      onReceiveGuest={(guest) =>
        setGuestReceipt({ id: guest.id, name: fullNames.get(guest.id) ?? guest.name, creditorId: meId })
      }
      onOpenTransfer={openTransfer}
    />
  );

  return (
    <>
      {unread}
      {unread === null && (
        <SettledBalances
          settled={settled}
          hadExpenses={snapshot.expenseCount > 0}
          paying={pixOpen || guestReceipt !== null}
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
        <PixDebtDialog
          debt={{
            groupId,
            counterpartyId: pixTarget.counterpartyId,
            counterpartyAvatarUrl: pixPerson?.avatarUrl ?? null,
          }}
          mode={pixTarget.mode}
          meId={meId}
          counterpartyName={fullNames.get(pixTarget.counterpartyId) ?? pixTarget.recipientName}
          onClose={() => setPixTarget(null)}
        />
      )}
      {guestReceipt && (
        <GuestSettlementSheet
          groupId={groupId}
          creditorId={guestReceipt.creditorId}
          guest={guestReceipt}
          onClose={() => setGuestReceipt((current) => (current === guestReceipt ? null : current))}
        />
      )}
    </>
  );
}
