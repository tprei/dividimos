import type { PayerAttribution } from "@/expenses/domain/expense-attribution";
import type { ExpenseDetail, RoomExpenseMetadata } from "@/ledger/domain/expense-record";
import type { Me } from "@/people/domain/person";
import { formatServiceFeeBasisPoints } from "@/shared/kernel/service-fee";
import { Money } from "@/shared/ui/money";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { ExpenseHistory } from "./expense-history";
import { ExpenseItems } from "./expense-items";
import { ExpensePayers } from "./expense-payers";
import { ExpenseParticipantList } from "./expense-participant-list";
import type { ExpensePeople } from "./use-expense-people";

export function ExpenseDetailBody({
  detail,
  payers,
  isDeleted,
  me,
  assignmentRoom,
  activeRoomSection,
  onRoomSectionChange,
  onInvite,
  people,
}: {
  detail: ExpenseDetail;
  payers: PayerAttribution[];
  isDeleted: boolean;
  me: Me | null;
  assignmentRoom: RoomExpenseMetadata | undefined;
  activeRoomSection: string;
  onRoomSectionChange: (value: string) => void;
  onInvite: (participantIndex: number) => void;
  people: ExpensePeople;
}) {
  const { current } = detail;
  const participantList = (
    <ExpenseParticipantList
      participants={detail.participants}
      meId={me?.id ?? null}
      invitedUserIds={people.invitedUserIds}
      showHeading={!assignmentRoom}
      historical={isDeleted}
      onInviteGuest={isDeleted ? undefined : (participant) => {
        onInvite(participant.participantIndex);
      }}
    />
  );
  const items = current.expenseType === "itemized" &&
    current.payload.items.length > 0 ? (
      <ExpenseItems
        items={current.payload.items}
        itemAssignments={current.payload.itemAssignments}
        participantName={people.participantName}
        participantId={people.participantId}
        payers={payers}
        participantAvatarUrl={people.participantAvatarUrl}
        participantIsGuest={people.participantIsGuest}
        showHeading={!assignmentRoom}
      />
    ) : null;
  const history = (
    <ExpenseHistory
      versions={detail.versions}
      nameOf={people.nameOf}
      avatarUrlOf={people.avatarUrlOf}
      showHeading={!assignmentRoom}
    />
  );

  return (
    <>
      <div className="px-4">
        <ExpensePayers
          payers={payers}
          participantName={people.participantName}
          participantId={people.participantId}
          participantAvatarUrl={people.participantAvatarUrl}
          participantIsGuest={people.participantIsGuest}
          historical={isDeleted}
        />
      </div>
      {(current.serviceFeeBasisPoints > 0 || current.fixedFeeCents > 0) && (
        <section className="mt-6 px-4">
          <h2 className="mb-3 text-lg font-semibold">Taxas</h2>
          <div className="space-y-3 rounded-2xl border border-border bg-card p-4 text-sm">
            {current.serviceFeeBasisPoints > 0 && <p className="flex justify-between gap-3"><span>Taxa de serviço</span><span>{formatServiceFeeBasisPoints(current.serviceFeeBasisPoints)}</span></p>}
            {current.fixedFeeCents > 0 && <p className="flex justify-between gap-3"><span>Taxa fixa</span><Money cents={current.fixedFeeCents} size="sm" /></p>}
          </div>
        </section>
      )}

      {assignmentRoom ? (
        <section className="mt-5 px-4" aria-label="Sala de itens">
          <h2 className="text-sm font-semibold">Sala de itens</h2>
          <div className="mt-3 space-y-4">
            <SegmentedControl aria-label="Sala de itens" value={activeRoomSection} onChange={onRoomSectionChange} options={[{ value: "items", label: "Por item" }, { value: "people", label: "Por pessoa" }, { value: "history", label: "Histórico" }]} />
            {activeRoomSection === "items" && items}
            {activeRoomSection === "people" && participantList}
            {activeRoomSection === "history" && history}
          </div>
        </section>
      ) : (
        <>
          <div className="px-4">{participantList}</div>
          {items && <div className="px-4">{items}</div>}
          <div className="px-4">{history}</div>
        </>
      )}
    </>
  );
}
