import { act, render, screen, waitFor, within } from "@testing-library/react";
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
import {
  approvedIdentityOf,
  contactSecurityCode,
  refreshKeyringIdentities,
  releaseReshare,
  type SecurityCodeComparison,
} from "@/lib/sync/keys";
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
  approvedIdentityOf: vi.fn(() => new Uint8Array(32).fill(1)),
  contactSecurityCode: vi.fn(),
  refreshKeyringIdentities: vi.fn(() => Promise.resolve(new Map())),
  releaseReshare: vi.fn(() => Promise.resolve()),
}));

const ME = "user-1";
const CAROL = "user-2";
const DAVE = "user-3";
const G = "g1";
const CHANGED = { [CAROL]: { generation: 2, endorsed: false } };
const APPROVED = new Uint8Array(32).fill(1);
const COMPARISON = { code: "12345 67890", changed: true, identity: new Uint8Array(32).fill(2), generation: 2 };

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
    dmState: "normal",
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
    render(<GroupKeyringActions groupId={G} variant="group" />);
    vi.mocked(approvedIdentityOf).mockReturnValueOnce(null);

    await userEvent.click(screen.getByRole("button", { name: "Liberar contas para Carol" }));

    expect(releaseReshare).toHaveBeenCalledWith({ groupId: G, userId: CAROL, generation: 2, approvedIdentity: APPROVED });
    expect(refreshKeyringIdentities).toHaveBeenLastCalledWith([CAROL]);
  });

  it.each([2, 3])("uses the comparison only for its generation (request %s)", async (generation) => {
    vi.mocked(contactSecurityCode).mockResolvedValueOnce(COMPARISON);
    useKeyStore.setState({ changedIdentities: CHANGED });
    render(<GroupKeyringActions groupId={G} variant="group" />);

    await userEvent.click(screen.getByRole("button", { name: "Ver código de segurança de Carol" }));
    await screen.findByRole("dialog");
    await userEvent.keyboard("{Escape}");
    act(() => useKeyStore.getState().setPendingReshares({ [G]: [{ userId: CAROL, generation }] }));
    await userEvent.click(await screen.findByRole("button", { name: "Liberar contas para Carol" }));

    expect(releaseReshare).toHaveBeenCalledWith({
      groupId: G,
      userId: CAROL,
      generation,
      approvedIdentity: generation === COMPARISON.generation ? COMPARISON.identity : APPROVED,
    });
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
    render(<GroupKeyringActions groupId={G} variant="group" />);

    expect(screen.queryByRole("button")).toBeNull();
  });

  it("shows a changed contact's code without accepting the reshare", async () => {
    vi.mocked(contactSecurityCode).mockResolvedValueOnce(COMPARISON);
    useKeyStore.setState({ pendingReshares: {}, changedIdentities: CHANGED });
    render(<GroupKeyringActions groupId={G} variant="group" />);

    await userEvent.click(screen.getByRole("button", { name: "Ver código de segurança de Carol" }));

    expect(await screen.findByRole("dialog")).toHaveTextContent("Código de segurança");
    expect(screen.getByText("Esse código mudou. Isso pode acontecer ao trocar de celular ou começar sem backup.")).toBeInTheDocument();
    expect(screen.getByText(/ninguém no meio do caminho consegue ler as contas que vocês compartilham nem se passar por um de vocês/)).toBeInTheDocument();
    expect(contactSecurityCode).toHaveBeenCalledWith(CAROL);
    expect(releaseReshare).not.toHaveBeenCalled();
  });

  it("drops a comparison that finishes after the unlocked account changed", async () => {
    const { promise, resolve } = Promise.withResolvers<SecurityCodeComparison>();
    vi.mocked(contactSecurityCode).mockReturnValueOnce(promise);
    useKeyStore.setState({ pendingReshares: {}, changedIdentities: CHANGED });
    render(<GroupKeyringActions groupId={G} variant="group" />);

    await userEvent.click(screen.getByRole("button", { name: "Ver código de segurança de Carol" }));
    act(() => useKeyStore.setState({ account: { ...account } }));
    await act(async () => {
      resolve(COMPARISON);
    });

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reports a recipient without keys instead of opening the code", async () => {
    vi.mocked(contactSecurityCode).mockRejectedValueOnce(new LedgerError("recipient_has_no_keys"));
    useKeyStore.setState({ pendingReshares: {}, changedIdentities: CHANGED });
    render(<GroupKeyringActions groupId={G} variant="group" />);

    await userEvent.click(screen.getByRole("button", { name: "Ver código de segurança de Carol" }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith("Alguém no grupo ainda não gerou as chaves."),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps the release shared when the surface that released it unmounts before confirmation", async () => {
    const { promise, resolve } = Promise.withResolvers<void>();
    vi.mocked(releaseReshare).mockImplementationOnce(async () => {
      useKeyStore.getState().setReshareAction(`${G}:${CAROL}:2`, "busy");
      await promise;
      useKeyStore.getState().setReshareAction(`${G}:${CAROL}:2`, "done");
    });
    const group = render(<GroupKeyringActions groupId={G} variant="group" />);
    const chat = render(<GroupKeyringActions groupId={G} variant="chat" />);
    await userEvent.click(within(group.container).getByRole("button", { name: "Liberar contas para Carol" }));
    await act(async () => resolve());
    group.unmount();

    expect(releaseReshare).toHaveBeenCalledTimes(1);
    expect(within(chat.container).getByRole("status")).toHaveTextContent("Liberado");
    expect(screen.queryByRole("button", { name: "Liberar contas para Carol" })).toBeNull();
  });

  it("limits the bell to the requested number of releases", () => {
    seed([member(ME, "Ana", "accepted"), member(CAROL, "Carol", "accepted"), member(DAVE, "Dave", "accepted")]);
    useKeyStore.setState({
      pendingReshares: {
        [G]: [
          { userId: CAROL, generation: 2 },
          { userId: DAVE, generation: 2 },
        ],
      },
    });
    render(<GroupKeyringActions groupId={G} variant="bell" limit={1} />);

    expect(screen.getByRole("button", { name: "Liberar contas para Carol" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Liberar contas para Dave" })).toBeNull();
  });

  it("renders nothing on the bell when the only release is already done", () => {
    useKeyStore.setState({
      pendingReshares: { [G]: [{ userId: CAROL, generation: 2 }] },
      reshareActions: { [`${G}:${CAROL}:2`]: "done" },
      changedIdentities: {},
    });
    const { container } = render(<GroupKeyringActions groupId={G} variant="bell" />);

    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing on the bell when only a changed security code is known", () => {
    useKeyStore.setState({ pendingReshares: {}, reshareActions: {}, changedIdentities: CHANGED });
    const { container } = render(<GroupKeyringActions groupId={G} variant="bell" />);

    expect(container).toBeEmptyDOMElement();
  });

  it.each(["chat", "bell"] as const)("releases from the %s surface", async (variant) => {
    render(<GroupKeyringActions groupId={G} variant={variant} />);

    await userEvent.click(screen.getByRole("button", { name: "Liberar contas para Carol" }));

    expect(releaseReshare).toHaveBeenCalledWith({ groupId: G, userId: CAROL, generation: 2, approvedIdentity: APPROVED });
  });

  it("keeps two generations of the same contact as separate releases", async () => {
    useKeyStore.setState({
      pendingReshares: {
        [G]: [
          { userId: CAROL, generation: 2 },
          { userId: CAROL, generation: 3 },
        ],
      },
    });
    render(<GroupKeyringActions groupId={G} variant="group" />);

    const releases = screen.getAllByRole("button", { name: "Liberar contas para Carol" });
    expect(releases).toHaveLength(2);

    await userEvent.click(releases[1]);

    expect(releaseReshare).toHaveBeenCalledWith({ groupId: G, userId: CAROL, generation: 3, approvedIdentity: APPROVED });
  });

  it("disables the release on every surface while it is in flight", () => {
    useKeyStore.setState({ reshareActions: { [`${G}:${CAROL}:2`]: "busy" } });
    render(
      <>
        <GroupKeyringActions groupId={G} variant="group" />
        <GroupKeyringActions groupId={G} variant="bell" />
      </>,
    );

    const busy = screen.getAllByRole("button", { name: "Liberando contas para Carol" });
    expect(busy).toHaveLength(2);
    busy.forEach((button) => expect(button).toHaveAttribute("aria-disabled", "true"));
  });
});
