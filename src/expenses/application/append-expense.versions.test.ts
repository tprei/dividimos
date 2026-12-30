import {
  account,
  callArgs,
  confirmedLedger,
  CREATED_AT,
  EXPENSE,
  epochKey,
  fakeLedger,
  GROUP,
  GUEST,
  HEADER,
  lastCallArgs,
  ME,
  OTHER,
  PAYLOAD,
  resetLedgerWriteTest,
  SORTED_IDS,
  state,
} from "@/test/ledger-write-test-support";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { randomBytes } from "@/keys/infrastructure/hash";
import { buildFactPayloads } from "@/ledger/domain/build-facts";
import { encodeMoneyV1 } from "@/ledger/domain/fact-codec";
import {
  openExpenseContent,
  openExpenseMoney,
  sealExpenseVersion,
  sealSettlementVoid,
  verifyExpenseChain,
} from "@/ledger/infrastructure/fact-envelope";
import { rpc } from "@/shared/backend/rpc";
import { showPendingFacts } from "@/groups/application/read-group";
import { RequestError } from "@/shared/kernel/request-error";
import { currentEpochKey } from "@/keys/application/load-group-keys";
import { withCurrentEpoch } from "@/keys/application/rotate-group-key";
import { readCachedContents, readCachedEnvelopes } from "@/ledger/infrastructure/ledger-cache";
import { loadExpenseHistory, loadLedger, loadLedgerThrough } from "@/ledger/application/load-ledger";
import { newDeleteIntent, newEditIntent, newRestoreIntent, type EditIntent } from "@/ledger/application/write-intent";
import { appendExpenseDeletion, appendExpenseEdit, appendExpenseRestore } from "./change-expense";
import { expenseEnvelopeFromArgs, seedExpenseAtVersion1 } from "@/test/ledger-expense-write-test-support";
import { startNewSession } from "@/shared/backend/session";

const RETITLED = { ...HEADER, title: "Jantar" };

function editWith(header: typeof HEADER, payload: typeof PAYLOAD): EditIntent {
  return newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 1, header, payload });
}

function storeEditedHead(authorId: string, edit: EditIntent): void {
  const entry = state.expenses.get(EXPENSE);
  if (!entry) throw new Error("fold missing");
  const built = buildFactPayloads({
    header: edit.snapshot.header,
    payload: edit.snapshot.payload,
    assignmentRoomId: null,
    mintGuestId: () => GUEST,
  });
  if (!built.ok) throw new Error("head fixture invalid");
  state.lastSeq = 7;
  entry.lastVersionNo = 2;
  entry.versions = [
    ...entry.versions,
    { seq: 7, versionNo: 2, valid: true, reason: null, lifecycle: "active", authorId, money: built.value.money },
  ];
  entry.current = {
    versionNo: 2,
    lifecycle: "active",
    authorId,
    createdAt: CREATED_AT,
    money: built.value.money,
    moneyJson: encodeMoneyV1(built.value.money),
    participantUserIds: SORTED_IDS,
  };
  vi.mocked(readCachedContents).mockResolvedValue(new Map([[EXPENSE, new Map([[2, built.value.content]])]]));
}

describe("ledger-write", () => {
  beforeEach(resetLedgerWriteTest);

  it("edit carries the previous versionHash and chains onto it", async () => {
    const { envelope: v1 } = await seedExpenseAtVersion1();

    await appendExpenseEdit(
      newEditIntent({
        groupId: GROUP,
        expenseId: EXPENSE,
        expectedVersionNo: 1,
        header: { ...HEADER, title: "Jantar" },
        payload: PAYLOAD,
      }),
    );

    const args = lastCallArgs();
    expect(args.p_version_no).toBe(2);
    expect(args.p_expected_version_no).toBe(1);
    expect(args.p_prev_hash).toBe(toPgBytea(v1.versionHash));
    expect(args.p_lifecycle).toBe("active");
    expect(vi.mocked(loadLedgerThrough).mock.calls.at(-1)?.[0]).toEqual(GROUP);

    const v2 = await expenseEnvelopeFromArgs(args, {
      versionNo: 2,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    expect(await verifyExpenseChain([v1, v2])).toBe(true);
    const opened = await openExpenseMoney(v2, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    const content = await openExpenseContent(v2, v2.contentCt, epochKey);
    expect(content.title).toBe("Jantar");
  });

  it("delete reuses the current money byte-equal and keeps the chain", async () => {
    const { envelope: v1 } = await seedExpenseAtVersion1();
    const moneyJson = (state.expenses.get(EXPENSE)?.current?.moneyJson ?? "") as string;

    await appendExpenseDeletion(newDeleteIntent({ groupId: GROUP, expenseId: EXPENSE }));

    const args = lastCallArgs();
    expect(args.p_version_no).toBe(2);
    expect(args.p_expected_version_no).toBe(1);
    expect(args.p_lifecycle).toBe("deleted");

    const v2 = await expenseEnvelopeFromArgs(args, {
      versionNo: 2,
      lifecycle: "deleted",
      participantUserIds: SORTED_IDS,
    });
    const opened = await openExpenseMoney(v2, epochKey, account.identityPublicRaw);
    expect(opened.signatureValid).toBe(true);
    expect(opened.moneyJson).toBe(moneyJson);
    expect(await verifyExpenseChain([v1, v2])).toBe(true);
  });

  it("refuses to restore an active expense before preparing or staging a version", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockClear();
    vi.mocked(currentEpochKey).mockClear();
    vi.mocked(showPendingFacts).mockClear();

    await expect(appendExpenseRestore(newRestoreIntent({ groupId: GROUP, expenseId: EXPENSE }))).rejects.toMatchObject({
      code: "expense_not_deleted",
    });

    expect(currentEpochKey).not.toHaveBeenCalled();
    expect(showPendingFacts).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("refuses to edit a deleted expense with its byte-equal money before preparing or staging a version", async () => {
    await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry?.current) throw new Error("seed missing");
    entry.current = { ...entry.current, lifecycle: "deleted" };
    vi.mocked(rpc).mockClear();
    vi.mocked(currentEpochKey).mockClear();
    vi.mocked(showPendingFacts).mockClear();

    await expect(
      appendExpenseEdit(
        newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 1, header: HEADER, payload: PAYLOAD }),
      ),
    ).rejects.toMatchObject({ code: "expense_deleted" });

    expect(currentEpochKey).not.toHaveBeenCalled();
    expect(showPendingFacts).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("restore reuses the deleted money byte-equal under lifecycle active", async () => {
    await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry?.current) throw new Error("seed missing");
    const moneyJson = entry.current.moneyJson;
    entry.current = { ...entry.current, lifecycle: "deleted" };

    await appendExpenseRestore(newRestoreIntent({ groupId: GROUP, expenseId: EXPENSE }));

    const args = lastCallArgs();
    expect(args.p_lifecycle).toBe("active");
    const v2 = await expenseEnvelopeFromArgs(args, {
      versionNo: 2,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    const opened = await openExpenseMoney(v2, epochKey, account.identityPublicRaw);
    expect(opened.moneyJson).toBe(moneyJson);
  });

  it("refuses a locally invalid edit without calling the RPC", async () => {
    await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry?.current) throw new Error("seed missing");
    entry.creatorId = OTHER;
    entry.current = {
      ...entry.current,
      participantUserIds: [OTHER],
      money: {
        ...entry.current.money,
        participants: [{ kind: "user", userId: OTHER }],
        shares: [1000],
      },
    };

    vi.mocked(rpc).mockClear();
    vi.mocked(loadLedgerThrough).mockClear();

    await expect(
      appendExpenseEdit(
        newEditIntent({
          groupId: GROUP,
          expenseId: EXPENSE,
          expectedVersionNo: 1,
          header: HEADER,
          payload: PAYLOAD,
        }),
      ),
    ).rejects.toMatchObject({ code: "not_expense_party", cause: "editor_not_allowed" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
    expect(vi.mocked(loadLedgerThrough).mock.calls).toHaveLength(0);
  });

  it("edits after an invalid latest version using the last stored slot and hash", async () => {
    const { envelope: v1 } = await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry) throw new Error("seed missing");
    entry.lastVersionNo = 2;
    entry.versions = [
      ...entry.versions,
      {
        seq: 2,
        versionNo: 2,
        valid: false,
        reason: "bad_signature",
        lifecycle: "active",
        authorId: ME,
        money: null,
      },
    ];
    entry.invalidLatest = true;
    const v2Invalid = { ...v1, versionNo: 2, prevHash: v1.versionHash, versionHash: randomBytes(32) };
    vi.mocked(readCachedEnvelopes).mockResolvedValue([v1, v2Invalid]);
    vi.mocked(rpc).mockClear();

    await appendExpenseEdit(
      newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 2, header: HEADER, payload: PAYLOAD }),
    );

    const args = lastCallArgs();
    expect(args.p_version_no).toBe(3);
    expect(args.p_expected_version_no).toBe(2);
    expect(args.p_prev_hash).toBe(toPgBytea(v2Invalid.versionHash));
  });

  it("refuses edits whose cached envelopes do not reach the current version", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(readCachedEnvelopes).mockResolvedValue([]);
    vi.mocked(rpc).mockClear();

    await expect(
      appendExpenseEdit(
        newEditIntent({
          groupId: GROUP,
          expenseId: EXPENSE,
          expectedVersionNo: 1,
          header: HEADER,
          payload: PAYLOAD,
        }),
      ),
    ).rejects.toMatchObject({ code: "stale_version" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses an edit whose captured version is no longer the last stored one", async () => {
    await seedExpenseAtVersion1();
    const entry = state.expenses.get(EXPENSE);
    if (!entry) throw new Error("seed missing");
    entry.lastVersionNo = 2;
    vi.mocked(rpc).mockClear();

    await expect(
      appendExpenseEdit(
        newEditIntent({ groupId: GROUP, expenseId: EXPENSE, expectedVersionNo: 1, header: HEADER, payload: PAYLOAD }),
      ),
    ).rejects.toMatchObject({ code: "stale_version" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("replays the frozen edit bytes after an unknown outcome without resealing", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockClear();
    vi.mocked(sealExpenseVersion).mockClear();
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));
    const intent = newEditIntent({
      groupId: GROUP,
      expenseId: EXPENSE,
      expectedVersionNo: 1,
      header: HEADER,
      payload: PAYLOAD,
    });

    await expect(appendExpenseEdit(intent)).rejects.toMatchObject({ code: "network" });
    await expect(appendExpenseEdit(intent)).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 2,
      ledgerVersion: 7,
      eventId: 41,
    });

    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
    expect(callArgs(1)).toEqual(callArgs(0));
    expect(vi.mocked(sealExpenseVersion)).toHaveBeenCalledTimes(1);
  });

  it("keeps the frozen edit when the retry's group read is blocked and resends its bytes once the read recovers", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockClear();
    vi.mocked(sealExpenseVersion).mockClear();
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));
    const intent = newEditIntent({
      groupId: GROUP,
      expenseId: EXPENSE,
      expectedVersionNo: 1,
      header: HEADER,
      payload: PAYLOAD,
    });

    await expect(appendExpenseEdit(intent)).rejects.toMatchObject({ code: "network" });
    vi.mocked(loadLedger).mockResolvedValueOnce(fakeLedger(state, 7));
    await expect(appendExpenseEdit(intent)).rejects.toMatchObject({ code: "group_locked" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);

    await expect(appendExpenseEdit(intent)).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 2,
      ledgerVersion: 7,
      eventId: 41,
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
    expect(callArgs(1)).toEqual(callArgs(0));
    expect(vi.mocked(sealExpenseVersion)).toHaveBeenCalledTimes(1);
  });

  it("confirms a visible version that matches the unknown send without appending again", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockClear();
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));
    const intent = newEditIntent({
      groupId: GROUP,
      expenseId: EXPENSE,
      expectedVersionNo: 1,
      header: HEADER,
      payload: PAYLOAD,
    });
    await expect(appendExpenseEdit(intent)).rejects.toMatchObject({ code: "network" });

    const entry = state.expenses.get(EXPENSE);
    if (!entry) throw new Error("seed missing");
    state.lastSeq = 7;
    entry.lastVersionNo = 2;
    entry.versions = [
      ...entry.versions,
      {
        seq: 7,
        versionNo: 2,
        valid: true,
        reason: null,
        lifecycle: "active",
        authorId: ME,
        money: null,
        versionHash: fromPgBytea(lastCallArgs().p_version_hash as string),
      },
    ];
    vi.mocked(loadLedger).mockResolvedValue(fakeLedger(state));

    await expect(appendExpenseEdit(intent)).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 2,
      ledgerVersion: 7,
      eventId: null,
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
  });

  it.each(["network", "group_locked"] as const)(
    "confirms the stored edit ack without resending after the confirmation fails with %s",
    async (code) => {
      await seedExpenseAtVersion1();
      vi.mocked(rpc).mockClear();
      vi.mocked(loadLedgerThrough).mockRejectedValueOnce(new RequestError(code));
      const intent = newEditIntent({
        groupId: GROUP,
        expenseId: EXPENSE,
        expectedVersionNo: 1,
        header: HEADER,
        payload: PAYLOAD,
      });

      await expect(appendExpenseEdit(intent)).rejects.toMatchObject({ code: "write_unconfirmed" });
      await expect(appendExpenseEdit(intent)).resolves.toEqual({
        expenseId: EXPENSE,
        versionNo: 2,
        ledgerVersion: 7,
        eventId: 41,
      });
      expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
    },
  );

  it.each([
    ["author", { authorId: OTHER }],
    ["hash", { versionHash: new Uint8Array(32) }],
    ["seq", { seq: 8 }],
  ])(
    "keeps a frozen edit whose confirmed %s differs from its ack and confirms the stored ack",
    async (_field, change) => {
      await seedExpenseAtVersion1();
      vi.mocked(rpc).mockClear();
      vi.mocked(loadLedgerThrough).mockImplementationOnce(async (groupId, seq) => {
        const ledger = await confirmedLedger(groupId, seq);
        const entry = ledger.state.expenses.get(EXPENSE);
        if (!entry) throw new Error("fold missing");
        entry.versions = entry.versions.map((version) => ({ ...version, ...change }));
        return ledger;
      });
      const intent = newEditIntent({
        groupId: GROUP,
        expenseId: EXPENSE,
        expectedVersionNo: 1,
        header: HEADER,
        payload: PAYLOAD,
      });

      await expect(appendExpenseEdit(intent)).rejects.toMatchObject({ code: "write_unconfirmed" });
      await expect(appendExpenseEdit(intent)).resolves.toEqual({
        expenseId: EXPENSE,
        versionNo: 2,
        ledgerVersion: 7,
        eventId: 41,
      });
      expect(vi.mocked(rpc).mock.calls).toHaveLength(1);
    },
  );

  it("refuses a frozen edit the fold rejects and seals a fresh version on the next call", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockClear();
    vi.mocked(loadLedgerThrough).mockImplementationOnce(async (groupId, seq) => {
      const ledger = await confirmedLedger(groupId, seq);
      const entry = ledger.state.expenses.get(EXPENSE);
      if (!entry) throw new Error("fold missing");
      entry.versions = entry.versions.map((version) => ({
        ...version,
        valid: false,
        reason: "bad_signature" as const,
      }));
      return ledger;
    });
    const intent = newEditIntent({
      groupId: GROUP,
      expenseId: EXPENSE,
      expectedVersionNo: 1,
      header: HEADER,
      payload: PAYLOAD,
    });

    await expect(appendExpenseEdit(intent)).rejects.toMatchObject({ code: "fact_rejected", cause: "bad_signature" });
    await expect(appendExpenseEdit(intent)).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 2,
      ledgerVersion: 7,
      eventId: 41,
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(2);
    expect(callArgs(1).p_content_ct).not.toEqual(callArgs(0).p_content_ct);
  });

  it("reseals once after an authoritative epoch refusal and replays the resealed bytes", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockClear();
    vi.mocked(sealExpenseVersion).mockClear();
    vi.mocked(sealSettlementVoid).mockClear();
    vi.mocked(rpc)
      .mockRejectedValueOnce(new RequestError("stale_epoch"))
      .mockRejectedValueOnce(new RequestError("network"));
    vi.mocked(withCurrentEpoch).mockImplementationOnce(async (_groupId, write) => {
      try {
        return await write();
      } catch (error) {
        if (error instanceof RequestError && error.code === "stale_epoch") return write();
        throw error;
      }
    });
    const intent = newEditIntent({
      groupId: GROUP,
      expenseId: EXPENSE,
      expectedVersionNo: 1,
      header: HEADER,
      payload: PAYLOAD,
    });

    await expect(appendExpenseEdit(intent)).rejects.toMatchObject({ code: "network" });
    await expect(appendExpenseEdit(intent)).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 2,
      ledgerVersion: 7,
      eventId: 41,
    });

    expect(vi.mocked(rpc).mock.calls).toHaveLength(3);
    expect(callArgs(1).p_content_ct).not.toEqual(callArgs(0).p_content_ct);
    expect(callArgs(2)).toEqual(callArgs(1));
    expect(vi.mocked(sealExpenseVersion)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(sealSettlementVoid)).not.toHaveBeenCalled();
  });

  it("refuses a frozen intent whose session generation has ended before any request", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockClear();
    const intent = newDeleteIntent({ groupId: GROUP, expenseId: EXPENSE });
    startNewSession();

    await expect(appendExpenseDeletion(intent)).rejects.toMatchObject({ code: "unauthenticated" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("carries content from history only when the opened row belongs to this group", async () => {
    const { envelope, opened, content } = await seedExpenseAtVersion1();
    vi.mocked(readCachedContents).mockResolvedValue(new Map());
    const history = (groupId: string) => ({
      versions: [{ ...opened, groupId }],
      contents: new Map([[1, content]]),
      contentHashes: new Map([[1, envelope.contentHash]]),
      chainValid: true,
    });
    vi.mocked(loadExpenseHistory).mockResolvedValue(history("88888888-8888-4888-8888-888888888888"));
    vi.mocked(rpc).mockClear();

    await expect(appendExpenseDeletion(newDeleteIntent({ groupId: GROUP, expenseId: EXPENSE }))).rejects.toMatchObject({
      code: "invalid_wire",
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);

    vi.mocked(loadExpenseHistory).mockResolvedValue(history(GROUP));
    await appendExpenseDeletion(newDeleteIntent({ groupId: GROUP, expenseId: EXPENSE }));
    expect(lastCallArgs().p_lifecycle).toBe("deleted");
  });

  it("treats a redo of an edit that already landed as saved, without appending", async () => {
    await seedExpenseAtVersion1();
    await expect(appendExpenseEdit(editWith(RETITLED, PAYLOAD))).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 2,
      ledgerVersion: 7,
      eventId: 41,
    });
    const landed = await expenseEnvelopeFromArgs(lastCallArgs(), {
      versionNo: 2,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    const content = await openExpenseContent(landed, landed.contentCt, epochKey);
    storeEditedHead(ME, editWith(RETITLED, PAYLOAD));
    vi.mocked(readCachedContents).mockResolvedValue(new Map([[EXPENSE, new Map([[2, content]])]]));
    vi.mocked(rpc).mockClear();

    await expect(appendExpenseEdit(editWith(RETITLED, PAYLOAD))).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 2,
      ledgerVersion: 7,
      eventId: null,
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("treats a stale refusal from the server as saved when the stored head is this edit", async () => {
    await seedExpenseAtVersion1();
    vi.mocked(rpc).mockImplementationOnce(() => {
      storeEditedHead(ME, editWith(RETITLED, PAYLOAD));
      return Promise.reject(new RequestError("stale_version"));
    });

    await expect(appendExpenseEdit(editWith(RETITLED, PAYLOAD))).resolves.toEqual({
      expenseId: EXPENSE,
      versionNo: 2,
      ledgerVersion: 7,
      eventId: null,
    });
  });

  async function saveWithoutAnswer(edit: EditIntent) {
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));
    await expect(appendExpenseEdit(edit)).rejects.toMatchObject({ code: "network" });
    const lost = await expenseEnvelopeFromArgs(lastCallArgs(), {
      versionNo: 2,
      lifecycle: "active",
      participantUserIds: SORTED_IDS,
    });
    storeEditedHead(ME, edit);
    const stored = state.expenses.get(EXPENSE)?.versions.at(-1);
    if (!stored) throw new Error("head missing");
    stored.versionHash = lost.versionHash;
    return lost;
  }

  it("chains a correction onto this device's own save whose answer was lost", async () => {
    const { envelope: v1 } = await seedExpenseAtVersion1();
    const lost = await saveWithoutAnswer(editWith(RETITLED, PAYLOAD));
    vi.mocked(readCachedEnvelopes).mockResolvedValue([v1, lost]);

    await expect(appendExpenseEdit(editWith(HEADER, { ...PAYLOAD, shares: [300, 700] }))).resolves.toMatchObject({
      versionNo: 3,
    });

    expect(lastCallArgs()).toMatchObject({
      p_version_no: 3,
      p_expected_version_no: 2,
      p_prev_hash: toPgBytea(lost.versionHash),
    });
  });

  it("refuses the correction when somebody else changed the bill after the save whose answer was lost", async () => {
    const { envelope: v1 } = await seedExpenseAtVersion1();
    const lost = await saveWithoutAnswer(editWith(RETITLED, PAYLOAD));
    const theirs = { ...lost, versionNo: 3, authorId: OTHER, versionHash: randomBytes(32) };
    vi.mocked(readCachedEnvelopes).mockResolvedValue([v1, lost, theirs]);
    const entry = state.expenses.get(EXPENSE);
    if (!entry) throw new Error("fold missing");
    entry.lastVersionNo = 3;
    entry.versions = [
      ...entry.versions,
      {
        seq: 8,
        versionNo: 3,
        valid: true,
        reason: null,
        lifecycle: "active",
        authorId: OTHER,
        money: null,
        versionHash: theirs.versionHash,
      },
    ];
    vi.mocked(rpc).mockClear();

    await expect(appendExpenseEdit(editWith(HEADER, { ...PAYLOAD, shares: [300, 700] }))).rejects.toMatchObject({
      code: "stale_version",
    });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses the redo when the stored head was written by another member", async () => {
    await seedExpenseAtVersion1();
    storeEditedHead(OTHER, editWith(RETITLED, PAYLOAD));
    vi.mocked(rpc).mockClear();

    await expect(appendExpenseEdit(editWith(RETITLED, PAYLOAD))).rejects.toMatchObject({ code: "stale_version" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses the redo when the stored head holds different content", async () => {
    await seedExpenseAtVersion1();
    storeEditedHead(ME, editWith({ ...HEADER, title: "Outro" }, PAYLOAD));
    vi.mocked(rpc).mockClear();

    await expect(appendExpenseEdit(editWith(RETITLED, PAYLOAD))).rejects.toMatchObject({ code: "stale_version" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });

  it("refuses the redo when the stored head holds different money", async () => {
    await seedExpenseAtVersion1();
    storeEditedHead(ME, editWith(HEADER, { ...PAYLOAD, shares: [300, 700] }));
    vi.mocked(rpc).mockClear();

    await expect(appendExpenseEdit(editWith(HEADER, PAYLOAD))).rejects.toMatchObject({ code: "stale_version" });
    expect(vi.mocked(rpc).mock.calls).toHaveLength(0);
  });
});
