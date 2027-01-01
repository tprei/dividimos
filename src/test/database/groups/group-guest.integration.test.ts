import { describe, expect, it } from "vitest";
import { createE2eeActor, createTestUsers, expectRpcError } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";
import type { AppendNewExpenseInput } from "@/ledger/application/write-inputs";
import type { E2eeActor } from "@/test/e2ee-actor";
import { expectActorsAgree } from "@/test/e2ee-actor-assertions";
import { changedAtSeqOf, prepareActorClaim } from "@/test/e2ee-actor-claim";
import { createKeyedGroup, payment, splitExpense } from "@/test/e2ee-actor-fixtures";
import { assertLedgerInvariants } from "@/test/ledger-invariants";

type Guest = { guestId: string; displayName: string };

const newGuest = (displayName = "Convidada"): Guest => ({ guestId: crypto.randomUUID(), displayName });

async function linkFor(issuer: E2eeActor, groupId: string, { guestId, displayName }: Guest, versionNo = 1) {
  const preview = { displayName, expenseTitle: "Almoço", shareCents: 400 };
  return (await prepareActorClaim(issuer, { groupId, guestId, versionNo, epoch: 1, preview })).send();
}

/** Ana paid a breakfast with the guest, and Bruno a boat ride with Ana and the guest. Carla has an account elsewhere. */
async function trip() {
  const [ana, bruno, carla] = await createTestUsers(3);
  const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
  const [host, friend, claimant] = await Promise.all([ana, bruno, carla].map(createE2eeActor));
  const guest = newGuest();
  const breakfast = splitExpense(groupId, [ana.id, guest], [500, 500]);
  const boat = splitExpense(groupId, [bruno.id, ana.id, guest], [400, 400, 400]);
  await host.createExpense(breakfast);
  await friend.createExpense(boat);
  return { ana, bruno, carla, groupId, host, friend, claimant, guest, breakfast, boat };
}

const changed = (
  bill: AppendNewExpenseInput,
  participants: Parameters<typeof splitExpense>[1],
  shares: number[],
  expectedVersionNo = 1,
) => ({
  ...splitExpense(bill.groupId, participants, shares),
  expenseId: bill.expenseId,
  expectedVersionNo,
});

async function versionsOf(actor: E2eeActor, { groupId, expenseId }: AppendNewExpenseInput) {
  return (await actor.sync(groupId)).expenses.get(expenseId)?.versions.map(({ reason }) => reason);
}

describe.skipIf(!isIntegrationTestReady)("a guest of the group", () => {
  it("adds up on every bill and pays for all of them, and only an older app leaves them owed", async () => {
    const { ana, bruno, groupId, host, friend, guest, boat } = await trip();
    expect((await expectActorsAgree([host, friend], groupId)).balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 100 },
        { kind: "user", participantId: bruno.id, netCents: 800 },
        { kind: "guest", participantId: guest.guestId, netCents: -900 },
      ]),
    );

    const received = payment({
      groupId,
      fromKind: "guest",
      fromId: guest.guestId,
      toUserId: bruno.id,
      amountCents: 800,
    });
    await friend.recordSettlement(received);
    const lowered = changed(boat, [bruno.id, ana.id, guest], [600, 400, 200]);
    await expect(friend.editExpense(lowered)).rejects.toMatchObject({ code: "guest_would_be_owed" });
    await (await friend.prepareEdit(lowered)).send();
    expect(await versionsOf(host, boat)).toEqual([null, null]);
    expect(host.projection(groupId).balances).toContainEqual({
      kind: "guest",
      participantId: guest.guestId,
      netCents: 100,
    });

    await friend.voidSettlement(received);
    await friend.editExpense({ ...lowered, expectedVersionNo: 2 });
    await assertLedgerInvariants([host, friend], groupId);
    expect(host.projection(groupId).balances).toContainEqual({
      kind: "guest",
      participantId: guest.guestId,
      netCents: -700,
    });
  });

  it("can pay and be claimed after the bill that first listed them is deleted, and only while some bill does", async () => {
    const { bruno, carla, groupId, host, friend, claimant, guest, breakfast, boat } = await trip();
    await host.deleteExpense(breakfast);
    const receipt = (amountCents: number) =>
      payment({ groupId, fromKind: "guest", fromId: guest.guestId, toUserId: bruno.id, amountCents });
    const paid = receipt(100);
    await friend.recordSettlement(paid);
    const link = await linkFor(friend, groupId, guest);

    await friend.voidSettlement(paid);
    await friend.deleteExpense(boat);
    expect(
      await expectRpcError(friend.client.rpc("append_settlement", (await friend.prepareSettlement(receipt(100))).args)),
    ).toBe("guest_not_receivable");
    expect(await expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", { p_token: link.token }))).toBe(
      "invalid_token",
    );

    await friend.restoreExpense(boat);
    await claimant.claimGuest(await linkFor(friend, groupId, guest, 3));
    expect((await claimant.sync(groupId)).guestClaims.get(guest.guestId)).toBe(carla.id);
  });

  it("is taken whole by one claim, and whoever claimed them handles the old bills like any member", async () => {
    const { ana, bruno, carla, groupId, host, friend, claimant, guest, breakfast, boat } = await trip();
    await claimant.claimGuest(await linkFor(host, groupId, guest));
    expect((await expectActorsAgree([host, friend, claimant], groupId)).balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 100 },
        { kind: "user", participantId: bruno.id, netCents: 800 },
        { kind: "user", participantId: carla.id, netCents: -900 },
      ]),
    );

    await claimant.deleteExpense(boat);
    await claimant.restoreExpense(boat);
    await claimant.editExpense(changed(breakfast, [carla.id, ana.id], [500, 500]));
    expect(await versionsOf(host, boat)).toEqual([null, null, null]);
    expect(await versionsOf(host, breakfast)).toEqual([null, null]);
    await assertLedgerInvariants([host, friend, claimant], groupId);
    expect(host.projection(groupId).balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: -900 },
        { kind: "user", participantId: carla.id, netCents: 100 },
      ]),
    );
  });

  it("stays only on bills that already listed them once claimed, and never beside their own account", async () => {
    const { ana, carla, groupId, host, claimant, guest, breakfast } = await trip();
    const link = await linkFor(host, groupId, guest);
    const dinner = splitExpense(groupId, [ana.id, guest], [300, 300]);
    const madeBefore = await host.prepareExpense(dinner);
    await claimant.claimGuest(link);

    expect(await expectRpcError(host.client.rpc("append_expense_version", madeBefore.args))).toBe("guest_claimed");
    await host.editExpense(changed(breakfast, [ana.id, guest], [700, 300]));
    const twice = await host.prepareEdit(changed(breakfast, [ana.id, carla.id, guest], [400, 300, 300], 2));
    expect(await expectRpcError(host.client.rpc("append_expense_version", twice.args))).toBe("duplicate_participant");
    await host.createExpense(splitExpense(groupId, [ana.id, carla.id], [300, 300]));
    await assertLedgerInvariants([host, claimant], groupId);
  });

  it("does not return to a bill they had left when somebody claims them first, and that bill stays as it was", async () => {
    const { ana, bruno, groupId, host, friend, claimant, guest, boat } = await trip();
    await friend.editExpense(changed(boat, [bruno.id, ana.id], [600, 600]));
    const link = await linkFor(host, groupId, guest);
    const back = await friend.prepareEdit(changed(boat, [bruno.id, ana.id, guest], [400, 400, 400], 2));
    await claimant.claimGuest(link);

    expect(await expectRpcError(friend.client.rpc("append_expense_version", back.args))).toBe("guest_claimed");
    expect(await versionsOf(host, boat)).toEqual([null, null]);
    await friend.editExpense(changed(boat, [bruno.id, ana.id], [700, 500], 2));
    await assertLedgerInvariants([host, friend, claimant], groupId);
  });

  it("does not keep a deleted bill away when somebody else on it claimed them through another bill", async () => {
    const { ana, bruno, groupId, host, friend, guest, boat } = await trip();
    await friend.deleteExpense(boat);
    await friend.claimGuest(await linkFor(host, groupId, guest));

    await friend.restoreExpense(boat);
    expect((await expectActorsAgree([host, friend], groupId)).balances).toEqual(
      expect.arrayContaining([
        { kind: "user", participantId: ana.id, netCents: 100 },
        { kind: "user", participantId: bruno.id, netCents: -100 },
      ]),
    );
    const merged = changed(boat, [bruno.id, ana.id], [800, 400], 3);
    const twice = await friend.prepareEdit(changed(boat, [bruno.id, ana.id, guest], [500, 400, 300], 3));
    expect(await expectRpcError(friend.client.rpc("append_expense_version", twice.args))).toBe("duplicate_participant");
    await friend.editExpense(merged);
    expect(await versionsOf(host, boat)).toEqual([null, null, null, null]);
    expect((await expectActorsAgree([host, friend], groupId)).balances).toEqual(
      expect.arrayContaining([{ kind: "user", participantId: bruno.id, netCents: -100 }]),
    );
  });

  it("asks whoever claimed them to be back in the group before a deleted bill of theirs returns", async () => {
    const { groupId, host, friend, claimant, guest, breakfast, boat } = await trip();
    await friend.deleteExpense(boat);
    await claimant.claimGuest(await linkFor(host, groupId, guest));
    await claimant.recordSettlement(
      payment({ groupId, fromId: claimant.userId, toUserId: host.userId, amountCents: 500 }),
    );
    expect((await claimant.client.rpc("leave_group", { p_group_id: groupId })).error).toBeNull();
    await host.rotate(groupId);

    const restore = await friend.prepareRestore(boat);
    expect(await expectRpcError(friend.client.rpc("append_expense_version", restore.args))).toBe(
      "participant_not_member",
    );
    await host.editExpense(changed(breakfast, [host.userId, claimant.userId], [500, 500]));
    expect(await versionsOf(friend, breakfast)).toEqual([null, null]);
  });

  it("cannot be claimed by somebody on any of their bills, by account or through another guest", async () => {
    const { ana, bruno, groupId, host, friend, claimant, guest } = await trip();
    const other = newGuest("Outra");
    await host.createExpense(splitExpense(groupId, [ana.id, other, guest], [200, 200, 200]));
    const link = await linkFor(host, groupId, guest);
    await expect(friend.claimGuest(link)).rejects.toMatchObject({ code: "already_participant" });
    await claimant.claimGuest(link);

    const secondLink = await linkFor(host, groupId, other);
    const args = { p_token: secondLink.token, p_shown_at_seq: await changedAtSeqOf(claimant.client, secondLink.token) };
    expect(await expectRpcError(claimant.client.rpc("redeem_ledger_guest_claim", args))).toBe("already_participant");
    await friend.claimGuest(secondLink);
    await assertLedgerInvariants([host, friend, claimant], groupId);
    expect(friend.projection(groupId).balances.some(({ kind }) => kind === "guest")).toBe(false);
    expect((await friend.sync(groupId)).guestClaims.get(other.guestId)).toBe(bruno.id);
  });

  it("can be claimed together with another guest of the same name, and both debts become one person's", async () => {
    const { ana, bruno, carla, groupId, host, friend, claimant, guest } = await trip();
    const again = newGuest();
    await host.createExpense(splitExpense(groupId, [ana.id, again], [300, 300]));
    const secondLink = await linkFor(host, groupId, again);

    await claimant.claimGuest(await linkFor(host, groupId, guest));
    await claimant.claimGuest(secondLink);

    expect((await expectActorsAgree([host, friend, claimant], groupId)).balances).toEqual(
      [
        { kind: "user", participantId: ana.id, netCents: 400 },
        { kind: "user", participantId: bruno.id, netCents: 800 },
        { kind: "user", participantId: carla.id, netCents: -1_200 },
      ].toSorted((a, b) => a.participantId.localeCompare(b.participantId)),
    );
    await assertLedgerInvariants([host, friend, claimant], groupId);
  });

  it("cannot be claimed by somebody that the author of any of their bills blocked", async () => {
    const { carla, groupId, host, friend, claimant, guest } = await trip();
    const link = await linkFor(host, groupId, guest);
    expect((await friend.client.rpc("block_user", { p_user_id: carla.id })).error).toBeNull();
    await expect(claimant.claimGuest(link)).rejects.toMatchObject({ code: "member_excluded" });
    expect((await host.sync(groupId)).guestClaims.size).toBe(0);
  });

  it("leaves no bill behind when somebody adds the guest to a new one during the claim", async () => {
    const { ana, groupId, host, friend, claimant, guest } = await trip();
    const link = await linkFor(host, groupId, guest);
    const dinner = await host.prepareExpense(splitExpense(groupId, [ana.id, guest], [300, 300]));
    const [claim, bill] = await Promise.allSettled([claimant.claimGuest(link), dinner.send()]);

    if (claim.status === "rejected") throw claim.reason;
    if (bill.status === "rejected") expect(bill.reason).toMatchObject({ code: "guest_claimed" });
    await assertLedgerInvariants([host, friend, claimant], groupId);
    expect(host.projection(groupId).balances.some(({ kind }) => kind === "guest")).toBe(false);
  });
});
