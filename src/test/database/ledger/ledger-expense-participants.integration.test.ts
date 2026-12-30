import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromBase64Url } from "@/shared/kernel/bytes";
import { openInviteKeyring } from "@/keys/infrastructure/invite-keyring";
import { validateAccountBundle } from "@/keys/infrastructure/key-storage";
import { expenseVersionHash, openExpenseMoney, sealExpenseVersion } from "@/ledger/infrastructure/fact-envelope";
import type { ContentV1, MoneyV1 } from "@/ledger/domain/facts";
import {
  type AppendVersionResult,
  setupLedgerFactUsers,
  sortedIds,
  versionArgs,
} from "@/test/rpc-ledger-facts-test-support";
import { expenseVersionArgs } from "@/ledger/infrastructure/append-wire";
import { createAcceptedGroupBySql, createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import {
  acceptInvitation,
  createE2eeActor,
  createTestUsers,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { rpcOk } from "@/test/e2ee-rpc-test-support";
import { isIntegrationTestReady } from "@/test/integration-setup";

describe.skipIf(!isIntegrationTestReady)("encrypted ledger fact RPCs", () => {
  let alice: TestUser;
  let bruno: TestUser;
  let carla: TestUser;
  let dora: TestUser;
  let aliceClient: SupabaseClient;
  let carlaClient: SupabaseClient;

  beforeAll(async () => {
    const users = await setupLedgerFactUsers();
    ({ alice, bruno, carla, dora, aliceClient, carlaClient } = users);
  });

  describe("append_expense_version", () => {
    it("rejects participants outside the group membership", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, { participants: sortedIds([alice.id, dora.id]) }),
            ),
          ),
        ),
      ).resolves.toBe("participant_not_member");
    });

    it("blocks newly added participants through the contact guard", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      await withPg(async (db) => {
        await db.query(
          "insert into public.group_members (group_id, user_id, status, accepted_at) values ($1, $2, 'accepted', now())",
          [groupId, carla.id],
        );
      });
      await rpcOk(carlaClient, "block_user", { p_user_id: alice.id });

      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      await expect(
        expectRpcError(
          Promise.resolve(
            aliceClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 2,
                expected: 1,
                participants: sortedIds([alice.id, bruno.id, carla.id]),
              }),
            ),
          ),
        ),
      ).resolves.toBe("member_excluded");

      await rpcOk(carlaClient, "unblock_user", { p_user_id: alice.id });
    });

    it("denies editors who are neither creator nor a recorded participant", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      await withPg(async (db) => {
        await db.query(
          "insert into public.group_members (group_id, user_id, status, accepted_at) values ($1, $2, 'accepted', now())",
          [groupId, carla.id],
        );
      });

      const created = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants: sortedIds([alice.id, bruno.id]) }),
      );

      await expect(
        expectRpcError(
          Promise.resolve(
            carlaClient.rpc(
              "append_expense_version",
              versionArgs(groupId, {
                expenseId: created.expenseId,
                versionNo: 2,
                expected: 1,
                participants: sortedIds([alice.id, bruno.id]),
              }),
            ),
          ),
        ),
      ).resolves.toBe("not_expense_party");
    });

    it("acks a valid historical editor's repair after a forged head drops them", async () => {
      const users = await createTestUsers(2);
      const groupId = await createAcceptedGroupBySql(users[0], [users[1]]);
      const [creator, editor] = await Promise.all(
        users.map(async (user) => {
          const actor = await createE2eeActor(user);
          const account = await validateAccountBundle(fromBase64Url(actor.bundle().bundle));
          return { actor, account };
        }),
      );
      const { linkKey, sealed } = await creator.actor.sealLinkKeyring(groupId);
      const [epoch] = await openInviteKeyring(groupId, fromBase64Url(linkKey), sealed);
      const epochKey = await importAeadKey(epoch.key);
      const participantUserIds = sortedIds(users.map((user) => user.id));
      const expenseId = randomUUID();
      const money: MoneyV1 = {
        v: 1,
        expenseType: "single_amount",
        totalCents: 100,
        assignmentRoomId: null,
        shares: [50, 50],
        participants: participantUserIds.map((userId) => ({ kind: "user", userId })),
        payers: [{ participantIndex: participantUserIds.indexOf(creator.actor.userId), amountCents: 100 }],
      };
      const content: ContentV1 = {
        v: 1,
        title: "Café",
        merchantName: null,
        occurredOn: "2026-11-26",
        serviceFeeBasisPoints: 0,
        fixedFeeCents: 0,
        items: [],
        itemAssignments: null,
        splitMethod: null,
      };
      const seal = (input: {
        versionNo: number;
        author: typeof creator;
        prevHash: Uint8Array;
        participantUserIds: string[];
      }) =>
        sealExpenseVersion({
          metadata: {
            kind: "expense_version",
            seq: 0,
            groupId,
            expenseId,
            lifecycle: "active",
            versionNo: input.versionNo,
            authorId: input.author.actor.userId,
            authorGeneration: input.author.account.generation,
            epoch: epoch.epoch,
            schemaVersion: 1,
            participantUserIds: input.participantUserIds,
            guestIds: [],
            createdAt: new Date().toISOString(),
          },
          epochKey,
          signingKey: input.author.account.signingKey,
          money,
          content,
          prevHash: input.prevHash,
        });

      const initial = await seal({ versionNo: 1, author: creator, prevHash: new Uint8Array(32), participantUserIds });
      await rpcOk(
        creator.actor.client,
        "append_expense_version",
        expenseVersionArgs(initial, { clientId: randomUUID() }),
      );
      const forged = await seal({
        versionNo: 2,
        author: creator,
        prevHash: initial.versionHash,
        participantUserIds: [creator.actor.userId],
      });
      forged.signature[0] ^= 1;
      forged.versionHash = await expenseVersionHash(forged);
      const forgedAck = await rpcOk<AppendVersionResult>(
        creator.actor.client,
        "append_expense_version",
        expenseVersionArgs(forged, { expectedVersionNo: 1 }),
      );
      expect((await openExpenseMoney(forged, epochKey, creator.account.identityPublicRaw)).signatureValid).toBe(false);

      const repair = await seal({ versionNo: 3, author: editor, prevHash: forged.versionHash, participantUserIds });
      const ack = await rpcOk<AppendVersionResult>(
        editor.actor.client,
        "append_expense_version",
        expenseVersionArgs(repair, { expectedVersionNo: 2 }),
      );
      expect(ack).toMatchObject({ expenseId, versionNo: 3, ledgerVersion: forgedAck.ledgerVersion + 1 });
      expect(ack.eventId).not.toBeNull();
      expect(await openExpenseMoney(repair, epochKey, editor.account.identityPublicRaw)).toMatchObject({
        signatureValid: true,
        money,
      });
    });

    it("can carry a departed participant but cannot re-add them after removal", async () => {
      const groupId = await createAcceptedGroupBySql(alice, [bruno]);
      const participants = sortedIds([alice.id, bruno.id]);
      const { expenseId } = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants }),
      );
      await withPg(async (db) => {
        await db.query("delete from public.group_members where group_id = $1 and user_id = $2", [groupId, bruno.id]);
      });
      await rpcOk(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, versionNo: 2, expected: 1, participants }),
      );
      await rpcOk(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, versionNo: 3, expected: 2, participants: [alice.id] }),
      );
      const reAdd = versionArgs(groupId, { expenseId, versionNo: 4, expected: 3, participants });
      await expect(expectRpcError(Promise.resolve(aliceClient.rpc("append_expense_version", reAdd)))).resolves.toBe(
        "participant_not_member",
      );
    });

    it("requires even retained invitees to accept before restoring", async () => {
      const groupId = await createKeyedGroup({ owner: alice, accepted: [], invited: [bruno], name: "Restauro" });
      const participants = sortedIds([alice.id, bruno.id]);
      const { expenseId } = await rpcOk<AppendVersionResult>(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { participants }),
      );
      await rpcOk(
        aliceClient,
        "append_expense_version",
        versionArgs(groupId, { expenseId, versionNo: 2, expected: 1, participants, lifecycle: "deleted" }),
      );
      const args = versionArgs(groupId, { expenseId, versionNo: 3, expected: 2, participants });
      await expect(expectRpcError(Promise.resolve(aliceClient.rpc("append_expense_version", args)))).resolves.toBe(
        "participant_not_member",
      );
      await acceptInvitation(bruno, groupId);
      const restored = await rpcOk<AppendVersionResult>(aliceClient, "append_expense_version", args);
      expect(restored.versionNo).toBe(3);
    });
  });
});
