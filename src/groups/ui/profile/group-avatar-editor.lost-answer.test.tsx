import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { openGroupProfile, sealGroupProfile } from "@/groups/infrastructure/group-profile-format";
import { generateSymmetricKeyBytes, importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { RequestError } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { GroupAvatarEditor } from "./group-avatar-editor";

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
  loadGroup: vi.fn(),
  groupKey: vi.fn(),
}));
vi.mock("@/shared/backend/rpc", () => ({ rpc: mocks.rpc, rpcVoid: mocks.rpcVoid }));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: async () => ({ epoch: 1, key: await mocks.groupKey() }),
  requestGroupKeys: vi.fn(),
}));
vi.mock("@/keys/application/epoch-keys", () => ({ epochKey: () => mocks.groupKey() }));
vi.mock("@/keys/application/rotate-group-key", () => ({
  withCurrentEpoch: async <T,>(_groupId: string, write: () => Promise<T>) => write(),
}));
vi.mock("@/groups/application/load-group", () => ({ loadGroup: mocks.loadGroup }));
vi.mock("react-hot-toast", () => ({ default: { error: vi.fn() } }));

const groupId = "0f1e2d3c-4b5a-4968-8778-6a5b4c3d2e1f";

interface ProfileWrite {
  p_expected_profile_revision: number;
  p_profile_ct: string;
}

let key: CryptoKey;
let stored: { epoch: number; revision: number; ct: string };
let online: boolean;

function reach() {
  if (!online) throw new RequestError("network");
}

function write(args: ProfileWrite) {
  reach();
  if (args.p_expected_profile_revision !== stored.revision) throw new RequestError("stale_version");
  stored = { epoch: 1, revision: stored.revision + 1, ct: args.p_profile_ct };
}

async function storedName(): Promise<string> {
  const { revision, ct } = stored;
  const profile = await openGroupProfile({ groupId, epoch: 1, revision, key, ct: fromPgBytea(ct) });
  return profile.name;
}

function showGroup(name: string) {
  useAppStore.setState({
    groups: {
      [groupId]: {
        group: {
          id: groupId,
          kind: "group",
          name,
          creatorId: "alice",
          dmUserA: null,
          dmUserB: null,
          ledgerVersion: 1,
          createdAt: "2026-01-01T00:00:00Z",
        },
        dmState: "normal",
        dmCounterparty: null,
        members: [],
        balances: [],
        guests: [],
        settlements: [],
        recentExpenses: [],
        lastEventId: 0,
        unreadCount: 0,
        lastMessage: null,
        lastActivityAt: null,
        expenseCount: 0,
        pairwiseEdges: [],
        archivedAt: null,
        formerGuests: [],
        formerMembers: [],
        financialHistorySharedAt: null,
        overview: { avatar: { kind: "initials" }, spending: null },
      },
    },
  });
}

async function renameAndLoseSignal(lost: "answer" | "refresh") {
  const user = userEvent.setup();
  render(<GroupAvatarEditor groupId={groupId} open onOpenChange={vi.fn()} />);
  const field = screen.getByRole("textbox", { name: "Nome" });
  mocks.rpcVoid.mockImplementationOnce(async (_: string, args: ProfileWrite) => {
    write(args);
    online = false;
    if (lost === "answer") throw new RequestError("network");
  });
  await user.clear(field);
  await user.type(field, "Quintal 687{Enter}");
  await screen.findByRole("button", { name: "Tentar de novo" });
  expect(await storedName()).toBe("Quintal 687");
  online = true;
  return { user, field };
}

beforeEach(async () => {
  vi.resetAllMocks();
  useAppStore.getState().reset();
  online = true;
  key = await importAeadKey(generateSymmetricKeyBytes());
  const profile = await sealGroupProfile({
    groupId,
    epoch: 1,
    revision: 1,
    key,
    value: { v: 1, name: "Quintal da Zuleide", avatar: { kind: "initials" } },
  });
  stored = { epoch: 1, revision: 1, ct: toPgBytea(profile) };
  showGroup("Quintal da Zuleide");
  mocks.groupKey.mockImplementation(async () => key);
  mocks.rpc.mockImplementation(async () => {
    reach();
    return stored;
  });
  mocks.rpcVoid.mockImplementation(async (_: string, args: ProfileWrite) => write(args));
  mocks.loadGroup.mockImplementation(async () => {
    reach();
    showGroup(await storedName());
  });
});

describe("GroupAvatarEditor after a new name was stored but the signal dropped", () => {
  it("sends the old name when it is typed back after the answer was lost", async () => {
    const { user, field } = await renameAndLoseSignal("answer");
    await user.clear(field);
    await user.type(field, "Quintal da Zuleide{Enter}");

    await waitFor(async () => expect(await storedName()).toBe("Quintal da Zuleide"));
    expect(field).toHaveValue("Quintal da Zuleide");
  });

  it("sends the old name when it is typed back after the refresh was lost", async () => {
    const { user, field } = await renameAndLoseSignal("refresh");
    await user.clear(field);
    await user.type(field, "Quintal da Zuleide{Enter}");

    await waitFor(async () => expect(await storedName()).toBe("Quintal da Zuleide"));
    expect(field).toHaveValue("Quintal da Zuleide");
  });

  it.each(["{Tab}", "Grupo{Enter}"])(
    "never sends the placeholder of a name that was not opened yet (%s)",
    async (typed) => {
      showGroup("Grupo");
      const { user, field } = await renameAndLoseSignal("answer");
      await user.clear(field);
      await user.type(field, typed);

      expect(field).toHaveValue("Grupo");
      expect(mocks.rpcVoid).toHaveBeenCalledOnce();
      expect(await storedName()).toBe("Quintal 687");
    },
  );

  it("sends nothing when the field is left again after the placeholder gave way to the real name", async () => {
    showGroup("Grupo");
    const { user, field } = await renameAndLoseSignal("answer");
    await user.clear(field);
    await user.tab();
    act(() => showGroup("Quintal 687"));
    expect(field).toHaveValue("Quintal 687");

    await user.click(field);
    await user.tab();

    expect(mocks.rpcVoid).toHaveBeenCalledOnce();
  });

  it("sends the name an emptied field goes back to", async () => {
    const { user, field } = await renameAndLoseSignal("answer");
    await user.clear(field);
    await user.tab();

    expect(field).toHaveValue("Quintal da Zuleide");
    await waitFor(async () => expect(await storedName()).toBe("Quintal da Zuleide"));
  });
});
