import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import toast from "react-hot-toast";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { GroupKeyringActions } from "@/components/keys/group-keyring-actions";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import { randomBytes } from "@/lib/e2ee/hash";
import { generateEncryptionKeyPair, importDecryptionKey } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey } from "@/lib/e2ee/identity";
import type { UnlockedAccount } from "@/lib/e2ee/keystore";
import { LedgerError } from "@/lib/sync/errors";
import { contactSecurityCode, refreshKeyringIdentities, releaseReshare } from "@/lib/sync/keys";
import { useAppStore } from "@/stores/app-store";
import { useKeyStore } from "@/stores/key-store";
import type { GroupMember, GroupSnapshot } from "@/types/ledger";

vi.mock("react-hot-toast", () => ({
  default: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("@/hooks/use-haptics", () => ({
  haptics: { tap: vi.fn() },
}));

vi.mock("@/lib/sync/keys", () => ({
  contactSecurityCode: vi.fn(),
  refreshKeyringIdentities: vi.fn(() => Promise.resolve()),
  releaseReshare: vi.fn(() => Promise.resolve()),
}));

const ME = "user-1";
const CAROL = "user-2";
const G = "g1";
const CHANGED = { [CAROL]: { generation: 2, endorsed: false } };

let account: UnlockedAccount;

beforeAll(async () => {
  const identity = await generateIdentityKeyPair();
  const encryption = await generateEncryptionKeyPair();
  account = {
    userId: ME,
    generation: 1,
    identityPublicRaw: identity.publicRaw,
    encryptionPublicRaw: encryption.publicRaw,
    signingKey: await importSigningKey(identity.privatePkcs8),
    decryptionKey: await importDecryptionKey(encryption.privatePkcs8),
    selfDataKey: await importAeadKey(generateSymmetricKeyBytes()),
    receiptDigestKey: randomBytes(32),
  };
});

function member(userId: string, name: string, status: GroupMember["status"]): GroupMember {
  return {
    groupId: G,
    userId,
    status,
    invitedBy: null,
    acceptedAt: null,
    user: { id: userId, handle: name.toLowerCase(), name, avatarUrl: null, isBot: false },
  };
}

function seed(members: GroupMember[]) {
  const snapshot: GroupSnapshot = {
    group: {
      id: G,
      kind: "group",
      name: "Viagem",
      creatorId: ME,
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00Z",
    },
    dmCounterparty: null,
    members,
    balances: [],
    guests: [],
    settlements: [],
    recentExpenses: [],
    expenseCount: 0,
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00Z",
    pairwiseEdges: [],
    archivedAt: null,
    formerMembers: [],
    financialHistorySharedAt: null,
  };
  useAppStore.setState({ groups: { [G]: snapshot }, groupOrder: [G] });
}

beforeEach(() => {
  vi.clearAllMocks();
  useAppStore.getState().reset();
  useKeyStore.getState().reset();
  seed([member(ME, "Ana", "accepted"), member(CAROL, "Carol", "accepted")]);
  useKeyStore.setState({ account, pendingReshares: { [G]: [{ userId: CAROL, generation: 2 }] } });
});

describe("GroupKeyringActions", () => {
  it("releases a pending reshare and refreshes the shared contacts", async () => {
    render(<GroupKeyringActions groupId={G} />);

    await userEvent.click(screen.getByRole("button", { name: "Liberar contas para Carol" }));

    expect(releaseReshare).toHaveBeenCalledWith({ groupId: G, userId: CAROL, generation: 2 });
    expect(refreshKeyringIdentities).toHaveBeenCalledWith(expect.arrayContaining([CAROL]));
  });

  it.each([
    { reason: "the group is locked", setup: () => useKeyStore.setState({ lockedGroupIds: [G] }) },
    {
      reason: "the viewer is only invited",
      setup: () => seed([member(ME, "Ana", "invited"), member(CAROL, "Carol", "accepted")]),
    },
    { reason: "no account is unlocked", setup: () => useKeyStore.setState({ account: null }) },
  ])("renders nothing when $reason", ({ setup }) => {
    setup();
    render(<GroupKeyringActions groupId={G} />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a changed contact's code without accepting the reshare", async () => {
    vi.mocked(contactSecurityCode).mockResolvedValueOnce({ code: "12345 67890", changed: true });
    useKeyStore.setState({ pendingReshares: {}, changedIdentities: CHANGED });
    render(<GroupKeyringActions groupId={G} />);

    await userEvent.click(screen.getByRole("button", { name: "Ver código de segurança de Carol" }));

    expect(await screen.findByRole("dialog")).toHaveTextContent("Código de segurança");
    expect(screen.getByText(/Esse código mudou/)).toBeInTheDocument();
    expect(contactSecurityCode).toHaveBeenCalledWith(CAROL);
    expect(releaseReshare).not.toHaveBeenCalled();
  });

  it("drops a comparison that finishes after the unlocked account changed", async () => {
    const { promise, resolve } = Promise.withResolvers<{ code: string; changed: boolean }>();
    vi.mocked(contactSecurityCode).mockReturnValueOnce(promise);
    useKeyStore.setState({ pendingReshares: {}, changedIdentities: CHANGED });
    render(<GroupKeyringActions groupId={G} />);

    await userEvent.click(screen.getByRole("button", { name: "Ver código de segurança de Carol" }));
    act(() => useKeyStore.setState({ account: { ...account } }));
    await act(async () => {
      resolve({ code: "12345 67890", changed: true });
    });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reports a recipient without keys instead of opening the code", async () => {
    vi.mocked(contactSecurityCode).mockRejectedValueOnce(new LedgerError("recipient_has_no_keys"));
    useKeyStore.setState({ pendingReshares: {}, changedIdentities: CHANGED });
    render(<GroupKeyringActions groupId={G} />);

    await userEvent.click(screen.getByRole("button", { name: "Ver código de segurança de Carol" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Alguém no grupo ainda não gerou as chaves."),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps a confirmed release visible until the surface closes", () => {
    useKeyStore.setState({
      pendingReshares: {},
      reshareActions: { [`${G}:${CAROL}:2`]: "done" },
    });
    const { unmount } = render(<GroupKeyringActions groupId={G} />);

    expect(screen.getByRole("status")).toHaveTextContent("Liberado");

    unmount();
    expect(useKeyStore.getState().reshareActions).toEqual({});
  });
});
