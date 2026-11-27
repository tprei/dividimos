import { beforeAll, describe, expect, it } from "vitest";
import { formatBRL } from "../src/lib/currency";
import type { ValidationResult } from "../src/lib/expense-money";
import { decodeChatMessage, decodeLedgerConversation } from "../src/lib/ledger/decode";
import { decodeLedgerBootstrap } from "../src/lib/ledger/decode-group-overview";
import { transfersFromBalances } from "../src/lib/ledger/transfers";
import { actorRpcValue } from "../src/test/e2ee-actor-rpc";
import type { BalanceRow, WireIssue } from "../src/types/ledger";
import { botExpense, verifyActors } from "./actors";
import {
  BOT_SPECS,
  ensureTroupe,
  MAX_ACTIVE_BOT_EXPENSES,
  OWNER_HANDLE,
  pruneOldExpenses,
  sweepBotGroups,
  settleBotTransfer,
  type Troupe,
} from "./bots";
import { firstName, note } from "./diary";

let troupe: Troupe;

beforeAll(async () => {
  troupe = await ensureTroupe();
});

function rnd(n: number): number {
  return Math.floor(Math.random() * n);
}

function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    const tmp = result[i];
    result[i] = result[j];
    result[j] = tmp;
  }
  return result;
}

function formatExpenseTitle(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `Rodada das ${pad(now.getHours())}:${pad(now.getMinutes())}`;
}

function bot(botId: string): string {
  return firstName(troupe.bots, botId);
}

function must<T>(result: ValidationResult<T, WireIssue>): T {
  if (!result.ok) {
    throw new Error(`Wire decode failed at ${result.issue.path.join(".") || "<root>"}`);
  }
  return result.value;
}

async function projection() {
  return verifyActors({
    groupId: troupe.groupId, actors: await Promise.all(troupe.bots.map((member) => troupe.actorFor(member.id))),
  });
}

async function addExpense(creator: string, participants: string[], title: string, totalCents: number) {
  const actor = await troupe.actorFor(creator);
  const input = botExpense({ groupId: troupe.groupId, participants, title, totalCents });
  const ack = await actor.createExpense(input);
  return { actor, input, ack };
}

function netOf(rows: BalanceRow[], participantId: string): number {
  const row = rows.find((r) => r.participantId === participantId);
  return row ? row.netCents : 0;
}

describe("bot troupe", () => {
  it("shows the whole troupe in bootstrap", async () => {
    const { client } = await troupe.actorFor(troupe.bots[0].id);
    const { data, error } = await client.rpc("bootstrap_ledger");
    if (error) {
      throw new Error(`bootstrap_ledger failed: ${error.message}`);
    }
    const { me, groups } = must(decodeLedgerBootstrap(data));
    expect(me.handle).toBe("bot_ana");
    expect(me.isBot).toBe(true);

    const groupSnapshot = groups.find((g) => g.group.id === troupe.groupId);
    expect(groupSnapshot).toBeDefined();
    if (!groupSnapshot) {
      throw new Error(`Group ${troupe.groupId} not found in bootstrap`);
    }

    const botMembers = groupSnapshot.members.filter((member) => member.user.isBot);
    expect(botMembers).toHaveLength(BOT_SPECS.length);
    for (const member of botMembers) {
      expect(member.status).toBe("accepted");
    }
    const humans = groupSnapshot.members.length - botMembers.length;
    expect(humans).toBeLessThanOrEqual(1);
    note(
      `All ${botMembers.length} bots showed up in bootstrap, badges on${humans === 1 ? `, with @${OWNER_HANDLE} watching` : ""}`,
    );
  });

  it("creates one to three expenses", async () => {
    const n = 1 + rnd(3);
    for (let i = 0; i < n; i++) {
      const creator = troupe.bots[rnd(troupe.bots.length)];
      const others = troupe.bots.filter((b) => b.id !== creator.id);
      const shuffledOthers = shuffle(others);
      const subsetCount = 1 + rnd(others.length);
      const chosenOthers = shuffledOthers.slice(0, subsetCount);
      const ids = [creator.id, ...chosenOthers.map((b) => b.id)];
      const totalCents = 1000 + rnd(49_001);
      const title = formatExpenseTitle();
      const { ack } = await addExpense(creator.id, ids, title, totalCents);
      expect(ack.versionNo).toBe(1);
      expect((await projection()).expenses).toContainEqual(
        expect.objectContaining({ expenseId: ack.expenseId, lifecycle: "active" }),
      );
      note(
        `${bot(creator.id)} paid ${formatBRL(totalCents)} for "${title}", split ${ids.length} ways`,
      );
    }
  });

  it("rejects a stale edit", async () => {
    const [creator, peer] = troupe.bots;
    const { actor, input, ack } = await addExpense(creator.id, [creator.id, peer.id], formatExpenseTitle(), 2000);
    const edit = {
      groupId: troupe.groupId, expenseId: ack.expenseId, expectedVersionNo: ack.versionNo,
      header: input.header, payload: input.payload,
    };
    const stale = await actor.prepareEdit(edit);
    const applied = await actor.editExpense({ ...edit, header: { ...edit.header, title: `${edit.header.title} (ajustada)` } });
    await expect(stale.send()).rejects.toMatchObject({ code: "stale_version" });
    expect((await projection()).expenses.find((entry) => entry.expenseId === ack.expenseId)?.versionNo)
      .toBe(applied.versionNo);
    note(`${bot(creator.id)} tried to edit "${edit.header.title}" with a stale version, rejected`);
  });

  it("round-trips chat messages", async () => {
    const tag = `oi ${process.env.GITHUB_RUN_ID ?? Date.now()}`;
    const send = async (index: number, suffix: string) => {
      const { client } = await troupe.actorFor(troupe.bots[index].id);
      return actorRpcValue(await client.rpc("send_message", {
        p_client_id: crypto.randomUUID(), p_group_id: troupe.groupId, p_content: `${tag} ${suffix}`,
      }), decodeChatMessage).id;
    };
    const id1 = await send(1, "a");
    const id2 = await send(2, "b");
    const { client } = await troupe.actorFor(troupe.bots[3].id);
    const { data, error } = await client.rpc("get_ledger_conversation", {
      p_group_id: troupe.groupId,
    });
    if (error) {
      throw new Error(`get_ledger_conversation failed: ${error.message}`);
    }
    const conv = must(decodeLedgerConversation(data));
    const msg1 = conv.messages.find((m) => m.id === id1);
    const msg2 = conv.messages.find((m) => m.id === id2);
    expect(msg1).toBeDefined();
    expect(msg2).toBeDefined();
    expect(msg1?.sender?.isBot).toBe(true);
    expect(msg2?.sender?.isBot).toBe(true);
    note(
      `${bot(troupe.bots[1].id)} and ${bot(troupe.bots[2].id)} chatted, ${bot(troupe.bots[3].id)} read both`,
    );
  });

  it("conserves balances and derives consistent transfers", async () => {
    const snap = await projection();
    const sum = snap.balances.reduce((acc, row) => acc + row.netCents, 0);
    expect(sum).toBe(0);
    note(`Balances sum to zero across ${snap.balances.length} participants`);

    const transfers = transfersFromBalances(snap.balances);
    for (const transfer of transfers) {
      expect(transfer.amountCents).toBeGreaterThan(0);
    }

    for (const row of snap.balances) {
      const outgoing = transfers
        .filter((t) => t.fromId === row.participantId)
        .reduce((acc, t) => acc + t.amountCents, 0);
      const incoming = transfers
        .filter((t) => t.toId === row.participantId)
        .reduce((acc, t) => acc + t.amountCents, 0);
      expect(outgoing - incoming).toBe(-row.netCents);
    }
  });

  it("records one settlement", async () => {
    const botIds = new Set(troupe.bots.map((member) => member.id));
    let snap = await projection();
    const botTransfer = () => transfersFromBalances(snap.balances).find((t) =>
      t.fromKind === "user" && botIds.has(t.fromId) && botIds.has(t.toId));
    let transfer = botTransfer();
    if (!transfer) {
      const [creator, debtor] = troupe.bots;
      const totalCents = 2 * (2000 + snap.balances.reduce((sum, row) => sum + Math.abs(row.netCents), 0));
      await addExpense(creator.id, [creator.id, debtor.id], formatExpenseTitle(), totalCents);
      snap = await projection();
      transfer = botTransfer();
    }
    if (!transfer) throw new Error("ambient: no open transfer between bots");
    await settleBotTransfer(troupe, troupe.groupId, transfer, crypto.randomUUID());

    const after = await projection();
    expect(netOf(after.balances, transfer.fromId)).toBe(
      netOf(snap.balances, transfer.fromId) + transfer.amountCents,
    );
    expect(netOf(after.balances, transfer.toId)).toBe(
      netOf(snap.balances, transfer.toId) - transfer.amountCents,
    );
    note(
      `${bot(transfer.fromId)} settled ${formatBRL(transfer.amountCents)} with ${bot(transfer.toId)}`,
    );
  });

  it("keeps the ledger bounded", async () => {
    const deleted = await pruneOldExpenses(troupe);

    const active = (await projection()).expenses.filter((entry) => entry.lifecycle === "active").length;
    expect(active).toBeLessThanOrEqual(MAX_ACTIVE_BOT_EXPENSES);
    note(`Pruned ${deleted} old expense${deleted === 1 ? "" : "s"}, ${active} active`);
  });

  it("keeps history from growing forever", async () => {
    const before = await projection();
    const retired = await sweepBotGroups(troupe);
    expect(await projection()).toEqual(before);
    note(`Retired ${retired} closed bot-only groups; the house group was untouched`);
  });
});
