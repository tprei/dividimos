import { beforeAll, describe, expect, it } from "vitest";
import * as z from "zod/mini";
import { formatBRL } from "../src/shared/kernel/cents";
import type { ValidationResult } from "../src/shared/kernel/result";
import { decodeSealedChatRow } from "../src/groups/infrastructure/message-wire";
import { decodeSealedLedgerBootstrap } from "../src/groups/infrastructure/group-metadata-wire";
import { decodeSealedLedgerConversation } from "../src/conversations/infrastructure/conversation-wire";
import { transfersFromBalances } from "../src/ledger/domain/transfers";
import { conversationArgs, conversationRpc } from "../src/test/chat-fixture";
import { openActorChat } from "../src/test/e2ee-actor-chat";
import { actorRpcValue } from "../src/test/e2ee-actor-rpc";
import type { BalanceRow } from "../src/ledger/domain/balances";
import { WireString, type WireIssue } from "../src/shared/kernel/wire";
import { botExpense, verifyActors } from "./actors";
import {
  BOT_SPECS,
  ensureTroupe,
  MAX_ACTIVE_BOT_EXPENSES,
  MAX_BOT_CHAT_MESSAGES,
  OWNER_HANDLE,
  pruneOldExpenses,
  sweepBotChat,
  sweepBotGroups,
  settleBotTransfer,
  type Troupe,
} from "./bots";
import { firstName, note } from "./diary";

const LedgerPage = z.object({ facts: z.array(z.unknown()) });
const Portfolio = z.object({
  groups: z.array(z.object({ groupId: WireString, ledger: z.nullable(LedgerPage) })),
});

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
    const { data, error } = await client.rpc("bootstrap_ledger", { p_chat_version: 1 });
    if (error) {
      throw new Error(`bootstrap_ledger failed: ${error.message}`);
    }
    const { me, groups } = must(decodeSealedLedgerBootstrap(data));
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
    const chatAs = async (index: number) => {
      const actor = await troupe.actorFor(troupe.bots[index].id);
      const chat = await openActorChat(
        { userId: actor.userId, client: actor.client, seed: troupe.env.botKeySeed },
        new Map(),
      );
      return { actor, chat };
    };
    const send = async (index: number, suffix: string) => {
      const { actor, chat } = await chatAs(index);
      const { args } = await chat.seal({ groupId: troupe.groupId, text: `${tag} ${suffix}` });
      return actorRpcValue(await actor.client.rpc("send_message", args), decodeSealedChatRow).id;
    };
    const id1 = await send(1, "a");
    const id2 = await send(2, "b");
    const reader = await chatAs(3);
    const page = actorRpcValue(
      await conversationRpc(reader.actor.client, conversationArgs(troupe.groupId)),
      decodeSealedLedgerConversation,
    );
    const mine = page.messages.filter((row) => row.id === id1 || row.id === id2);
    const opened = await Promise.all(mine.map((row) => reader.chat.open(row)));
    const msg1 = opened.find((m) => m.id === id1);
    const msg2 = opened.find((m) => m.id === id2);
    expect(msg1).toBeDefined();
    expect(msg2).toBeDefined();
    expect(msg1?.content).toBe(`${tag} a`);
    expect(msg2?.content).toBe(`${tag} b`);
    expect(msg1?.sender?.isBot).toBe(true);
    expect(msg2?.sender?.isBot).toBe(true);
    expect(opened.map((m) => m.id)).toEqual([id2, id1]);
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
    const payer = await troupe.actorFor(transfer.fromId);
    const { lastSeq: afterSeq } = await payer.sync(troupe.groupId);
    const settlementId = crypto.randomUUID();
    await settleBotTransfer(troupe, troupe.groupId, transfer, settlementId);

    const after = await projection();
    expect(netOf(after.balances, transfer.fromId)).toBe(
      netOf(snap.balances, transfer.fromId) + transfer.amountCents,
    );
    expect(netOf(after.balances, transfer.toId)).toBe(
      netOf(snap.balances, transfer.toId) - transfer.amountCents,
    );

    const recorded = expect.objectContaining({ kind: "settlement", settlementId, bill: null });
    const allGroups = await payer.client.rpc("get_ledger_portfolio_since", {
      p_known: [{ groupId: troupe.groupId, afterSeq, digest: null }],
      p_fact_limit: 100, p_chat_version: 1, p_fact_version: 2,
    });
    expect(allGroups.error).toBeNull();
    const house = Portfolio.parse(allGroups.data).groups.find(({ groupId }) => groupId === troupe.groupId);
    expect(house?.ledger?.facts).toContainEqual(recorded);

    const oneGroup = await payer.client.rpc("get_ledger_since", {
      p_group_id: troupe.groupId, p_after_seq: afterSeq, p_limit: 500, p_fact_version: 2,
    });
    expect(oneGroup.error).toBeNull();
    expect(LedgerPage.parse(oneGroup.data).facts).toContainEqual(recorded);
    note(
      `${bot(transfer.fromId)} settled ${formatBRL(transfer.amountCents)} with ${bot(transfer.toId)}`,
    );
  });

  it("keeps active expenses bounded", async () => {
    const deleted = await pruneOldExpenses(troupe);

    const active = (await projection()).expenses.filter((entry) => entry.lifecycle === "active").length;
    expect(active).toBeLessThanOrEqual(MAX_ACTIVE_BOT_EXPENSES);
    note(`Pruned ${deleted} old expense${deleted === 1 ? "" : "s"}, ${active} active`);
  });

  it("bounds bot-authored house chat without changing the ledger", async () => {
    const before = await projection();
    const trimmed = await sweepBotChat(troupe);
    const { count, error } = await troupe.admin.from("chat_messages").select("id", { count: "exact", head: true })
      .eq("group_id", troupe.groupId).in("sender_id", troupe.bots.map((member) => member.id));
    if (error) throw new Error(`ambient: count bot-authored house chat failed: ${error.message}`);
    if (count === null) throw new Error("ambient: missing bot-authored house chat count");
    expect(count).toBeLessThanOrEqual(MAX_BOT_CHAT_MESSAGES);
    expect(await projection()).toEqual(before);
    note(`Trimmed ${trimmed} old bot chat messages; ${count} remain in the house`);
  });

  it("retires eligible closed bot groups without changing the house ledger", async () => {
    const before = await projection();
    const retired = await sweepBotGroups(troupe);
    expect(await projection()).toEqual(before);
    note(`Retired ${retired} closed bot-only groups; the house ledger was untouched`);
  });
});
