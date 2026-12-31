import { afterEach, describe, expect, it } from "vitest";
import { fromBase64Url, fromPgBytea } from "@/shared/kernel/bytes";
import { validateAccountBundle } from "@/keys/infrastructure/key-storage";
import { openOwnPix } from "@/settlements/infrastructure/pix-key-format";
import { decodeMyPix } from "@/settlements/infrastructure/pix-key-wire";
import { decodeDirectoryKeyRows } from "@/keys/infrastructure/key-directory-wire";
import { EncryptedSeedLedger } from "../../e2e/encrypted-seed-ledger";
import { SeedHelper, type SeededUser } from "../../e2e/seed-helper";
import { actorRpcValue } from "./e2ee-actor-rpc";
import { acceptInvitation, authenticateAs } from "./integration-helpers";
import { adminClient, isIntegrationTestReady } from "./integration-setup";

const ANA_PIX = { v: 1, type: "email", key: "ana.cifra@example.com" } as const;
const helpers: SeedHelper[] = [];

function encryptedSeed(): SeedHelper {
  if (adminClient === null) throw new Error("Integration tests need the service client");
  const seed = new SeedHelper(adminClient);
  helpers.push(seed);
  return seed;
}

function peerLedger(users: readonly SeededUser[]): EncryptedSeedLedger {
  const clients = new Map(users.map((user) => [user.id, authenticateAs(user)]));
  return new EncryptedSeedLedger((userId) => {
    const client = clients.get(userId);
    if (!client) throw new Error(`No session for ${userId}`);
    return client;
  });
}

afterEach(async () => {
  await Promise.all(helpers.splice(0).map((seed) => seed.cleanup()));
});

describe.skipIf(!isIntegrationTestReady)("encrypted synthetic seeding", () => {
  it("returns each actor's own stable bundle and seals its Pix vault", async () => {
    const seed = encryptedSeed();
    const [ana, novato] = await Promise.all([
      seed.createUser({ name: "Ana Cifra", pixKey: ANA_PIX.key }),
      seed.createUser({ onboarded: false }),
    ]);
    expect(novato.accountKeys).toBeNull();
    if (ana.accountKeys === null) throw new Error("Ana has no account keys");

    const account = await validateAccountBundle(fromBase64Url(ana.accountKeys.bundle));
    const client = authenticateAs(ana);
    const directory = actorRpcValue(
      await client.rpc("get_account_keys", { p_user_ids: [ana.id] }),
      decodeDirectoryKeyRows,
    );
    expect(directory).toHaveLength(1);
    expect(directory[0]).toMatchObject({ userId: ana.id, generation: ana.accountKeys.generation, supersededAt: null });
    expect(fromPgBytea(directory[0].identityPublicKey)).toEqual(account.identityPublicRaw);
    expect(fromPgBytea(directory[0].encryptionPublicKey)).toEqual(account.encryptionPublicRaw);

    const { ct } = actorRpcValue(await client.rpc("get_my_pix"), decodeMyPix);
    if (ct === null) throw new Error("Ana has no sealed Pix key");
    expect(await openOwnPix(account, fromPgBytea(ct))).toEqual(ANA_PIX);
    expect(JSON.stringify(ana)).not.toContain(ANA_PIX.key);
    expect(await peerLedger([ana]).register(ana.id)).toEqual(ana.accountKeys);
  });

  it("keys groups and credentials, then settles seeded money through agreeing actors", async () => {
    const seed = encryptedSeed();
    const users = await Promise.all([
      seed.createUser({ name: "Ana Grupo", pixKey: ANA_PIX.key }),
      seed.createUser({ name: "Bia Grupo" }),
      seed.createUser({ name: "Caio Convite" }),
      seed.createUser({ name: "Duda Link" }),
      seed.createUser({ name: "Eva Convidada" }),
    ]);
    const [ana, bia, caio, duda, eva] = users;
    const peers = peerLedger(users);
    const group = await seed.createGroup(ana.id, [bia.id], "Grupo cifrado");
    const biaPeer = await peers.open(bia.id);
    expect(await biaPeer.groupPix(group.id, ana.id)).toEqual(ANA_PIX);
    expect(await biaPeer.groupPix(group.id, bia.id)).toBeNull();

    await seed.inviteMember(ana.id, group.id, caio.id);
    await acceptInvitation(caio, group.id);
    const link = await seed.createInviteLink(ana.id, group.id);
    await (await peers.open(duda.id)).joinByLink({ token: link.token, linkKey: link.linkKey });

    const members = [ana.id, bia.id, caio.id, duda.id];
    const { expense, settlements } = await seed.createExpenseWithSettlements(group.id, ana.id, members, {
      title: "Pizza cifrada",
      totalCents: 10_000,
    });
    expect(settlements.map(({ fromUserId, toUserId, amountCents }) => ({ fromUserId, toUserId, amountCents }))).toEqual(
      expect.arrayContaining(
        [bia.id, caio.id, duda.id].map((id) => ({
          fromUserId: id,
          toUserId: ana.id,
          amountCents: 2500,
        })),
      ),
    );
    expect(settlements).toHaveLength(3);
    expect(await seed.getBalances(duda.id, group.id)).toEqual([]);

    const detail = await seed.getExpense(caio.id, expense.id);
    expect(detail.current).toMatchObject({ title: "Pizza cifrada", totalCents: 10_000 });
    expect(detail.participants.map(({ user, shareCents, paidCents }) => [user?.id, shareCents, paidCents])).toEqual(
      members.map((id) => [id, 2500, id === ana.id ? 10_000 : 0]),
    );

    await seed.editExpense(ana.id, {
      groupId: group.id,
      expenseId: expense.id,
      expectedVersionNo: 1,
      header: { ...detail.current, title: "Pizza grande" },
      payload: detail.current.payload,
    });
    await expect(
      seed.editExpense(bia.id, {
        groupId: group.id,
        expenseId: expense.id,
        expectedVersionNo: 1,
        header: detail.current,
        payload: detail.current.payload,
      }),
    ).rejects.toMatchObject({ code: "stale_version" });
    expect((await seed.getExpense(bia.id, expense.id)).current).toMatchObject({ title: "Pizza grande", versionNo: 2 });

    const withGuest = await seed.createExpense(group.id, ana.id, [ana.id], {
      title: "Pastel com convidada",
      totalCents: 4000,
      participants: [
        { kind: "user", userId: ana.id },
        { kind: "guest", guestId: null, displayName: "Eva" },
      ],
      shares: [2000, 2000],
      payers: [{ participantIndex: 0, amountCents: 4000 }],
    });
    const guestId = (await seed.getExpense(ana.id, withGuest.id)).participants.find(
      ({ guest }) => guest?.displayName === "Eva",
    )?.guest?.id;
    if (!guestId) throw new Error("The seeded expense has no guest");
    const claim = await seed.createGuestClaimToken(ana.id, group.id, guestId);
    await (await peers.open(eva.id)).claimGuest(claim);
    const claimed = await seed.getExpense(eva.id, withGuest.id);
    expect(claimed.participants.map(({ user, guest }) => [user?.id, guest])).toEqual([
      [ana.id, null],
      [eva.id, null],
    ]);
  });

  it("records and voids a DM payment through the payer and payee actors", async () => {
    const seed = encryptedSeed();
    const [ana, bia] = await Promise.all([
      seed.createUser({ name: "Ana DM" }),
      seed.createUser({ name: "Bia DM", pixKey: "bia.dm@example.com" }),
    ]);
    const dm = await seed.createDmGroup(ana, bia);
    expect(await (await peerLedger([ana]).open(ana.id)).groupPix(dm.id, bia.id)).toEqual({
      v: 1,
      type: "email",
      key: "bia.dm@example.com",
    });
    await seed.createExpense(dm.id, bia.id, [ana.id, bia.id], { title: "Almoço", totalCents: 5000 });
    const owed = [
      { kind: "user", participantId: ana.id, netCents: -2500 },
      { kind: "user", participantId: bia.id, netCents: 2500 },
    ];
    expect(await seed.getBalances(ana.id, dm.id)).toEqual(expect.arrayContaining(owed));

    const settlementId = crypto.randomUUID();
    const ack = await seed.recordPayment(ana.id, {
      groupId: dm.id,
      settlementId,
      operationId: settlementId,
      fromKind: "user",
      fromId: ana.id,
      toUserId: bia.id,
      amountCents: 2500,
      allowOverpay: false,
    });
    expect(ack.settlementId).toBe(settlementId);
    expect(await seed.getBalances(bia.id, dm.id)).toEqual([]);

    await seed.voidPayment(bia.id, { groupId: dm.id, settlementId });
    expect(await seed.getSettlement(ana.id, dm.id, settlementId)).toEqual({
      id: settlementId,
      fromKind: "user",
      fromId: ana.id,
      toUserId: bia.id,
      amountCents: 2500,
      voided: true,
    });
    const restored = await seed.getBalances(ana.id, dm.id);
    expect(restored).toHaveLength(2);
    expect(restored).toEqual(expect.arrayContaining(owed));
  });
});
