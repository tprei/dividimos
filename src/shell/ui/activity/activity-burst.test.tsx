import {
  AT,
  content,
  expenseVersion,
  GROUP,
  groupId,
  ledgerOf,
  ME_ID,
  PEER,
  resetLedgerRefreshTest,
  sealedMetadata,
} from "@/test/encrypted-ledger-refresh-test-support";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import * as framerMotion from "framer-motion";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as z from "zod/mini";
import type { LedgerEvent } from "@/conversations/domain/message";
import { loadGroup } from "@/groups/application/load-group";
import { loadContentVersions, loadLedger } from "@/ledger/application/load-ledger";
import type { DecryptedFact } from "@/ledger/domain/facts";
import { foldKey } from "@/ledger/domain/nets";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { ActivityContent } from "./activity-content";

vi.mock("next/navigation", () => ({
  usePathname: () => "/app/activity",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn() }),
}));

const FRIENDS = groupId(2);
const NEWEST = Number.MAX_SAFE_INTEGER;
const ActivityArgs = z.object({ p_before_id: z.number(), p_limit: z.number() });
const GroupArgs = z.object({ p_group_id: z.string() });

const billId = (n: number): string => `31000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let server: {
  events: LedgerEvent[];
  facts: DecryptedFact[];
  /** What the read of an older page waits for before it answers. */
  olderGate: Promise<void>;
  archived: string[];
};

/** Stores version `versionNo` of bill `n`, worth R$ 35,08 plus R$ 1,22 per bill and R$ 0,10 per correction. */
function record({
  id,
  n,
  versionNo = 1,
  group = GROUP,
}: {
  id: number;
  n: number;
  versionNo?: number;
  group?: string;
}): void {
  const seq = 4 + server.facts.filter((fact) => fact.groupId === group).length;
  const createdAt = new Date(Date.parse(AT) + id * 60_000).toISOString();
  const totalCents = 3_508 + 122 * n + 10 * (versionNo - 1);
  server.facts.push(expenseVersion({ groupId: group, expenseId: billId(n), seq, versionNo, totalCents, createdAt }));
  server.events.push({
    id,
    groupId: group,
    actorId: null,
    kind: versionNo === 1 ? "expense_created" : "expense_edited",
    expenseId: billId(n),
    settlementId: null,
    subjectUserId: null,
    payload: {},
    createdAt,
    actor: null,
    ledgerPosition: { seq, versionNo },
  });
  server.events.sort((a, b) => b.id - a.id);
}

function joinsFriends(id: number, kind: "member_joined" | "guest_claimed"): void {
  server.events.unshift({
    id,
    groupId: FRIENDS,
    actorId: ME_ID,
    kind,
    expenseId: null,
    settlementId: null,
    subjectUserId: ME_ID,
    payload: {},
    createdAt: new Date(Date.parse(AT) + id * 60_000).toISOString(),
    actor: null,
    ledgerPosition: null,
  });
}

/** The other person pays back their half of every bill, which leaves the group settled, and the viewer archives it. */
function settleAndArchive(group: string): void {
  const { lastSeq, rawNets } = ledgerOf(
    group,
    null,
    server.facts.filter((fact) => fact.groupId === group),
  ).state;
  const amountCents = rawNets.get(foldKey("user", ME_ID)) ?? 0;
  server.facts.push({
    kind: "settlement",
    seq: lastSeq + 1,
    groupId: group,
    settlementId: billId(9_999),
    operationId: billId(9_999),
    fromKind: "user",
    fromId: PEER,
    toUserId: ME_ID,
    authorId: ME_ID,
    authorGeneration: 1,
    epoch: 1,
    schemaVersion: 1,
    allowOverpay: false,
    money: { v: 1, amountCents, allowOverpay: false },
    signatureValid: true,
    createdAt: AT,
  });
  server.archived.push(group);
}

/** Bills 6 to 28 from another phone, each corrected twice: 69 events after event 5. */
function weekendAway(firstId: number): void {
  for (let step = 0; step < 69; step += 1) {
    record({ id: firstId + step, n: 6 + Math.floor(step / 3), versionNo: 1 + (step % 3) });
  }
}

function activityReads(): number {
  return vi.mocked(rpc).mock.calls.filter(([name]) => name === "get_ledger_activity").length;
}

async function readActivityPage(args: unknown): Promise<LedgerEvent[]> {
  const { p_before_id: before, p_limit: limit } = ActivityArgs.parse(args);
  const page = server.events.filter(({ id }) => id < before).slice(0, limit);
  if (before !== NEWEST) await server.olderGate;
  return page;
}

function groupMetadata(args: unknown) {
  const { p_group_id: id } = GroupArgs.parse(args);
  const newest = server.events.find((event) => event.groupId === id);
  return {
    ...sealedMetadata(id, { lastActivityAt: newest?.createdAt }),
    lastEventId: newest?.id ?? 0,
    archivedAt: server.archived.includes(id) ? AT : null,
  };
}

async function openActivity() {
  const opened = render(<ActivityContent />);
  await waitFor(() => expect(useAppStore.getState().reads.activity?.status).toBe("ready"));
  return opened;
}

const moreButton = () => screen.queryByRole("button", { name: "Carregar mais" });

async function tapMore(): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: "Carregar mais" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: /Carregando/ })).not.toBeInTheDocument());
}

async function loadToTheEnd(): Promise<void> {
  for (let taps = 0; moreButton() !== null && taps < 5; taps += 1) await tapMore();
  expect(moreButton()).not.toBeInTheDocument();
}

/** The bill each row opens, top to bottom. */
function listedBills(): (string | null)[] {
  return screen
    .getAllByRole("link")
    .map((link) => link.getAttribute("href"))
    .filter((href) => href?.startsWith("/app/bill/"));
}

/** Newest first, as Atividade lists one day: a group's events together, the group that moved last on top. */
function billsOnServer(groups = [GROUP]): string[] {
  return groups.flatMap((id) =>
    server.events
      .filter(({ groupId: owner, expenseId }) => owner === id && expenseId !== null)
      .map(({ expenseId }) => `/app/bill/${expenseId}`),
  );
}

beforeEach(async () => {
  await resetLedgerRefreshTest();
  vi.spyOn(framerMotion, "useReducedMotion").mockReturnValue(true);
  server = { events: [], facts: [], olderGate: Promise.resolve(), archived: [] };
  vi.mocked(loadLedger).mockImplementation(async (id: string) =>
    ledgerOf(
      id,
      null,
      server.facts.filter((fact) => fact.groupId === id),
    ),
  );
  vi.mocked(loadContentVersions).mockImplementation(async (id, versions) =>
    versions.map(({ expenseId, versionNo }) => ({
      groupId: id,
      expenseId,
      versionNo,
      content: content(`Compra ${Number(expenseId.slice(-12))}`),
    })),
  );
  vi.mocked(rpc).mockImplementation(async (name: unknown, args: unknown): Promise<unknown> =>
    name === "get_ledger_activity" ? readActivityPage(args) : groupMetadata(args),
  );
  useAppStore.setState({ hydrated: true });
});

describe("more events than one page between two reads of Atividade", () => {
  it("keeps every event reachable after a weekend without signal", async () => {
    for (const n of [1, 2, 3, 4, 5]) record({ id: n, n });
    await loadGroup(GROUP);
    const friday = await openActivity();
    expect(listedBills()).toEqual([5, 4, 3, 2, 1].map((n) => `/app/bill/${billId(n)}`));
    friday.unmount();

    weekendAway(6);
    await loadGroup(GROUP);
    await openActivity();
    await loadToTheEnd();

    expect(listedBills()).toHaveLength(74);
    expect(listedBills()).toEqual(billsOnServer());
    expect(
      screen.getByRole("link", { name: /^Compra 6\s*R\$\s42,40\s*Você pagou\s*você adiantou\s*R\$\s21,20$/ }),
    ).toBeInTheDocument();
  });

  it("leaves no gap when an older page was still loading as they arrived", async () => {
    for (let n = 101; n <= 160; n += 1) record({ id: n, n });
    await loadGroup(GROUP);
    await openActivity();
    const older = Promise.withResolvers<void>();
    server.olderGate = older.promise;
    await userEvent.click(screen.getByRole("button", { name: "Carregar mais" }));

    weekendAway(161);
    await act(() => loadGroup(GROUP));
    await waitFor(() => expect(activityReads()).toBe(3));
    await waitFor(() => expect(useAppStore.getState().reads.activity?.status).toBe("ready"));
    await act(async () => older.resolve());
    await waitFor(() => expect(screen.queryByRole("button", { name: /Carregando/ })).not.toBeInTheDocument());
    await loadToTheEnd();

    expect(listedBills()).toHaveLength(129);
    expect(listedBills()).toEqual(billsOnServer());
  });
});

describe("a group joined after Atividade was read", () => {
  async function joinThenLoadToTheEnd(
    theirEvents: number[],
    joinedAt: number,
    kind: "member_joined" | "guest_claimed" = "member_joined",
  ): Promise<void> {
    await loadGroup(GROUP);
    const before = await openActivity();
    await loadToTheEnd();
    before.unmount();
    for (const id of theirEvents) record({ id, n: id, group: FRIENDS });
    joinsFriends(joinedAt, kind);
    await loadGroup(FRIENDS);
    await openActivity();
    await loadToTheEnd();
  }

  it.each(["member_joined", "guest_claimed"] as const)(
    "lists its older events between the ones already listed (%s)",
    async (kind) => {
      for (const id of [10, 20, 30, 40, 50, 60, 70, 80]) record({ id, n: id });

      await joinThenLoadToTheEnd(
        Array.from({ length: 69 }, (_, index) => 11 + index).filter((id) => id % 10 !== 0),
        81,
        kind,
      );

      expect(listedBills()).toHaveLength(71);
      expect(listedBills()).toEqual(billsOnServer([FRIENDS, GROUP]));
    },
  );

  it("lists its older events that are all below the ones already listed", async () => {
    for (let id = 101; id <= 149; id += 1) record({ id, n: id });

    await joinThenLoadToTheEnd(
      Array.from({ length: 30 }, (_, index) => 1 + index),
      151,
    );

    expect(listedBills()).toHaveLength(79);
    expect(listedBills()).toEqual(billsOnServer([FRIENDS, GROUP]));
  });
});

it("does not offer more once everything is loaded, however often Atividade opens", async () => {
  for (let n = 1; n <= 60; n += 1) record({ id: n, n });
  await loadGroup(GROUP);
  const first = await openActivity();
  await loadToTheEnd();
  expect(listedBills()).toHaveLength(60);
  first.unmount();

  await openActivity();

  expect(listedBills()).toHaveLength(60);
  expect(moreButton()).not.toBeInTheDocument();
});

describe("newer events that all belong to an archived group", () => {
  const ids = (first: number, last: number) => Array.from({ length: last - first + 1 }, (_, index) => first + index);

  async function openWith(mine: number[], archived: number[]): Promise<void> {
    for (const id of mine) record({ id, n: id });
    for (const id of archived) record({ id, n: id, group: FRIENDS });
    settleAndArchive(FRIENDS);
    await loadGroup(GROUP);
    await loadGroup(FRIENDS);
    await openActivity();
  }

  it("shows what is below them without a tap, and never says there is nothing", async () => {
    const older = Promise.withResolvers<void>();
    server.olderGate = older.promise;
    await openWith(ids(1, 3), ids(4, 123));

    expect(screen.getByRole("status", { name: "Carregando" })).toBeInTheDocument();
    expect(screen.queryByText("Nenhuma atividade ainda")).not.toBeInTheDocument();

    await act(async () => older.resolve());
    await waitFor(() => expect(listedBills()).toEqual(billsOnServer()));
    expect(moreButton()).not.toBeInTheDocument();
    expect(activityReads()).toBe(3);
  });

  it("offers a retry when the page below them cannot be read", async () => {
    const older = Promise.withResolvers<void>();
    server.olderGate = older.promise;
    await openWith(ids(1, 3), ids(4, 60));
    await act(async () => older.reject(new RequestError("network")));

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(activityReads()).toBe(2);

    server.olderGate = Promise.resolve();
    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await waitFor(() => expect(listedBills()).toEqual(billsOnServer()));
  });

  it("says there is nothing once every event was read and none can be shown", async () => {
    await openWith([], ids(1, 60));

    expect(await screen.findByText("Nenhuma atividade ainda")).toBeInTheDocument();
    expect(activityReads()).toBe(2);
  });

  it("brings the next events that can be shown in one tap on Carregar mais", async () => {
    await openWith([...ids(1, 3), ...ids(121, 130)], ids(4, 120));
    expect(listedBills()).toHaveLength(10);

    await tapMore();

    expect(listedBills()).toEqual(billsOnServer());
    expect(moreButton()).not.toBeInTheDocument();
  });
});
