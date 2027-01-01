import {
  ME_ID,
  awaitProjectionRefreshes,
  foldServer,
  seedServer,
  startSession,
  uuid,
  type Server,
} from "@/test/encrypted-mutations-race-test-support";
import { render, screen, within } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import { createExpense } from "@/expenses/application/save-expense";
import type { ParticipantRef } from "@/ledger/domain/expense-record";
import { receiveFromGuest } from "@/settlements/application/receive-from-guest";
import { useAppStore } from "@/store/app-store";
import NewBillPage from "@/app/app/bill/new/page";
import { expenseHeader, expensePayload } from "@/test/fixtures";

export const GROUP = uuid(2, 254);
export const BILL = uuid(3, 497);

/** I paid for the boat, split evenly between me and the guests, and João already paid me his part. */
export async function boatPaidByJoao(totalCents = 10_000, guestNames = ["João"], paidCents?: number) {
  const participants: ParticipantRef[] = [
    { kind: "user", userId: ME_ID },
    ...guestNames.map((displayName) => ({ kind: "guest" as const, guestId: null, displayName })),
  ];
  const share = totalCents / participants.length;
  const server = await seedServer({ groupId: GROUP, expenseId: uuid(3, 339) });
  await startSession(server);
  useAppStore.setState({ bootstrapStatus: "ready" });
  await createExpense({
    groupId: GROUP,
    clientId: BILL,
    ...boat(
      totalCents,
      participants,
      participants.map(() => share),
    ),
  });
  await awaitProjectionRefreshes();
  const { guests } = useAppStore.getState().groups[GROUP];
  const idOf = (name: string) => guests.find(({ displayName }) => displayName === name)?.id ?? "";
  const joao = idOf("João");
  await receiveFromGuest({
    groupId: GROUP,
    guestId: joao,
    creditorId: ME_ID,
    amountCents: paidCents ?? share,
    allowOverpay: false,
  });
  await awaitProjectionRefreshes();
  return { server, joao, idOf };
}

export const boat = (totalCents: number, participants: ParticipantRef[], shares: number[]) => ({
  header: expenseHeader({ occurredOn: "2026-12-19", title: "Barco", totalCents }),
  payload: expensePayload({
    participants,
    shares,
    payers: [{ participantIndex: 0, amountCents: totalCents }],
    splitMethod: "equal" as const,
  }),
});

interface Lowered {
  title?: RegExp;
  total?: string;
  /** A member who joins the bill in the same edit. */
  adding?: string;
}

export async function lowerTheBill(
  user: UserEvent,
  { title = /^João já pagou R\$\s50,00$/, total = "60", adding }: Lowered = {},
) {
  render(<NewBillPage />);
  await user.click(await screen.findByRole("button", { name: /^Mudar Barco,/ }));
  const field = screen.getByRole("textbox", { name: "Valor total" });
  await user.clear(field);
  await user.type(field, total);
  if (adding) {
    await user.click(screen.getByRole("button", { name: /^Divide/ }));
    await user.click(await screen.findByRole("button", { name: "Outra pessoa" }));
    await user.click(await screen.findByRole("button", { name: `Adicionar ${adding}` }));
  }
  await user.click(screen.getByRole("button", { name: "Salvar alterações" }));
  return within(await screen.findByRole("alertdialog", { name: title }));
}

export const paymentsIn = async (server: Server) =>
  [...(await foldServer(server)).settlements.values()].map(({ amountCents, voided }) => [amountCents, voided]);
