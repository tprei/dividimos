import {
  AT,
  EXPENSE,
  GROUP,
  ledgerOf,
  ME_ID,
  paymentFact,
  PEER,
  resetLedgerRefreshTest,
  sealedMetadata,
} from "@/test/encrypted-ledger-refresh-test-support";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as framerMotion from "framer-motion";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";
import { handleLedgerBroadcast } from "@/account/application/live-broadcasts";
import type { LedgerEvent } from "@/conversations/domain/message";
import { loadGroup } from "@/groups/application/load-group";
import { loadLedger } from "@/ledger/application/load-ledger";
import type { DecryptedFact } from "@/ledger/domain/facts";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { NotificationsBell } from "@/shell/ui/frame/notifications-bell";
import { useNotificationsInbox } from "@/shell/ui/frame/use-notifications-inbox";
import { useAppStore } from "@/store/app-store";
import { ActivityContent } from "./activity-content";
import { NotificationsSheet } from "./notifications-sheet";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

const PAID_AT = "2026-11-02T10:05:00.000Z";

const billAdded: LedgerEvent = {
  id: 3,
  groupId: GROUP,
  actorId: ME_ID,
  kind: "expense_created",
  expenseId: EXPENSE,
  settlementId: null,
  subjectUserId: null,
  payload: {},
  createdAt: AT,
  actor: null,
  ledgerPosition: { seq: 3, versionNo: 1 },
};
const partPaid: LedgerEvent = {
  id: 4,
  groupId: GROUP,
  actorId: PEER,
  kind: "settlement_recorded",
  expenseId: null,
  settlementId: "payment",
  subjectUserId: ME_ID,
  payload: {},
  createdAt: PAID_AT,
  actor: null,
  ledgerPosition: { seq: 4, versionNo: null },
};

/** A full page of joins, so Atividade offers "Carregar mais" for the bill below them. */
const joins = Array.from({ length: 50 }, (_, index): LedgerEvent => ({
  ...billAdded,
  id: 60 - index,
  actorId: PEER,
  kind: "member_joined",
  expenseId: null,
  ledgerPosition: null,
}));

const ActivityArgs = z.object({ p_before_id: z.number() });

let server: {
  events: LedgerEvent[];
  older: LedgerEvent[];
  facts: DecryptedFact[];
  /** What a read of the newest or of an older page waits for before it answers. */
  newestGate: Promise<void>;
  olderGate: Promise<void>;
};

function activityReads(): number {
  return vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_ledger_activity").length;
}

async function readActivityPage(args: unknown): Promise<LedgerEvent[]> {
  if (ActivityArgs.parse(args).p_before_id !== Number.MAX_SAFE_INTEGER) {
    await server.olderGate;
    return server.older;
  }
  const { events } = server;
  await server.newestGate;
  return events;
}

function groupMetadata() {
  const [newest] = server.events;
  const meta = sealedMetadata(GROUP, { lastActivityAt: newest.createdAt });
  const members = meta.members.map((member) => ({
    ...member,
    user: { ...member.user, name: member.userId === ME_ID ? "Ana" : "Bia" },
  }));
  return { ...meta, members, lastEventId: newest.id };
}

function biaPaysPart(id = 4) {
  server.events = [{ ...partPaid, id }, ...server.events].slice(0, 50);
  server.facts = [{ ...paymentFact(), authorId: PEER, createdAt: PAID_AT }];
  act(() => handleLedgerBroadcast(GROUP, { group_id: GROUP, ledger_version: 6, event_id: id }));
}

async function openLongActivity() {
  server.events = joins;
  server.older = [billAdded];
  await loadGroup(GROUP);
  render(<ActivityContent />);
  return screen.findByRole("button", { name: "Carregar mais" });
}

function Bell() {
  const inbox = useNotificationsInbox({ knownGood: true });
  return (
    <>
      <NotificationsBell bellCount={inbox.bellCount} unread={inbox.unread} onOpen={inbox.openFromBell} />
      <NotificationsSheet
        open={inbox.open}
        onOpenChange={inbox.setOpen}
        invitations={inbox.invitations}
        approvals={inbox.approvals}
        onOpenApproval={vi.fn()}
        meId={ME_ID}
        anchor={inbox.anchor}
      />
    </>
  );
}

beforeEach(async () => {
  await resetLedgerRefreshTest();
  vi.spyOn(framerMotion, "useReducedMotion").mockReturnValue(true);
  server = {
    events: [billAdded],
    older: [],
    facts: [],
    newestGate: Promise.resolve(),
    olderGate: Promise.resolve(),
  };
  vi.mocked(loadLedger).mockImplementation(async (id: string) => ledgerOf(id, null, server.facts));
  vi.mocked(rpc).mockImplementation(async (name: unknown, args: unknown): Promise<unknown> =>
    name === "get_ledger_activity" ? readActivityPage(args) : groupMetadata(),
  );
  useAppStore.setState({ hydrated: true, activityViewedAt: { [ME_ID]: AT } });
  await loadGroup(GROUP);
});

describe("a payment that lands after the activity was read", () => {
  it("is in the notifications the next time the bell opens them", async () => {
    const user = userEvent.setup();
    render(<Bell />);
    await user.click(screen.getByRole("button", { name: "Notificações" }));
    expect(await screen.findByText("Você adicionou Almoço (R$ 10,00)")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());

    biaPaysPart();
    await user.click(await screen.findByRole("button", { name: "Notificações, atividade nova" }));

    expect(await screen.findByText("Bia pagou R$ 3,00 pra você")).toBeInTheDocument();
  });

  it("joins the notifications while they are open", async () => {
    const user = userEvent.setup();
    render(<Bell />);
    await user.click(screen.getByRole("button", { name: "Notificações" }));
    expect(await screen.findByText("Você adicionou Almoço (R$ 10,00)")).toBeInTheDocument();

    biaPaysPart();

    expect(await screen.findByText("Bia pagou R$ 3,00 pra você")).toBeInTheDocument();
  });

  it("costs no other read when the bell opens again with nothing new", async () => {
    const user = userEvent.setup();
    server.events = [{ ...billAdded, id: 9, kind: "assignment_room_opened", expenseId: null, ledgerPosition: null }];
    await loadGroup(GROUP);
    server.events = [billAdded];
    render(<Bell />);
    for (let opened = 0; opened < 2; opened += 1) {
      await user.click(screen.getByRole("button", { name: "Notificações" }));
      expect(await screen.findByText("Você adicionou Almoço (R$ 10,00)")).toBeInTheDocument();
      await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    }

    expect(activityReads()).toBe(1);
  });

  it("joins Atividade while it is open and counts as seen", async () => {
    render(<ActivityContent />);
    expect(await screen.findByRole("link", { name: /^Almoço/ })).toBeInTheDocument();

    biaPaysPart();

    expect(await screen.findByRole("button", { name: /^Bia pagou você\s*R\$\s3,00/ })).toBeInTheDocument();
    await waitFor(() => expect(useAppStore.getState().activityViewedAt[ME_ID]).toBe("2026-11-02T10:05:00.000Z"));
  });

  it("joins Atividade when it lands during the first read", async () => {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    server.newestGate = first.promise;
    render(<ActivityContent />);
    biaPaysPart();
    await waitFor(() => expect(useAppStore.getState().groups[GROUP].lastEventId).toBe(4));

    server.newestGate = second.promise;
    first.resolve();
    expect(await screen.findByRole("link", { name: /^Almoço/ })).toBeInTheDocument();
    expect(useAppStore.getState().activityViewedAt[ME_ID]).toBe("2026-11-02T10:00:00.000Z");
    second.resolve();

    expect(await screen.findByRole("button", { name: /^Bia pagou você\s*R\$\s3,00/ })).toBeInTheDocument();
    await waitFor(() => expect(useAppStore.getState().activityViewedAt[ME_ID]).toBe("2026-11-02T10:05:00.000Z"));
  });

  it("stays unseen while Atividade cannot show it", async () => {
    render(<ActivityContent />);
    expect(await screen.findByRole("link", { name: /^Almoço/ })).toBeInTheDocument();

    const signal = Promise.withResolvers<void>();
    server.newestGate = signal.promise;
    biaPaysPart();
    await waitFor(() => expect(useAppStore.getState().groups[GROUP].lastEventId).toBe(4));
    await act(async () => signal.reject(new RequestError("network")));

    expect(screen.queryByRole("button", { name: /^Bia pagou você/ })).not.toBeInTheDocument();
    expect(useAppStore.getState().activityViewedAt[ME_ID]).toBe("2026-11-02T10:00:00.000Z");
  });

  it("is not dropped or counted as seen by a tap on Carregar mais", async () => {
    const more = await openLongActivity();
    const newest = Promise.withResolvers<void>();
    server.newestGate = newest.promise;
    biaPaysPart(61);
    await waitFor(() => expect(activityReads()).toBe(2));

    fireEvent.click(more);
    expect(await screen.findByRole("link", { name: /^Almoço/ })).toBeInTheDocument();
    expect(useAppStore.getState().activityViewedAt[ME_ID]).toBe("2026-11-02T10:00:00.000Z");
    newest.resolve();

    expect(await screen.findByRole("button", { name: /^Bia pagou você\s*R\$\s3,00/ })).toBeInTheDocument();
    await waitFor(() => expect(useAppStore.getState().activityViewedAt[ME_ID]).toBe("2026-11-02T10:05:00.000Z"));
  });

  it("does not drop the older rows Carregar mais is bringing", async () => {
    const more = await openLongActivity();
    const older = Promise.withResolvers<void>();
    server.olderGate = older.promise;
    fireEvent.click(more);

    biaPaysPart(61);
    expect(await screen.findByRole("button", { name: /^Bia pagou você\s*R\$\s3,00/ })).toBeInTheDocument();
    older.resolve();

    expect(await screen.findByRole("link", { name: /^Almoço/ })).toBeInTheDocument();
  });
});
