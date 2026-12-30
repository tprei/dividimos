import { beforeEach, describe, expect, it, vi } from "vitest";
import { createInviteLink, deactivateInviteLink, savedInviteLink } from "@/groups/application/share-invite-link";
import { sealInviteCapsule } from "@/groups/application/group-profile";
import { parseJoinQrCode } from "@/groups/domain/scanned-link";
import { inviteLinkPath } from "@/groups/domain/invite-link-key";
import { inviteLinkCredentials } from "@/groups/infrastructure/invite-credentials";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadGroupKeys } from "@/keys/application/load-group-keys";
import { inviteLinkKeyring } from "@/keys/application/share-group-key";
import { unlockedAccount } from "@/keys/application/unlock-account";
import type { UnlockedAccount } from "@/keys/infrastructure/key-storage";
import type { Me } from "@/people/domain/person";
import { rpc } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

vi.mock("@/shared/backend/rpc", () => ({ rpc: vi.fn(), getSupabase: vi.fn() }));
vi.mock("@/keys/application/unlock-account", () => ({ unlockedAccount: vi.fn() }));
vi.mock("@/keys/application/load-group-keys", () => ({ loadGroupKeys: vi.fn(async () => {}) }));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: (_groupId: string, run: () => Promise<unknown>) => run(),
}));
vi.mock("@/keys/application/share-group-key", () => ({
  inviteLinkKeyring: vi.fn(async (_groupId: string, linkKey: Uint8Array) => ({
    linkKey,
    sealed: Uint8Array.of(1),
    epoch: 1,
  })),
}));
vi.mock("@/groups/application/group-profile", () => ({
  sealInviteCapsule: vi.fn(async () => ({ ct: Uint8Array.of(9), epoch: 1, revision: 1 })),
}));

const HOUR = 60 * 60 * 1000;
const ME: Me = {
  id: "user-me",
  handle: "me_user",
  name: "Eu Mesmo",
  avatarUrl: null,
  isBot: false,
  email: "me@example.com",
  onboarded: true,
  notificationPreferences: { expenses: true, settlements: true, nudges: true },
};

/** A server with one live link per group, as the database keeps it. */
let liveToken: unknown;

function signIn(id: string) {
  useAppStore.setState({ me: { ...ME, id } });
  vi.mocked(unlockedAccount).mockResolvedValue({ userId: id } as UnlockedAccount);
}

const make = (hours: number) => createInviteLink("g1", new Date(Date.now() + hours * HOUR).toISOString(), null);
const asked = () => vi.mocked(rpc).mock.calls.map(([name]) => name);

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  liveToken = null;
  signIn(ME.id);
  useKeyStore.setState({ groupEpochs: { g1: 1 } });
  vi.mocked(rpc).mockImplementation(async (name: string, args: Record<string, unknown>) => {
    if (name === "create_invite_link") {
      liveToken = args.p_token;
      return { groupId: "g1", token: liveToken, expiresAt: args.p_expires_at, maxUses: null };
    }
    if (name === "preview_invite_link") return { valid: args.p_token === liveToken };
    liveToken = null;
    return "g1";
  });
});

describe("createInviteLink", () => {
  it("puts in the link only what finds the invite and what the token and the key are made of", async () => {
    const sent = await make(7 * 24);

    const opened = parseJoinQrCode(inviteLinkPath(sent.token, sent.linkKey));
    expect(opened?.token).toHaveLength(8);
    const { token, key } = await inviteLinkCredentials(opened?.token ?? "", opened?.linkKey ?? "");
    expect(token).toBe(liveToken);
    expect(token.startsWith(opened?.token ?? "?")).toBe(true);
    expect(inviteLinkKeyring).toHaveBeenCalledExactlyOnceWith("g1", key);
    expect(sealInviteCapsule).toHaveBeenCalledExactlyOnceWith({ groupId: "g1", linkKey: key });
  });

  it("never tells the server the secret", async () => {
    const { linkKey } = await make(7 * 24);

    expect(JSON.stringify(vi.mocked(rpc).mock.calls)).not.toContain(linkKey);
  });
});

describe("savedInviteLink", () => {
  it("hands back the link this device made while it still lets people in", async () => {
    const sent = await make(7 * 24);

    await expect(savedInviteLink("g1")).resolves.toMatchObject({
      token: sent.token,
      linkKey: sent.linkKey,
      expiresAt: sent.expiresAt,
    });
    expect(asked()).toEqual(["create_invite_link", "preview_invite_link"]);
  });

  it("has nothing to hand back, and asks nobody, before a link is made", async () => {
    await expect(savedInviteLink("g1")).resolves.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("forgets a link that another member's new one turned off", async () => {
    await make(7 * 24);
    liveToken = "made-by-another-member";

    await expect(savedInviteLink("g1")).resolves.toBeNull();
    await expect(savedInviteLink("g1")).resolves.toBeNull();
    expect(asked()).toEqual(["create_invite_link", "preview_invite_link"]);
  });

  it("keeps the link when the server could not be asked", async () => {
    const sent = await make(7 * 24);
    vi.mocked(rpc).mockRejectedValueOnce(new RequestError("network"));

    await expect(savedInviteLink("g1")).rejects.toMatchObject({ code: "network" });
    await expect(savedInviteLink("g1")).resolves.toMatchObject({ token: sent.token });
  });

  it("does not hand out a link on its last day", async () => {
    await make(23);

    await expect(savedInviteLink("g1")).resolves.toBeNull();
  });

  it("forgets the link once it is turned off", async () => {
    await make(7 * 24);
    await deactivateInviteLink("g1");

    await expect(savedInviteLink("g1")).resolves.toBeNull();
    expect(asked()).toEqual(["create_invite_link", "deactivate_invite_link"]);
  });

  it("never hands one account's link to another", async () => {
    await make(7 * 24);
    signIn("user-b");

    await expect(savedInviteLink("g1")).resolves.toBeNull();
    expect(asked()).toEqual(["create_invite_link"]);
  });

  it("reads the group's key first when the app just opened, since the screen hides a link without it", async () => {
    await make(7 * 24);
    useKeyStore.setState({ groupEpochs: {} });

    await savedInviteLink("g1");

    expect(loadGroupKeys).toHaveBeenCalledTimes(1);
  });
});
