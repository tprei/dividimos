import { beforeEach, describe, expect, it, vi } from "vitest";
import { generateSymmetricKeyBytes } from "@/lib/e2ee/aead";
import { fromPgBytea, toBase64Url, toPgBytea } from "@/lib/e2ee/bytes";
import {
  openGuestClaimPreview,
  sealGuestClaimPreview,
  type GuestClaimPreview,
} from "@/lib/e2ee/claim-preview";
import { claimGuest, issueGuestClaim, previewGuestClaim, revokeGuestClaim } from "./encrypted-guest-claims";
import { refreshLedgerProjection } from "./encrypted-ledger-refresh";
import { LedgerError } from "./errors";
import { adoptInviteKeyring, ensureSessionAccountKeys, inviteLinkKeyring, syncKeyrings } from "./keys";
import { notify } from "./mutation-outcome";

const { rpcMock } = vi.hoisted(() => ({ rpcMock: vi.fn() }));

vi.mock("./client", () => ({ rpc: rpcMock, getAuthGeneration: vi.fn(() => 1) }));
vi.mock("./encrypted-ledger-refresh", () => ({ refreshLedgerProjection: vi.fn(async () => undefined) }));
vi.mock("./keys", () => ({
  adoptInviteKeyring: vi.fn(async () => undefined),
  ensureSessionAccountKeys: vi.fn(async () => undefined),
  inviteLinkKeyring: vi.fn(),
  syncKeyrings: vi.fn(async () => undefined),
  withCurrentEpoch: (_groupId: string, write: () => Promise<unknown>) => write(),
}));
vi.mock("./mutation-outcome", () => ({ notify: vi.fn() }));
vi.mock("@/stores/app-store", () => ({
  useAppStore: { getState: () => ({ hydrated: true }), persist: { rehydrate: vi.fn() } },
}));

const GROUP = "20000000-0000-4000-8000-000000000001";
const GUEST = "30000000-0000-4000-8000-000000000002";
const TOKEN = `gst1_${"a".repeat(43)}`;
const PREVIEW: GuestClaimPreview = { v: 1, displayName: "Convidada", expenseTitle: "Almoço", shareCents: 800 };
const SCOPE = { groupId: GROUP, guestId: GUEST, versionNo: 1 };
const SEALED_KEYRING = toPgBytea(new Uint8Array([9, 9, 9]));
const ACK = { groupId: GROUP, ledgerVersion: 4, eventId: 7 };

const linkKey = generateSymmetricKeyBytes();
const fragment = `${TOKEN}~${toBase64Url(linkKey)}`;

async function readyCapability(key: Uint8Array = linkKey) {
  return {
    status: "ready" as const,
    guestId: GUEST,
    versionNo: 1,
    groupId: GROUP,
    groupName: "Viagem",
    currentEpoch: 1,
    sealedKeyring: SEALED_KEYRING,
    sealedPreview: toPgBytea(await sealGuestClaimPreview({ linkKey: key, scope: SCOPE, preview: PREVIEW })),
  };
}

beforeEach(() => {
  rpcMock.mockReset();
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("previewGuestClaim", () => {
  it("refuses a malformed or keyless fragment without a request", async () => {
    await expect(previewGuestClaim("não sou um link")).resolves.toEqual({ kind: "invalid_link" });
    await expect(previewGuestClaim(TOKEN)).resolves.toEqual({ kind: "invalid_link" });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("reports a failed lookup as unavailable, not as an unknown link", async () => {
    rpcMock.mockRejectedValueOnce(new LedgerError("network"));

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
    rpcMock.mockResolvedValueOnce(await readyCapability(generateSymmetricKeyBytes()));

    await expect(previewGuestClaim(fragment)).resolves.toEqual({ kind: "invalid_link" });
  });

  it("opens the preview locally and never sends the fragment key", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability());

    await expect(previewGuestClaim(fragment)).resolves.toEqual({
      kind: "ready",
      guestId: GUEST,
      displayName: "Convidada",
      expenseTitle: "Almoço",
      groupName: "Viagem",
      shareCents: 800,
      groupId: GROUP,
      currentEpoch: 1,
      sealedKeyring: SEALED_KEYRING,
    });
    expect(rpcMock.mock.calls[0][1]).toEqual({ p_token: TOKEN });
  });
});

describe("issueGuestClaim", () => {
  it("seals the preview under a fresh link key and stamps the sealing epoch", async () => {
    vi.mocked(inviteLinkKeyring).mockResolvedValue({ linkKey, sealed: new Uint8Array([7, 7]), epoch: 2 });
    rpcMock.mockResolvedValueOnce({ token: TOKEN, expiresAt: "2026-12-04T00:00:00.000Z" });

    const issued = await issueGuestClaim({ groupId: GROUP, guestId: GUEST, versionNo: 3, preview: PREVIEW });

    expect(issued).toEqual({
      token: TOKEN,
      linkKey: toBase64Url(linkKey),
      expiresAt: "2026-12-04T00:00:00.000Z",
      sealedAt: { groupId: GROUP, epoch: 2 },
    });
    expect(rpcMock.mock.calls[0][0]).toBe("issue_ledger_guest_claim");
    const args = rpcMock.mock.calls[0][1] as Record<string, string | number>;
    expect(args.p_guest_id).toBe(GUEST);
    expect(args.p_expected_version_no).toBe(3);
    expect(args.p_current_epoch).toBe(2);
    expect(args.p_sealed_keyring).toBe(toPgBytea(new Uint8Array([7, 7])));
    expect(await openGuestClaimPreview({
      linkKey,
      scope: { groupId: GROUP, guestId: GUEST, versionNo: 3 },
      sealed: fromPgBytea(String(args.p_sealed_preview)),
    })).toEqual(PREVIEW);
  });

  it("refuses to mint a link for a group without a keyring", async () => {
    vi.mocked(inviteLinkKeyring).mockResolvedValue(null);

    await expect(issueGuestClaim({ groupId: GROUP, guestId: GUEST, versionNo: 1, preview: PREVIEW }))
      .rejects.toMatchObject({ code: "group_locked" });
    expect(rpcMock).not.toHaveBeenCalled();
  });
});

describe("revokeGuestClaim", () => {
  it("revokes by guest id", async () => {
    rpcMock.mockResolvedValueOnce({ guestId: GUEST });

    await revokeGuestClaim(GUEST);

    expect(rpcMock.mock.calls[0][0]).toBe("revoke_ledger_guest_claim");
    expect(rpcMock.mock.calls[0][1]).toEqual({ p_guest_id: GUEST });
  });
});

describe("claimGuest", () => {
  it("adopts the claimed group's epochs, syncs and refreshes after redeeming", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability()).mockResolvedValueOnce(ACK);

    const ack = await claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) });

    expect(ack).toEqual(ACK);
    expect(ensureSessionAccountKeys).toHaveBeenCalled();
    expect(rpcMock.mock.calls[1][0]).toBe("redeem_ledger_guest_claim");
    expect(rpcMock.mock.calls[1][1]).toEqual({ p_token: TOKEN });
    expect(adoptInviteKeyring).toHaveBeenCalledWith({
      groupId: GROUP,
      currentEpoch: 1,
      linkKey,
      sealed: fromPgBytea(SEALED_KEYRING),
    });
    expect(syncKeyrings).toHaveBeenCalled();
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
    expect(notify).toHaveBeenCalledWith(ACK.eventId);
  });

  it("refuses a fragment without a key before touching the claim", async () => {
    await expect(claimGuest({ token: TOKEN, linkKey: null })).rejects.toMatchObject({ code: "invalid_token" });
    expect(rpcMock).not.toHaveBeenCalled();
  });

  it("never redeems a claim whose fragment key cannot open the preview", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability(generateSymmetricKeyBytes()));

    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) })).rejects.toBeInstanceOf(Error);
    expect(rpcMock.mock.calls.filter(([name]) => name === "redeem_ledger_guest_claim")).toHaveLength(0);
  });

  it("surfaces an already claimed guest instead of redeeming again", async () => {
    rpcMock.mockResolvedValueOnce({ status: "already_claimed" });

    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) }))
      .rejects.toMatchObject({ code: "already_claimed" });
    expect(rpcMock.mock.calls.filter(([name]) => name === "redeem_ledger_guest_claim")).toHaveLength(0);
  });

  it("keeps the membership when adoption fails after redemption", async () => {
    rpcMock.mockResolvedValueOnce(await readyCapability()).mockResolvedValueOnce(ACK);
    vi.mocked(adoptInviteKeyring).mockRejectedValueOnce(new LedgerError("group_locked"));

    await expect(claimGuest({ token: TOKEN, linkKey: toBase64Url(linkKey) })).resolves.toEqual(ACK);
    expect(syncKeyrings).toHaveBeenCalled();
    expect(refreshLedgerProjection).toHaveBeenCalledWith(GROUP);
  });
});
