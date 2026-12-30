import { type DecodeFn, resetKeysTest, useLocalAccount } from "@/test/keys-test-support";
import "@/account/application/connect-contexts";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { createGroup } from "@/groups/application/create-group";
import { deleteGroup } from "@/groups/application/delete-group";
import { loadGroup } from "@/groups/application/load-group";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";
import type { WrapInput } from "@/keys/application/wrap-epochs";
import { wipeLedgerCache } from "@/ledger/infrastructure/ledger-cache";
import type { Me, Person } from "@/people/domain/person";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { startNewSession } from "@/shared/backend/session";
import { RequestError, type RequestErrorCode } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";
import { invalidateReadAttempts } from "@/store/read-status";
import { type Generated, keyRow, ME, OTHER } from "@/test/keys-test-fixtures";
import { GroupsListContent } from "./groups-list-content";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  useSearchParams: () => new URLSearchParams(),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("react-hot-toast", () => ({ default: { error: toastError, success: vi.fn() } }));

const AT = "2026-12-27T19:20:00.000Z";
const SOON = { timeout: 10_000 };
const NO_ANSWER = "Não deu para falar com o servidor. Tente de novo.";

const zuleide: Me = {
  id: ME,
  handle: "zuleide",
  name: "Zuleide Prado",
  avatarUrl: null,
  isBot: false,
  email: "zuleide@example.com",
  onboarded: true,
  notificationPreferences: {},
};
const benedito: Person = { id: OTHER, handle: "bene", name: "Benedito Faria", avatarUrl: null, isBot: false };

type StoredGroup = {
  created: CreateArgs;
  profile: { epoch: number; revision: number; ct: string };
  others: Person[];
};
type CreateArgs = {
  p_group_id: string;
  p_profile_ct: string;
  p_wraps: WrapInput[];
  p_commitment: string;
  p_signature: string;
  p_creator_generation: number;
};
type ProfileArgs = { p_group_id: string; p_expected_profile_revision: number; p_profile_ct: string };
type ReadArgs = { p_user_ids: string[]; p_after_seq: number };
type Args = CreateArgs & ProfileArgs & ReadArgs;

let keys: Generated;
let server: Map<string, StoredGroup>;
let deletedIds: Set<string>;
let failures: { create_group: RequestErrorCode[]; get_group_ledger_metadata: (RequestErrorCode | null)[] };
let metadataRead: Promise<void> | null;

function metadata(groupId: string): SealedGroupLedgerMetadata {
  const group = server.get(groupId);
  if (group === undefined) throw new RequestError("not_a_member");
  const { id, handle, name, avatarUrl, isBot } = zuleide;
  return {
    group: { id: groupId, kind: "group", creatorId: ME, dmUserA: null, dmUserB: null, ledgerVersion: 1, createdAt: AT },
    dmCounterparty: null,
    dmState: "normal",
    members: [{ id, handle, name, avatarUrl, isBot }, ...group.others].map((user) => ({
      groupId,
      userId: user.id,
      status: "accepted",
      invitedBy: null,
      acceptedAt: AT,
      user,
    })),
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: AT,
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: group.profile,
  };
}

function storeGroup(args: CreateArgs): unknown {
  if (failures.create_group[0] === "unauthenticated") {
    failures.create_group.shift();
    throw new RequestError("unauthenticated");
  }
  const existing = server.get(args.p_group_id);
  const isAnotherGroup = existing !== undefined && existing.created.p_profile_ct !== args.p_profile_ct;
  if (isAnotherGroup || deletedIds.has(args.p_group_id)) throw new RequestError("invalid_argument");
  if (existing === undefined) {
    server.set(args.p_group_id, {
      created: args,
      profile: { epoch: 1, revision: 1, ct: args.p_profile_ct },
      others: [],
    });
  }
  return { groupId: args.p_group_id, ledgerVersion: 1, eventId: null };
}

function keyring(): unknown {
  const groups = [...server.values()].map(({ created }) => created);
  return {
    groups: groups.map(({ p_group_id }) => ({ groupId: p_group_id, currentEpoch: 1, rotationRequiredAt: null })),
    wraps: groups.flatMap(({ p_group_id, p_wraps }) =>
      p_wraps.map(({ epoch, sealed }) => ({ groupId: p_group_id, epoch, sealed })),
    ),
    pending: [],
    epochs: groups.map((created) => ({
      groupId: created.p_group_id,
      epoch: 1,
      creatorId: ME,
      creatorGeneration: created.p_creator_generation,
      commitment: created.p_commitment,
      signature: created.p_signature,
    })),
  };
}

function answer(name: string, args: Args): unknown {
  switch (name) {
    case "create_group":
      return storeGroup(args);
    case "delete_group":
      server.delete(args.p_group_id);
      deletedIds.add(args.p_group_id);
      return { groupId: args.p_group_id };
    case "set_group_avatar": {
      const group = server.get(args.p_group_id);
      if (group?.profile.revision !== args.p_expected_profile_revision) throw new RequestError("stale_version");
      group.profile = { epoch: 1, revision: group.profile.revision + 1, ct: args.p_profile_ct };
      return null;
    }
    case "get_group_ledger_metadata":
      return metadata(args.p_group_id);
    case "get_ledger_since": {
      const others = server.get(args.p_group_id)?.others ?? [];
      const facts = [ME, ...others.map(({ id }) => id)].map((userId, index) => ({
        kind: "membership",
        seq: index + 1,
        groupId: args.p_group_id,
        userId,
        change: "accepted",
        createdAt: AT,
      }));
      return { facts: facts.slice(args.p_after_seq), ledgerVersion: facts.length, hasMore: false };
    }
    case "get_my_keyring_state":
      return keyring();
    case "get_account_keys":
      return [keyRow({ userId: ME, generation: 1, keys })].filter(({ userId }) => args.p_user_ids.includes(userId));
    case "list_open_assignment_rooms":
      return { rooms: [] };
    default:
      throw new RequestError("unknown", { message: `unexpected rpc: ${name}` });
  }
}

function serve(name: string, args: Args): unknown {
  const reply = answer(name, args);
  if (name === "create_group" || name === "get_group_ledger_metadata") {
    const failure = failures[name].shift();
    if (failure) throw new RequestError(failure);
  }
  return reply;
}

beforeEach(async () => {
  await resetKeysTest();
  await wipeLedgerCache();
  invalidateReadAttempts();
  useAppStore.getState().reset();
  useAppStore.setState({ me: zuleide, hydrated: true });
  keys = await useLocalAccount();
  server = new Map();
  deletedIds = new Set();
  failures = { create_group: [], get_group_ledger_metadata: [] };
  metadataRead = null;
  vi.mocked(rpc).mockImplementation(async (name: string, args: unknown, decode: DecodeFn) => {
    if (name === "get_group_ledger_metadata") await metadataRead;
    const decoded = decode(serve(name, args as Args));
    if (!decoded.ok) throw new RequestError("invalid_wire", { cause: decoded.issue });
    return decoded.value;
  });
  vi.mocked(rpcVoid).mockImplementation(async (name: string, args: unknown) => {
    serve(name, args as Args);
  });
});

function openForm(): () => void {
  const { unmount } = render(<GroupsListContent />);
  fireEvent.click(screen.getByRole("button", { name: "Novo grupo" }));
  return unmount;
}

function typeName(name: string): void {
  fireEvent.change(screen.getByRole("textbox", { name: "Nome do grupo" }), { target: { value: name } });
}

async function tapCreate(): Promise<void> {
  const form = screen.getByRole("textbox", { name: "Nome do grupo" }).closest("div");
  if (form === null) throw new Error("the new group form is not open");
  const button = within(form).getByRole("button", { name: "Criar grupo" });
  await waitFor(() => expect(button).toBeEnabled(), SOON);
  fireEvent.click(button);
}

async function expectRefusal(times: number, message = NO_ANSWER): Promise<void> {
  await waitFor(() => expect(toastError).toHaveBeenCalledTimes(times), SOON);
  expect(toastError).toHaveBeenLastCalledWith(message);
}

async function expectOpened(name: string): Promise<void> {
  await waitFor(() => expect(router.push).toHaveBeenCalledTimes(1), SOON);
  const [[path]] = router.push.mock.calls;
  const groupId = String(path).replace("/app/groups/", "");
  expect([...server.keys()]).toContain(groupId);
  expect(useAppStore.getState().groups[groupId]?.group.name).toBe(name);
}

it("makes one group when the answer is lost and Criar grupo is tapped again", async () => {
  failures.create_group = ["network"];
  openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  expect(server.size).toBe(1);

  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(server.size).toBe(1);
});

it("makes one group when it was stored but could not be read", async () => {
  failures.get_group_ledger_metadata = ["network"];
  openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);

  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(server.size).toBe(1);
});

it("gives the one group the name corrected after the answer was lost", async () => {
  failures.create_group = ["network"];
  openForm();
  typeName("Qadra do Benê");
  await tapCreate();
  await expectRefusal(1);

  typeName("Quadra do Benê");
  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(server.size).toBe(1);
});

it("goes back to the first name when the correction was stored but could not be read", async () => {
  failures = { create_group: ["network"], get_group_ledger_metadata: [null, "network"] };
  openForm();
  typeName("Churras");
  await tapCreate();
  await expectRefusal(1);
  typeName("Churrasco");
  await tapCreate();
  await expectRefusal(2);

  typeName("Churras");
  await tapCreate();

  await expectOpened("Churras");
  expect(server.size).toBe(1);
});

it("makes one group when the person leaves Grupos after the lost answer and tries again", async () => {
  failures.create_group = ["network"];
  const leave = openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  leave();

  openForm();
  typeName("Quadra do Benê");
  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(server.size).toBe(1);
});

it("makes one group when the form opened again loses its answer too and then the name is corrected", async () => {
  failures.create_group = ["network", "network"];
  openForm();
  typeName("Qadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  fireEvent.click(screen.getByRole("button", { name: "Fechar criação de grupo" }));
  fireEvent.click(screen.getByRole("button", { name: "Novo grupo" }));
  typeName("Qadra do Benê");
  await tapCreate();
  await expectRefusal(2);

  typeName("Quadra do Benê");
  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(server.size).toBe(1);
});

it("makes no group for the account that signed in while the lost one was being looked up", async () => {
  failures.create_group = ["network"];
  await expect(createGroup("Quadra do Benê", "form-1")).rejects.toMatchObject({ code: "network" });
  const [lostId] = server.keys();
  deletedIds.add(lostId);
  server.clear();
  const read = Promise.withResolvers<void>();
  metadataRead = read.promise;
  const retry = createGroup("Quadra do Benê", "form-1");
  await waitFor(
    () => expect(rpc).toHaveBeenCalledWith("get_group_ledger_metadata", expect.anything(), expect.anything()),
    SOON,
  );

  startNewSession();
  read.resolve();

  await expect(retry).rejects.toMatchObject({ code: "unauthenticated" });
  expect(server.size).toBe(0);
});

it("makes one group when the session expires between the lost answer and the last try", async () => {
  failures.create_group = ["network", "unauthenticated"];
  openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  await tapCreate();
  await expectRefusal(2, "Sua sessão expirou. É preciso entrar de novo.");

  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(server.size).toBe(1);
});

async function loseTheAnswerAndSeeTheGroupListed(): Promise<string> {
  failures.create_group = ["network"];
  openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  const [groupId] = server.keys();
  await act(() => loadGroup(groupId));
  expect(screen.getByRole("link", { name: /Quadra do Benê/ })).toBeInTheDocument();
  return groupId;
}

it("opens the listed group when Criar grupo is tapped again with the same name", async () => {
  const groupId = await loseTheAnswerAndSeeTheGroupListed();

  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect([...server.keys()]).toEqual([groupId]);
});

it("makes a new group on the first tap after the one whose answer was lost is deleted", async () => {
  const deletedId = await loseTheAnswerAndSeeTheGroupListed();
  await act(() => deleteGroup(deletedId));

  typeName("Rancho da Zuleide");
  await tapCreate();

  await expectOpened("Rancho da Zuleide");
  expect(toastError).toHaveBeenCalledTimes(1);
  expect(server.size).toBe(1);
});

it("makes a second group with the same name once someone joined the first one", async () => {
  const firstId = await loseTheAnswerAndSeeTheGroupListed();
  server.get(firstId)?.others.push(benedito);
  await act(() => loadGroup(firstId));

  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(router.push).not.toHaveBeenCalledWith(`/app/groups/${firstId}`);
  expect(server.size).toBe(2);
});

it("makes a second group for another name once the first one is in the list", async () => {
  const firstId = await loseTheAnswerAndSeeTheGroupListed();

  typeName("Rancho da Zuleide");
  await tapCreate();

  await expectOpened("Rancho da Zuleide");
  expect(server.size).toBe(2);
  expect(useAppStore.getState().groups[firstId]?.group.name).toBe("Quadra do Benê");
});

it("makes a second group for another name typed in a form opened again", async () => {
  failures.create_group = ["network"];
  openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  const [firstId] = server.keys();

  fireEvent.click(screen.getByRole("button", { name: "Fechar criação de grupo" }));
  fireEvent.click(screen.getByRole("button", { name: "Novo grupo" }));
  typeName("Rancho da Zuleide");
  await tapCreate();

  await expectOpened("Rancho da Zuleide");
  expect(server.size).toBe(2);
  expect(server.get(firstId)?.profile.revision).toBe(1);
});

it("keeps the one group when a corrected name is too long and then shortened", async () => {
  failures.create_group = ["network"];
  openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  typeName("Q".repeat(81));
  await tapCreate();
  await expectRefusal(2, "Alguns dados estão inválidos.");

  typeName("Rancho da Zuleide");
  await tapCreate();

  await expectOpened("Rancho da Zuleide");
  expect(server.size).toBe(1);
});

it("keeps the one group when its retry is refused as invalid but the group is there", async () => {
  failures.create_group = ["network", "invalid_argument"];
  openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  await tapCreate();
  await expectRefusal(2, "Alguns dados estão inválidos.");

  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(server.size).toBe(1);
});

it("keeps the one group when its retry is refused and the group cannot be read", async () => {
  failures = { create_group: ["network", "invalid_argument"], get_group_ledger_metadata: ["network"] };
  openForm();
  typeName("Quadra do Benê");
  await tapCreate();
  await expectRefusal(1);
  await tapCreate();
  await expectRefusal(2);

  await tapCreate();

  await expectOpened("Quadra do Benê");
  expect(server.size).toBe(1);
});
