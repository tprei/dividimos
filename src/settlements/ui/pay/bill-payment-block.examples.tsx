import type { DebtRow } from "@/groups/domain/debts";
import { BillPaymentBlock, type BillPaymentBlockProps } from "@/settlements/ui/pay/bill-payment-block";
import type { ExampleSet } from "@/shared/ui/example";

const NAMES: Record<string, string> = { bruno: "Bruno", caio: "Caio", maria: "Maria Fernanda" };
const nothing = () => undefined;

function debt(userId: string, amountCents: number, direction: DebtRow["direction"]): DebtRow {
  return {
    groupId: "group",
    groupName: "Viagem",
    isDm: false,
    counterpartyKind: "user",
    counterpartyId: userId,
    counterpartyName: NAMES[userId],
    counterpartyHandle: userId,
    counterpartyAvatarUrl: null,
    counterpartyDeparted: false,
    amountCents,
    direction,
  };
}

function Blocks({ states }: { states: BillPaymentBlockProps["state"][] }) {
  return (
    <div className="flex flex-col gap-6">
      {states.map((state, index) => (
        <BillPaymentBlock
          key={index}
          state={state}
          nameOf={(userId) => NAMES[userId]}
          groupHref="/app/groups/group"
          retrying={false}
          onRetry={nothing}
          onStart={nothing}
        />
      ))}
    </div>
  );
}

export const billPaymentBlockExamples: ExampleSet = {
  slug: "bill-payment-block",
  name: "BillPaymentBlock",
  group: "shared",
  source: "src/settlements/ui/pay/bill-payment-block.tsx",
  useWhen:
    "Use it under one bill's facts to pay or collect that bill's own amount, and move to DebtPayButton for everything open in a group.",
  examples: [
    {
      id: "open",
      title: "Paying, collecting from one person and from several",
      render: () => (
        <Blocks
          states={[
            { kind: "open", direction: "owes", debts: [debt("caio", 4200, "owes")], partPaid: null },
            { kind: "open", direction: "owed", debts: [debt("maria", 123456789, "owed")], partPaid: null },
            {
              kind: "open",
              direction: "owed",
              debts: [debt("bruno", 7112, "owed"), debt("caio", 4444, "owed")],
              partPaid: null,
            },
          ]}
        />
      ),
    },
    {
      id: "paid",
      title: "Your part paid, one person's paid and everyone's paid",
      render: () => (
        <Blocks
          states={[
            { kind: "paid", direction: "owes", cents: 4200, userId: "caio" },
            { kind: "paid", direction: "owed", cents: 7112, userId: "maria" },
            { kind: "paid", direction: "owed", cents: 11556, userId: null },
          ]}
        />
      ),
    },
    {
      id: "part-paid",
      title: "Part of an amount already paid",
      render: () => (
        <Blocks
          states={[
            {
              kind: "open",
              direction: "owes",
              debts: [debt("caio", 2100, "owes")],
              partPaid: { cents: 2100, totalCents: 4200 },
            },
            {
              kind: "open",
              direction: "owed",
              debts: [debt("maria", 2100, "owed")],
              partPaid: { cents: 123454689, totalCents: 123456789 },
            },
          ]}
        />
      ),
    },
    {
      id: "nothing-to-pay",
      title: "Even, and a balance only the group can settle",
      render: () => (
        <Blocks
          states={[
            { kind: "even" },
            { kind: "group" },
          ]}
        />
      ),
    },
    {
      id: "reading",
      title: "Balance on its way, and one that did not open",
      render: () => <Blocks states={[{ kind: "loading" }, { kind: "error" }, { kind: "locked" }]} />,
    },
  ],
};
