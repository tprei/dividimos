import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import type { ExpenseFact, SettlementFact } from "@/test/ledger-model";
import type { AppendNewExpenseInput, AppendSettlementInput } from "@/ledger/application/write-inputs";
import type { ExpensePayload } from "@/ledger/domain/expense-record";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  dmArgs,
  equalSplitPayload,
  rpcDecoded,
  withPg,
  type TestUser,
} from "./integration-helpers";

export async function createKeyedGroup(input: {
  owner: TestUser;
  accepted: readonly TestUser[];
  invited?: readonly TestUser[];
  name?: string;
}): Promise<string> {
  const invitees = [...input.accepted, ...(input.invited ?? [])].map(({ id }) => id);
  const args = await createGroupArgs(input.owner, input.name ?? "Viagem", invitees);
  const { client } = await createE2eeActor(input.owner);
  const { groupId } = await rpcDecoded(client, "create_group", args, decodeMutationAck);
  await Promise.all(input.accepted.map((user) => acceptInvitation(user, groupId)));
  return groupId;
}

/** The conversation `opener` starts, or already has, with `peerId`. The peer stays invited until they accept. */
export async function createDm(opener: TestUser, peerId: string): Promise<string> {
  const args = await dmArgs(opener, peerId);
  return (await rpcDecoded(authenticateAs(opener), "get_or_create_dm", args, decodeMutationAck)).groupId;
}

/** Marks a conversation closed the way a departure leaves it, without going through one. */
export async function closeDm(groupId: string): Promise<void> {
  await withPg((db) =>
    db.query("UPDATE public.groups SET dm_closed_at = now() WHERE id = $1 AND kind = 'dm'", [groupId]),
  );
}

export function lunchExpense(groupId: string, userIds: string[]): AppendNewExpenseInput {
  return {
    groupId,
    expenseId: crypto.randomUUID(),
    clientId: crypto.randomUUID(),
    assignmentRoomId: null,
    receiptAccessKey: null,
    header: {
      title: "Almoço",
      occurredOn: "2026-11-26",
      expenseType: "single_amount",
      merchantName: null,
      totalCents: 1600,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    payload: equalSplitPayload(userIds, 1600),
  };
}

export function lunchExpenseWithGuest(input: {
  groupId: string;
  payerId: string;
  guestId: string;
}): AppendNewExpenseInput {
  const expense = lunchExpense(input.groupId, [input.payerId]);
  expense.payload.participants.push({ kind: "guest", guestId: input.guestId, displayName: "Convidada" });
  expense.payload.shares = [800, 800];
  return expense;
}

/** A bill the first participant pays in full; a string names a user, an object a guest. */
export function splitExpense(
  groupId: string,
  participants: readonly (string | { guestId: string; displayName: string })[],
  shares: number[],
): AppendNewExpenseInput {
  const totalCents = shares.reduce((sum, cents) => sum + cents, 0);
  return {
    groupId,
    expenseId: crypto.randomUUID(),
    clientId: crypto.randomUUID(),
    assignmentRoomId: null,
    receiptAccessKey: null,
    header: {
      title: "Almoço",
      occurredOn: "2026-11-26",
      expenseType: "single_amount",
      merchantName: null,
      totalCents,
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      discountCents: 0,
    },
    payload: {
      items: [],
      shares,
      payers: [{ participantIndex: 0, amountCents: totalCents }],
      itemAssignments: null,
      participants: participants.map((participant): ExpensePayload["participants"][number] =>
        typeof participant === "string" ? { kind: "user", userId: participant } : { kind: "guest", ...participant },
      ),
    },
  };
}

export function expenseFact(
  expense: { expenseId: string; clientId: string; payload: ExpensePayload },
  at: Pick<ExpenseFact, "versionNo" | "status"> = { versionNo: 1, status: "active" },
): ExpenseFact {
  const { participants, shares, payers } = expense.payload;
  const paid = new Map(payers.map(({ participantIndex, amountCents }) => [participantIndex, amountCents]));
  return {
    kind: "expense",
    expenseId: expense.expenseId,
    clientId: expense.clientId,
    ...at,
    rows: participants.flatMap((participant, index) =>
      participant.kind === "user"
        ? [{ participantId: participant.userId, shareCents: shares[index], paidCents: paid.get(index) ?? 0 }]
        : [],
    ),
  };
}

export function payment(input: {
  groupId: string;
  fromId: string;
  fromKind?: "user" | "guest";
  toUserId: string;
  amountCents: number;
}): AppendSettlementInput {
  return {
    ...input,
    settlementId: crypto.randomUUID(),
    operationId: crypto.randomUUID(),
    fromKind: input.fromKind ?? "user",
    allowOverpay: false,
  };
}

export function paymentFact(input: AppendSettlementInput): SettlementFact {
  return {
    kind: "settlement",
    settlementId: input.settlementId,
    operationId: input.operationId,
    status: "confirmed",
    fromUserId: input.fromId,
    toUserId: input.toUserId,
    amountCents: input.amountCents,
  };
}

export async function createAcceptedGroupBySql(
  creator: TestUser,
  members: TestUser[],
  name = "Grupo teste",
): Promise<string> {
  const memberIds = [...new Set([creator.id, ...members.map((member) => member.id)])];
  const args = await createGroupArgs(creator, name, memberIds);
  const groupId = args.p_group_id;
  await withPg(async (client) => {
    await client.query("BEGIN");
    try {
      await client.query(
        `INSERT INTO public.groups
           (id, kind, creator_id, current_epoch, profile_ct, profile_epoch, profile_revision, profile_create_digest)
         VALUES ($1, 'group', $2, 1, $3::bytea, 1, 1, extensions.digest($3::bytea, 'sha256'))`,
        [groupId, creator.id, args.p_profile_ct],
      );
      await client.query(
        `INSERT INTO public.group_members (group_id, user_id, status, accepted_at)
         SELECT $1, u, 'accepted', now() FROM unnest($2::uuid[]) AS u`,
        [groupId, memberIds],
      );
      await client.query(
        `INSERT INTO public.group_epochs (group_id, epoch, created_by, commitment, signature, creator_generation)
         VALUES ($1, 1, $2, $3::bytea, $4::bytea, $5)`,
        [groupId, creator.id, args.p_commitment, args.p_signature, args.p_creator_generation],
      );
      const { rows } = await client.query<{ count: number }>(
        "SELECT public.store_keyring_wraps($1, $2, $3::jsonb) AS count",
        [groupId, creator.id, JSON.stringify(args.p_wraps)],
      );
      if (rows[0]?.count !== memberIds.length) throw new Error("Incomplete accepted-group keyring");
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  });
  return groupId;
}
