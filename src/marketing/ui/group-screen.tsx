import { useRef, useState, type Ref } from "react";
import { flushSync } from "react-dom";
import { ArrowLeft, ChevronDown, MessageSquare } from "lucide-react";
import type { Transfer } from "@/ledger/domain/balances";
import {
  GROUP_BALANCES,
  GROUP_BILLS,
  GROUP_NAME,
  GROUP_PEOPLE,
  GROUP_PIX,
  GROUP_VIEWER,
  shareOf,
} from "@/marketing/domain/sample-group";
import { displayNames, initialsOf } from "@/people/domain/display-name";
import { PersonLabel } from "@/people/ui/person-label";
import { UserAvatar } from "@/people/ui/user-avatar";
import type { SettlementPerson } from "@/settlements/domain/settlement-people";
import { BalanceBars } from "@/settlements/ui/balances/balance-bars";
import { MyPosition } from "@/settlements/ui/balances/my-position";
import { SuggestedTransfers } from "@/settlements/ui/balances/suggested-transfers";
import { cn } from "@/shared/ui/cn";
import { DateTile } from "@/shared/ui/date-tile";
import { ListRow } from "@/shared/ui/list-row";
import { Money } from "@/shared/ui/money";
import { MyPart } from "@/shared/ui/my-part";
import { SectionCard } from "@/shared/ui/section-card";
import { SegmentedControl } from "@/shared/ui/segmented-control";
import { AppHeader } from "./app-header";
import { DebtGraph } from "./debt-graph";
import styles from "./group-screen.module.css";

const TABS = [
  { value: "saldos", label: "Saldos" },
  { value: "contas", label: "Contas" },
  { value: "membros", label: "Membros" },
];

const ME = GROUP_VIEWER.id;
const MINE = GROUP_PIX.find(({ fromId }) => fromId === ME) ?? null;
const OTHERS = GROUP_PIX.filter((transfer) => transfer !== MINE);
const PEOPLE: SettlementPerson[] = GROUP_PEOPLE.map(({ id, name }) => ({
  id,
  name,
  handle: null,
  avatarUrl: null,
  isGuest: false,
  isPending: false,
  isDeparted: false,
}));
const BY_ID = new Map(PEOPLE.map((person) => [person.id, person]));
const LABELS = displayNames(PEOPLE, { style: "short", viewerId: ME });

function nothing() {}

interface BalancesProps {
  planOpen: boolean;
  onTogglePlan: () => void;
  onPay: (transfer: Transfer) => void;
}

function Balances({ planOpen, onTogglePlan, onPay }: BalancesProps) {
  return (
    <div className="mt-4 space-y-6">
      <MyPosition
        balanceCents={-(MINE?.amountCents ?? 0)}
        only={MINE}
        peopleById={BY_ID}
        labels={LABELS}
        meId={ME}
        onOpenTransfer={onPay}
      />
      <SuggestedTransfers
        title="Entre os outros"
        transfers={OTHERS}
        peopleById={BY_ID}
        labels={LABELS}
        meId={ME}
        selected={null}
        canReceive={false}
        onReceiveGuest={nothing}
        onOpenTransfer={onPay}
      />
      <div className="space-y-3">
        <BalanceBars balances={GROUP_BALANCES} viewerId={ME} people={PEOPLE} />
        <div className="rounded-2xl border bg-card">
          <button
            type="button"
            data-tap="simplificar"
            aria-expanded={planOpen}
            onClick={onTogglePlan}
            className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-2xl px-4 py-3 text-left text-sm font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            Como os pagamentos se simplificam
            <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0", planOpen && "rotate-180")} />
          </button>
          {planOpen && (
            <div className="px-2 pb-2">
              <DebtGraph />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Bills() {
  return (
    <section className="mt-4 space-y-2">
      <h4 className="px-1 text-sm font-semibold text-muted-foreground">Janeiro de 2026</h4>
      <SectionCard>
        {GROUP_BILLS.map((bill) => (
          <ListRow
            key={bill.title}
            title={bill.title}
            leading={<DateTile date={bill.date} />}
            amount={<Money cents={bill.totalCents} size="sm" />}
            note={
              <MyPart
                shareCents={shareOf(bill, GROUP_VIEWER)}
                paidCents={bill.paidBy === GROUP_VIEWER ? bill.totalCents : 0}
              />
            }
          />
        ))}
      </SectionCard>
    </section>
  );
}

function Members() {
  return (
    <SectionCard className="mt-4 divide-y divide-border">
      {PEOPLE.map((person) => (
        <div key={person.id} className="flex min-h-14 items-center gap-3 px-3 py-2">
          <UserAvatar id={person.id} name={person.name} size="sm" />
          <PersonLabel name={person.name} overrideName={person.id === ME ? "Você" : undefined} />
        </div>
      ))}
    </SectionCard>
  );
}

interface GroupScreenProps {
  titleRef: Ref<HTMLHeadingElement>;
  onPay: (transfer: Transfer) => void;
}

export function GroupScreen({ titleRef, onPay }: GroupScreenProps) {
  const pageRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState("saldos");
  const [planOpen, setPlanOpen] = useState(false);

  const togglePlan = () => {
    flushSync(() => setPlanOpen(!planOpen));
    const page = pageRef.current;
    if (page && !planOpen) page.scrollTop = page.scrollHeight;
  };

  return (
    <div ref={pageRef} data-scrolls="" className={cn("min-h-0 flex-1", styles.group)}>
      <AppHeader
        title={GROUP_NAME}
        titleRef={titleRef}
        subtitle={`${GROUP_PEOPLE.length} pessoas`}
        leading={
          <>
            <span aria-hidden="true" className="-ml-2 flex size-11 items-center justify-center">
              <ArrowLeft className="size-5" />
            </span>
            <span
              aria-hidden="true"
              className="flex size-11 shrink-0 items-center justify-center rounded-group-mark border border-primary/25 bg-primary/15 text-xl font-bold text-primary-text"
            >
              {initialsOf(GROUP_NAME)}
            </span>
          </>
        }
        action={
          <span aria-hidden="true" className="-mr-2 flex size-11 items-center justify-center">
            <MessageSquare className="size-5" />
          </span>
        }
      />
      <div className="mt-5 px-4 pb-8">
        <SegmentedControl aria-label="Seções do grupo" value={tab} onChange={setTab} options={TABS} />
        {tab === "saldos" && <Balances planOpen={planOpen} onTogglePlan={togglePlan} onPay={onPay} />}
        {tab === "contas" && <Bills />}
        {tab === "membros" && <Members />}
      </div>
    </div>
  );
}
