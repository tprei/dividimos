import { beforeEach, describe, expect, it, vi } from "vitest";
import { aeadSeal, generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { credentialsFromGuestSecret } from "@/keys/infrastructure/invite-secret";
import { fromPgBytea, toBase64Url, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import {
  claimPreviewAad,
  openGuestClaimPreview,
  sealGuestClaimPreview,
  type GuestClaimPreview,
} from "@/groups/infrastructure/claim-preview-format";
import { foldGroupLedger } from "@/ledger/domain/fold";
import type {
  ContentV1,
  DecryptedExpenseVersion,
  DecryptedFact,
  DecryptedSettlement,
  MoneyV1,
} from "@/ledger/domain/facts";
import {
  claimGuest,
  issueGuestClaim,
  createGuestClaimToken,
  previewGuestClaim,
  renewGuestClaimToken,
  revokeGuestClaimToken,
} from "./claim-guest";
import { readGroup } from "./read-group";
import { RequestError } from "@/shared/kernel/request-error";
import { adoptInviteKeyring, inviteLinkKeyring } from "@/keys/application/share-group-key";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { optimisticLedgerState, stageLedgerFact } from "@/ledger/application/pending-facts";
import type { CachedContent } from "@/ledger/infrastructure/ledger-cache";
import { loadContentVersions } from "@/ledger/application/load-ledger";
import { requireReadyLedger } from "@/ledger/application/ready-ledger";
import { notify } from "@/notifications/application/announce-event";
import { startNewSession } from "@/shared/backend/session";
import { claimFragment } from "@/groups/domain/claim-link";
import { contentV1, moneyV1, expenseFact, settlementFact } from "@/test/fact-fixtures";

const { rpcMock, unlockedAccount } = vi.hoisted(() => ({
  rpcMock: vi.fn(),
  unlockedAccount: vi.fn<() => Promise<void>>(),
}));

vi.mock("@/shared/backend/rpc", () => ({
  rpc: rpcMock,
}));
vi.mock("@/groups/application/read-group", () => ({
  readGroup: vi.fn(async () => undefined),
}));
vi.mock("@/ledger/application/ready-ledger", () => ({
  requireReadyLedger: vi.fn(),
}));
vi.mock("@/ledger/application/load-ledger", () => ({ loadContentVersions: vi.fn() }));
vi.mock("@/keys/application/unlock-account", () => ({ unlockedAccount }));
vi.mock("@/keys/application/share-group-key", () => ({
  adoptInviteKeyring: vi.fn(async () => undefined),
  inviteLinkKeyring: vi.fn(),
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  loadGroupKeys: vi.fn(async () => undefined),
}));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));
vi.mock("@/notifications/application/announce-event", () => ({ notify: vi.fn() }));
vi.mock("./group-profile", () => ({
  groupProfileAtCurrentEpoch: vi.fn(async () => ({
    wire: { epoch: 1, revision: 1, ct: "\\x00" },
    value: { v: 1, name: "Festa", avatar: { kind: "initials" } },
  })),
}));
vi.mock("@/store/app-store", () => ({
  useAppStore: { getState: () => ({ hydrated: true }), persist: { rehydrate: vi.fn() } },
}));

const GROUP = "20000000-0000-4000-8000-000000000001";
const GUEST = "30000000-0000-4000-8000-000000000002";
const TOKEN = `gst1_${"a".repeat(43)}`;
const PREVIEW: GuestClaimPreview = {
  v: 3,
  displayName: "Convidada",
  expenseTitle: "Almoço",
  shareCents: 800,
  groupName: "Festa",
  owedCents: 1_100,
  countedAtSeq: 6,
};
const SCOPE = { groupId: GROUP, guestId: GUEST, versionNo: 1 };
const SEALED_KEYRING = toPgBytea(new Uint8Array([9, 9, 9]));
const ACK = { groupId: GROUP, ledgerVersion: 4, eventId: 7 };

const linkKey = generateSymmetricKeyBytes();
const fragment = `${TOKEN}~${toBase64Url(linkKey)}`;

async function readyCapability({ key = linkKey, changedAtSeq = 6 }: { key?: Uint8Array; changedAtSeq?: number } = {}) {
  return {
    status: "ready" as const,
    guestId: GUEST,
    versionNo: 1,
    groupId: GROUP,
    currentEpoch: 1,
    sealedKeyring: SEALED_KEYRING,
    sealedPreview: toPgBytea(await sealGuestClaimPreview({ linkKey: key, scope: SCOPE, preview: PREVIEW })),
    billCount: 2,
    changedAtSeq,
  };
}

beforeEach(() => {
  rpcMock.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("previewGuestClaim", () => {
  it("refuses a malformed or keyless fragment without a request", async () => {
    await expect(previewGuestClaim("não sou um link")).resolves.toEqual({ kind: "invalid_link" });
    await expect(previewGuestClaim(TOKEN)).resolves.toEqual({ kind: "invalid_link" });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("reports a failed lookup as unavailable, not as an unknown link", async () => {
    rpcMock.mockRejectedValueOnce(new RequestError("network"));

    await expect(previewGuestClaim(fragment)).resolves.toEqual({ kind: "unavailable" });
  });

  it("keeps an unknown or expired token as not_found", async () => {
    rpcMock.mockResolvedValueOnce({ status: "not_found" });

    await expect(previewGuestClaim(fragment)).resolves.toEqual({ kind: "not_found" });
  });

  it("keeps a consumed token as already_claimed", async () => {
    rpcMock.mockResolvedValueOnce({ status: "already_claimed" });

    await expect(previewGuestClaim(fragment)).resolves.toEqual({ kind: "already_claimed" });
  });

  it("treats a fragment key that cannot open the preview as an invalid link", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability({ key: generateSymmetricKeyBytes() }));

    await expect(previewGuestClaim(fragment)).resolves.toEqual({ kind: "invalid_link" });
  });

  it("opens the preview locally and never sends the fragment key", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability());

    await expect(previewGuestClaim(fragment)).resolves.toEqual({
      kind: "ready",
      guestId: GUEST,
      displayName: "Convidada",
      groupName: "Festa",
      billCount: 2,
      numbers: { expenseTitle: "Almoço", shareCents: 800, owedCents: 1_100 },
      shownAtSeq: 6,
      groupId: GROUP,
      currentEpoch: 1,
      sealedKeyring: SEALED_KEYRING,
    });
    expect(rpcMock.mock.calls[0][1]).toEqual({ p_token: TOKEN, p_preview_version: 3 });
  });

  describe("a link sent before links were for every bill", () => {
    const secret = "AAECAwQFBgcICQoLDA0ODw";
    const words = '{"v":2,"displayName":"Convidada","expenseTitle":"Almoço","shareCents":800,"groupName":"Festa"}';

    async function answerOf(form: "long" | "short", after: { billCount?: number; changedAtSeq?: number }) {
      const { token, key } =
        form === "long" ? { token: TOKEN, key: linkKey } : await credentialsFromGuestSecret(secret);
      const sealed = await aeadSeal(await importAeadKey(key), utf8(words), claimPreviewAad(SCOPE));
      const answer: Record<string, unknown> = { ...(await readyCapability()), sealedPreview: toPgBytea(sealed) };
      delete answer.billCount;
      delete answer.changedAtSeq;
      return { token, answer: { ...answer, ...after } };
    }

    it.each(["long", "short"] as const)("opens a %s one on a database from before", async (form) => {
      const { token, answer } = await answerOf(form, {});
      rpcMock.mockRejectedValueOnce(new RequestError("invalid_argument")).mockResolvedValueOnce(answer);

      await expect(previewGuestClaim(form === "long" ? fragment : secret)).resolves.toMatchObject({
        kind: "ready",
        displayName: "Convidada",
        groupName: "Festa",
        billCount: 1,
        numbers: { expenseTitle: "Almoço", shareCents: 800, owedCents: null },
      });
      expect(rpcMock.mock.calls.map(([, args]) => args)).toEqual([
        { p_token: token, p_preview_version: 3 },
        { p_token: token, p_preview_version: 2 },
      ]);
    });

    it.each(["long", "short"] as const)("opens a %s one on a database with several bills", async (form) => {
      const { answer } = await answerOf(form, { billCount: 1, changedAtSeq: 9 });
      rpcMock.mockResolvedValueOnce(answer);
      await expect(previewGuestClaim(form === "long" ? fragment : secret)).resolves.toMatchObject({
        billCount: 1,
        numbers: { expenseTitle: "Almoço", shareCents: 800, owedCents: null },
      });

      rpcMock.mockResolvedValueOnce({ ...answer, billCount: 2 });
      await expect(previewGuestClaim(form === "long" ? fragment : secret)).resolves.toMatchObject({
        billCount: 2,
        numbers: null,
      });
    });

    it("is claimed on a database from before", async () => {
      const { answer } = await answerOf("long", {});
      rpcMock
        .mockRejectedValueOnce(new RequestError("invalid_argument"))
        .mockResolvedValueOnce(answer)
        .mockResolvedValueOnce(ACK);

      await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null)).resolves.toEqual(ACK);
    });
  });

  it("leaves out the sealed numbers once something of the guest's changed after them", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability({ changedAtSeq: 7 }));

    await expect(previewGuestClaim(fragment)).resolves.toMatchObject({
      kind: "ready",
      displayName: "Convidada",
      groupName: "Festa",
      billCount: 2,
      numbers: null,
    });
  });
});

describe("issueGuestClaim", () => {
  it("seals the preview under the key its secret makes, stamps the sealing epoch and never sends the secret", async () => {
    vi.mocked(inviteLinkKeyring).mockResolvedValue({ linkKey, sealed: new Uint8Array([7, 7]), epoch: 2 });
    rpcMock.mockImplementationOnce(async (_name: string, sent: { p_token: string }) => ({
      token: sent.p_token,
      expiresAt: "2026-12-04T00:00:00.000Z",
    }));

    const issued = await issueGuestClaim({ groupId: GROUP, guestId: GUEST, versionNo: 3, preview: PREVIEW });

    const { token, key } = await credentialsFromGuestSecret(issued.linkKey);
    expect(inviteLinkKeyring).toHaveBeenCalledExactlyOnceWith(GROUP, key);
    expect(JSON.stringify(rpcMock.mock.calls)).not.toContain(issued.linkKey);
    expect(issued).toEqual({
      token,
      linkKey: expect.stringMatching(/^[\w-]{22}$/),
      expiresAt: "2026-12-04T00:00:00.000Z",
      sealedAt: { groupId: GROUP, epoch: 2 },
      versionNo: 3,
    });
    expect(rpcMock.mock.calls[0][0]).toBe("issue_ledger_guest_claim");
    const args = rpcMock.mock.calls[0][1] as Record<string, string | number>;
    expect(args.p_guest_id).toBe(GUEST);
    expect(args.p_expected_version_no).toBe(3);
    expect(args.p_current_epoch).toBe(2);
    expect(args.p_preview_schema).toBe(3);
    expect(args.p_sealed_keyring).toBe(toPgBytea(new Uint8Array([7, 7])));
    expect(
      await openGuestClaimPreview({
        linkKey: key,
        scope: { groupId: GROUP, guestId: GUEST, versionNo: 3 },
        sealed: fromPgBytea(String(args.p_sealed_preview)),
      }),
    ).toEqual(PREVIEW);
  });

  it("refuses to mint a claim without a visible group epoch", async () => {
    vi.mocked(inviteLinkKeyring).mockRejectedValueOnce(new RequestError("keyring_required"));

    await expect(
      issueGuestClaim({ groupId: GROUP, guestId: GUEST, versionNo: 1, preview: PREVIEW }),
    ).rejects.toMatchObject({ code: "keyring_required" });
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe("createGuestClaimToken", () => {
  const authorId = "00000000-0000-4000-8000-000000000001";
  const expenseId = "30000000-0000-4000-8000-000000000001";
  const OTHER_BILL = "30000000-0000-4000-8000-000000000003";
  const PAYMENT = "40000000-0000-4000-8000-000000000001";
  const createdAt = "2026-11-02T10:00:00.000Z";
  const content: ContentV1 = contentV1(`Jantar ${"🍕".repeat(80)}`, { occurredOn: "2026-11-02", splitMethod: "equal" });

  function version(versionNo: number, displayName: string, share: number): DecryptedExpenseVersion {
    const money: MoneyV1 = moneyV1({
      totalCents: 1000,
      participants: [
        { kind: "user", userId: authorId },
        { kind: "guest", guestId: GUEST, displayName },
      ],
      shares: [1000 - share, share],
      payers: [{ participantIndex: 0, amountCents: 1000 }],
    });
    return expenseFact({
      seq: versionNo + 1,
      groupId: GROUP,
      expenseId,
      versionNo,
      authorId,
      participantUserIds: [authorId],
      guestIds: [GUEST],
      money,
      createdAt,
    });
  }

  const facts: DecryptedFact[] = [
    { kind: "membership", seq: 1, groupId: GROUP, userId: authorId, change: "accepted", createdAt },
    version(1, "Convidada", 600),
    version(2, "Bia", 800),
    { ...version(3, "Recusada", 700), signatureValid: false },
  ];
  const confirmed = foldGroupLedger(GROUP, facts);

  beforeEach(() => {
    vi.mocked(requireReadyLedger).mockResolvedValue(confirmed);
    vi.mocked(loadContentVersions).mockResolvedValue([{ groupId: GROUP, expenseId, versionNo: 2, content }]);
  });

  it("seals the last valid confirmed version's guest, title and exact share", async () => {
    const unstage = stageLedgerFact(GROUP, version(4, "Pendente", 900), { ...content, title: "Almoço pendente" });
    try {
      expect(optimisticLedgerState(confirmed).expenses.get(expenseId)?.current?.versionNo).toBe(4);
      vi.mocked(inviteLinkKeyring).mockResolvedValue({ linkKey, sealed: new Uint8Array([7, 7]), epoch: 2 });
      rpcMock.mockResolvedValueOnce({ token: TOKEN, expiresAt: "2026-12-04T00:00:00.000Z" });

      const issued = await createGuestClaimToken({ groupId: GROUP, guestId: GUEST });

      expect(requireReadyLedger).toHaveBeenCalledWith(GROUP);
      expect(loadContentVersions).toHaveBeenCalledExactlyOnceWith(GROUP, [{ expenseId, versionNo: 2 }]);
      expect(rpcMock).toHaveBeenCalledExactlyOnceWith(
        "issue_ledger_guest_claim",
        expect.objectContaining({
          p_guest_id: GUEST,
          p_expected_version_no: 2,
          p_preview_schema: 3,
          p_sealed_preview: expect.any(String),
        }),
        expect.any(Function),
      );
      await expect(
        openGuestClaimPreview({
          linkKey: (await credentialsFromGuestSecret(issued.linkKey)).key,
          scope: { groupId: GROUP, guestId: GUEST, versionNo: 2 },
          sealed: fromPgBytea(String(rpcMock.mock.calls[0][1].p_sealed_preview)),
        }),
      ).resolves.toEqual({
        v: 3,
        displayName: "Bia",
        expenseTitle: content.title,
        shareCents: 800,
        groupName: "Festa",
        owedCents: 800,
        countedAtSeq: 4,
      });
    } finally {
      unstage();
    }
  });

  it("seals no part to pay for a guest whose only bill records money they got back", async () => {
    const refundBill = "30000000-0000-8000-8000-000000000004";
    const given = { ...version(1, "Convidada", 600), expenseId: refundBill };
    vi.mocked(requireReadyLedger).mockResolvedValue(foldGroupLedger(GROUP, [facts[0], given]));
    vi.mocked(loadContentVersions).mockResolvedValue([
      { groupId: GROUP, expenseId: refundBill, versionNo: 1, content },
    ]);
    vi.mocked(inviteLinkKeyring).mockResolvedValue({ linkKey, sealed: new Uint8Array([7, 7]), epoch: 1 });
    rpcMock.mockResolvedValueOnce({ token: TOKEN, expiresAt: "2026-12-04T00:00:00.000Z" });

    const issued = await createGuestClaimToken({ groupId: GROUP, guestId: GUEST });

    await expect(
      openGuestClaimPreview({
        linkKey: (await credentialsFromGuestSecret(issued.linkKey)).key,
        scope: { groupId: GROUP, guestId: GUEST, versionNo: 1 },
        sealed: fromPgBytea(String(rpcMock.mock.calls[0][1].p_sealed_preview)),
      }),
    ).resolves.toMatchObject({ shareCents: 0 });
  });

  it("renews a link with every active bill of the guest and what is left to pay, and the link stays the same", async () => {
    vi.mocked(inviteLinkKeyring).mockResolvedValue({ linkKey, sealed: new Uint8Array([7, 7]), epoch: 1 });
    rpcMock.mockImplementationOnce(async (_name: string, sent: { p_token: string }) => ({
      token: sent.p_token,
      expiresAt: "2027-01-31T00:00:00.000Z",
    }));
    const link = await createGuestClaimToken({ groupId: GROUP, guestId: GUEST });

    const boat = { ...version(1, "Bia", 300), seq: 5, expenseId: OTHER_BILL };
    const payment: DecryptedSettlement = settlementFact({
      seq: 6,
      groupId: GROUP,
      settlementId: PAYMENT,
      fromKind: "guest",
      fromId: GUEST,
      toUserId: authorId,
      authorId,
      amountCents: 400,
      createdAt,
    });
    vi.mocked(requireReadyLedger).mockResolvedValue(foldGroupLedger(GROUP, [...facts, boat, payment]));
    vi.mocked(loadContentVersions).mockResolvedValue([
      { groupId: GROUP, expenseId: OTHER_BILL, versionNo: 1, content: { ...content, title: "Barco" } },
    ]);
    rpcMock.mockResolvedValueOnce({ token: TOKEN, expiresAt: "2027-02-28T00:00:00.000Z" });

    await expect(renewGuestClaimToken({ groupId: GROUP, guestId: GUEST, link })).resolves.toBe(
      "2027-02-28T00:00:00.000Z",
    );

    const [name, args] = rpcMock.mock.calls[1];
    expect(name).toBe("renew_ledger_guest_claim");
    expect(args).toEqual({ p_guest_id: GUEST, p_token: link.token, p_sealed_preview: expect.any(String) });
    expect(JSON.stringify(args)).not.toContain(link.linkKey);
    rpcMock.mockResolvedValueOnce({
      status: "ready",
      guestId: GUEST,
      versionNo: link.versionNo,
      groupId: GROUP,
      currentEpoch: 1,
      sealedKeyring: SEALED_KEYRING,
      sealedPreview: args.p_sealed_preview,
      billCount: 2,
      changedAtSeq: 6,
    });
    await expect(previewGuestClaim(claimFragment(link))).resolves.toMatchObject({
      kind: "ready",
      displayName: "Bia",
      billCount: 2,
      numbers: { expenseTitle: "Barco", owedCents: 700 },
    });
  });

  it("does not renew a link saved without the version it was sealed with", async () => {
    const link = {
      token: TOKEN,
      linkKey: toBase64Url(linkKey),
      expiresAt: "2027-01-31T00:00:00.000Z",
      sealedAt: { groupId: GROUP, epoch: 1 },
    };

    await expect(renewGuestClaimToken({ groupId: GROUP, guestId: GUEST, link })).rejects.toMatchObject({
      code: "invalid_token",
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("rejects a guest absent from the fold without reading content or minting", async () => {
    await expect(createGuestClaimToken({ groupId: GROUP, guestId: authorId })).rejects.toMatchObject({
      code: "guest_not_found",
    });
    expect(loadContentVersions).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("does not mint without verified content for the chosen version", async () => {
    vi.mocked(loadContentVersions).mockResolvedValueOnce([]);

    await expect(createGuestClaimToken({ groupId: GROUP, guestId: GUEST })).rejects.toMatchObject({
      code: "invalid_wire",
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("does not seal content returned for another expense version", async () => {
    vi.mocked(loadContentVersions).mockResolvedValueOnce([{ groupId: GROUP, expenseId, versionNo: 1, content }]);

    await expect(createGuestClaimToken({ groupId: GROUP, guestId: GUEST })).rejects.toMatchObject({
      code: "invalid_wire",
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("does not mint after the account changes while content opens", async () => {
    const contents = Promise.withResolvers<CachedContent[]>();
    vi.mocked(loadContentVersions).mockReturnValueOnce(contents.promise);
    const issued = createGuestClaimToken({ groupId: GROUP, guestId: GUEST });
    await vi.waitFor(() => expect(loadContentVersions).toHaveBeenCalled());
    startNewSession();
    contents.resolve([{ groupId: GROUP, expenseId, versionNo: 2, content }]);

    await expect(issued).rejects.toMatchObject({ code: "unauthenticated" });
    expect(inviteLinkKeyring).not.toHaveBeenCalled();
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("does not send a claim sealed before the account changed", async () => {
    vi.mocked(inviteLinkKeyring).mockImplementationOnce(async () => {
      startNewSession();
      return { linkKey, sealed: new Uint8Array([7, 7]), epoch: 2 };
    });

    await expect(createGuestClaimToken({ groupId: GROUP, guestId: GUEST })).rejects.toMatchObject({
      code: "unauthenticated",
    });
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe("revokeGuestClaimToken", () => {
  it("revokes by guest id", async () => {
    rpcMock.mockResolvedValueOnce({ guestId: GUEST });

    await revokeGuestClaimToken(GUEST);

    expect(rpcMock.mock.calls[0][0]).toBe("revoke_ledger_guest_claim");
    expect(rpcMock.mock.calls[0][1]).toEqual({ p_guest_id: GUEST });
  });
});

describe("a short link", () => {
  it("opens and claims with the token and the key its secret makes, and never sends the secret", async () => {
    const secret = "AAECAwQFBgcICQoLDA0ODw";
    const { token, key } = await credentialsFromGuestSecret(secret);
    const capability = await readyCapability({ key });
    rpcMock.mockResolvedValueOnce(capability).mockResolvedValueOnce(capability).mockResolvedValueOnce(ACK);

    await expect(previewGuestClaim(secret)).resolves.toMatchObject({ kind: "ready", numbers: { shareCents: 800 } });
    await expect(claimGuest({ token: null, linkKey: secret }, 6)).resolves.toEqual(ACK);

    expect(rpcMock.mock.calls.map(([name, args]) => [name, args])).toEqual([
      ["resolve_ledger_guest_claim", { p_token: token, p_preview_version: 3 }],
      ["resolve_ledger_guest_claim", { p_token: token, p_preview_version: 3 }],
      ["redeem_ledger_guest_claim", { p_token: token, p_shown_at_seq: 6 }],
    ]);
    expect(adoptInviteKeyring).toHaveBeenCalledWith(expect.objectContaining({ groupId: GROUP, linkKey: key }));
  });
});

describe("claimGuest", () => {
  it("adopts the claimed group's epochs, syncs and refreshes after redeeming", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability()).mockResolvedValueOnce(ACK);

    const ack = await claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null);

    expect(ack).toEqual(ACK);
    expect(unlockedAccount).toHaveBeenCalled();
    expect(rpcMock.mock.calls[0][1]).toEqual({ p_token: TOKEN, p_preview_version: 3 });
    expect(rpcMock.mock.calls[1][0]).toBe("redeem_ledger_guest_claim");
    expect(rpcMock.mock.calls[1][1]).toEqual({ p_token: TOKEN });
    expect(adoptInviteKeyring).toHaveBeenCalledWith({
      groupId: GROUP,
      currentEpoch: 1,
      linkKey,
      sealed: fromPgBytea(SEALED_KEYRING),
    });
    expect(loadGroupKeys).toHaveBeenCalled();
    expect(readGroup).toHaveBeenCalledWith(GROUP);
    expect(notify).toHaveBeenCalledWith(ACK.eventId, { groupId: GROUP, kind: "guest_claimed" });
  });

  it("refuses a fragment without a key before touching the claim", async () => {
    await expect(claimGuest({ token: TOKEN, linkKey: null }, null)).rejects.toMatchObject({ code: "invalid_token" });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("never redeems a claim whose fragment key cannot open the preview", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability({ key: generateSymmetricKeyBytes() }));

    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null)).rejects.toBeInstanceOf(Error);
    expect(rpcMock.mock.calls.filter(([name]) => name === "redeem_ledger_guest_claim")).toHaveLength(0);
  });

  it("surfaces an already claimed guest instead of redeeming again", async () => {
    rpcMock.mockResolvedValueOnce({ status: "already_claimed" });

    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null)).rejects.toMatchObject({
      code: "already_claimed",
    });
    expect(rpcMock.mock.calls.filter(([name]) => name === "redeem_ledger_guest_claim")).toHaveLength(0);
  });

  it("keeps the membership, refreshes and notifies before rethrowing when adoption fails", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability()).mockResolvedValueOnce(ACK);
    vi.mocked(adoptInviteKeyring).mockRejectedValueOnce(new RequestError("group_locked"));

    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null)).rejects.toMatchObject({
      code: "group_locked",
    });
    expect(rpcMock.mock.calls.filter(([name]) => name === "redeem_ledger_guest_claim")).toHaveLength(1);
    expect(loadGroupKeys).toHaveBeenCalled();
    expect(readGroup).toHaveBeenCalledWith(GROUP);
    expect(notify).toHaveBeenCalledWith(ACK.eventId, { groupId: GROUP, kind: "guest_claimed" });
  });

  it("resumes a claim whose adoption failed through resolve and redeem", async () => {
    rpcMock
      .mockResolvedValueOnce(await readyCapability())
      .mockResolvedValueOnce(ACK)
      .mockResolvedValueOnce(await readyCapability())
      .mockResolvedValueOnce(ACK);
    vi.mocked(adoptInviteKeyring).mockRejectedValueOnce(new RequestError("group_locked"));

    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null)).rejects.toMatchObject({
      code: "group_locked",
    });
    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null)).resolves.toEqual(ACK);
    expect(rpcMock.mock.calls.map(([name]) => name)).toEqual([
      "resolve_ledger_guest_claim",
      "redeem_ledger_guest_claim",
      "resolve_ledger_guest_claim",
      "redeem_ledger_guest_claim",
    ]);
    expect(adoptInviteKeyring).toHaveBeenCalledTimes(2);
  });

  it("does not adopt the redeemed keyring when the account changes during redemption", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability()).mockImplementationOnce(async () => {
      startNewSession();
      return ACK;
    });

    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null)).resolves.toEqual(ACK);
    expect(adoptInviteKeyring).not.toHaveBeenCalled();
    expect(loadGroupKeys).not.toHaveBeenCalled();
    expect(readGroup).toHaveBeenCalledWith(GROUP);
  });

  it("refuses to redeem when the account changes while the keys load", async () => {
    const { promise: gate, resolve: release } = Promise.withResolvers<void>();
    unlockedAccount.mockImplementationOnce(() => gate);
    rpcMock.mockResolvedValueOnce(await readyCapability());

    const claim = claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }, null);
    startNewSession();
    release();

    await expect(claim).rejects.toMatchObject({ code: "unauthenticated" });
    expect(rpcMock.mock.calls.filter(([name]) => name === "redeem_ledger_guest_claim")).toHaveLength(0);
  });
});
