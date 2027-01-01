import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useRoomStore } from "@/rooms/application/room-store";
import { resetRoomEdits } from "@/rooms/application/save-item-edits";
import type { RoomClaim, RoomItem, RoomView } from "@/rooms/domain/room";
import { rememberRoomGuide } from "@/rooms/infrastructure/room-guide-storage";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { stubWebAnimations } from "@/test/web-animations";
import { RoomPageClient } from "./room-page-client";

const mocks = vi.hoisted(() => ({
  load: vi.fn(),
  claim: vi.fn(),
  setItemClaims: vi.fn(),
  shareMember: vi.fn(),
  moveMember: vi.fn(),
  switchSplitMode: vi.fn(),
  splitLeftovers: vi.fn(),
  close: vi.fn(),
  cancel: vi.fn(),
  removeParticipant: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn(), push: vi.fn() }) }));
vi.mock("@/store/app-store", () => {
  const store = (selector: (state: { me: null }) => unknown) => selector({ me: null });
  store.persist = { rehydrate: () => Promise.resolve() };
  return { useAppStore: store };
});
vi.mock("@/account/application/sign-in-listener", () => ({ attachAuthListener: () => () => undefined }));
vi.mock("@/rooms/application/watch-room", () => ({ startRoomRealtime: () => () => undefined }));
vi.mock("@/rooms/application/room-invite", () => ({ getRoomJoinToken: () => null, captureRoomLink: () => null }));
vi.mock("@/rooms/infrastructure/room-credentials", () => ({ getRoomMemberToken: () => null }));
vi.mock("@/rooms/application/load-room", () => ({ loadRoom: mocks.load }));
vi.mock("@/rooms/application/claim-item", () => ({
  setRoomClaim: mocks.claim,
  setRoomItemClaims: mocks.setItemClaims,
  setRoomShareMember: mocks.shareMember,
  moveRoomShareMember: mocks.moveMember,
  setRoomItemSplitMode: mocks.switchSplitMode,
}));
vi.mock("@/rooms/application/divide-leftovers", () => ({ splitRoomLeftovers: mocks.splitLeftovers }));
vi.mock("@/rooms/application/close-room", () => ({ closeRoom: mocks.close, cancelRoom: mocks.cancel }));
vi.mock("@/rooms/application/remove-participant", () => ({ removeRoomParticipant: mocks.removeParticipant }));

const ROOM_ID = "00000000-0000-4000-8000-000000000001";

stubWebAnimations();

function item(id: string, description: string, ordinal: number, patch: Partial<RoomItem> = {}): RoomItem {
  return {
    id,
    ordinal,
    revision: 2,
    description,
    quantityMilliunits: 1_000,
    unitPriceCents: 1_000,
    totalPriceCents: 1_000,
    splitMode: "shared",
    ...patch,
  };
}

const PLATE = item("plate", "Prato", 0);
const BEER = item("beer", "Cerveja", 1);
const DRAFTS = item("drafts", "Chope", 0, { quantityMilliunits: 4_000, totalPriceCents: 4_000, splitMode: "per_unit" });

function held(itemId: string, participantId: string, ticks = 120_000): RoomClaim {
  return { itemId, participantId, ticks };
}

function room(
  options: { role?: RoomView["role"]; self?: string; items?: RoomItem[]; claims?: RoomClaim[] } = {},
): RoomView {
  const { role = "host", self = "ana", items = [PLATE], claims = [] } = options;
  const person = (id: string, ordinal: number, displayName: string) => ({
    id,
    ordinal,
    displayName,
    avatarUrl: null,
    isGuest: true,
    removed: false,
    erased: false,
    done: false,
  });
  const snapshot = {
    id: ROOM_ID,
    revision: 4,
    status: "open" as const,
    title: "Bar da esquina",
    occurredOn: "2026-09-19",
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
    discountCents: 0,
    totalCents: items.reduce((sum, entry) => sum + entry.totalPriceCents, 0),
    selfParticipantId: self,
    items,
    participants: [person("ana", 0, "Ana"), person("bia", 1, "Bia")],
    claims,
    topic: null,
  };
  return role === "participant"
    ? { role, room: snapshot }
    : { role, room: snapshot, groupTarget: { kind: "new", name: "Bar" }, participantRefs: [] };
}

function server(): RoomView {
  const view = useRoomStore.getState().rooms[ROOM_ID]?.view;
  if (!view) throw new Error("room not loaded");
  return view;
}

function commit(
  itemId: string,
  claims: (current: RoomClaim[]) => RoomClaim[],
  patch: Partial<RoomItem> = {},
): RoomView {
  const view = server();
  const next: RoomView = {
    ...view,
    room: {
      ...view.room,
      revision: view.room.revision + 1,
      items: view.room.items.map((entry) =>
        entry.id === itemId ? { ...entry, ...patch, revision: entry.revision + 1 } : entry,
      ),
      claims: claims(view.room.claims),
    },
  };
  act(() => {
    useRoomStore.getState().install(next);
  });
  return next;
}

function setMember({ itemId, participantId, member }: { itemId: string; participantId: string; member: boolean }) {
  return commit(itemId, (claims) => {
    const others = claims.filter((claim) => claim.itemId === itemId && claim.participantId !== participantId);
    const ids = [...others.map((claim) => claim.participantId), ...(member ? [participantId] : [])];
    const rest = claims.filter((claim) => claim.itemId !== itemId);
    return [...rest, ...ids.map((id) => held(itemId, id, 120_000 / ids.length))];
  });
}

function divide({ items, participantIds }: { items: { itemId: string }[]; participantIds: string[] }) {
  let view = server();
  for (const { itemId } of items) {
    view = commit(itemId, (claims) => [
      ...claims,
      ...participantIds.map((id) => held(itemId, id, 120_000 / participantIds.length)),
    ]);
  }
  return view;
}

async function open(view: RoomView) {
  mocks.load.mockImplementation(async () => {
    useRoomStore.getState().install(view);
    useRoomStore.getState().setConnected(ROOM_ID, true);
  });
  render(<RoomPageClient roomId={ROOM_ID} />);
  await screen.findByRole("list", { name: "Itens" });
  return userEvent.setup();
}

function footer() {
  return within(screen.getByRole("contentinfo"));
}

function leaving(): boolean {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

beforeEach(() => {
  rememberRoomGuide("host");
  resetRoomEdits();
  useRoomStore.getState().reset();
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.shareMember.mockImplementation(async (input) => setMember(input));
  mocks.moveMember.mockImplementation(async ({ fromItemId, toItemId, participantId }) => {
    setMember({ itemId: fromItemId, participantId, member: false });
    return setMember({ itemId: toItemId, participantId, member: true });
  });
  mocks.splitLeftovers.mockImplementation(async (input) => divide(input));
});

describe("RoomPageClient picks", () => {
  it("marks an item for the host with one tap before the server answers", async () => {
    mocks.shareMember.mockReturnValue(new Promise(() => undefined));
    const user = await open(room());
    expect(leaving()).toBe(false);

    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    expect(screen.getByRole("button", { name: "Tirar Prato" })).toHaveAttribute("aria-pressed", "true");
    expect(mocks.shareMember).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      itemId: "plate",
      participantId: "ana",
      member: true,
    });
    expect(leaving()).toBe(true);
  });

  it("shows two guests as different animals, even when both came in with the same one", async () => {
    const [joao, lu] = ["9f1c3a2e-0000-4000-8000-000000000001", "9f1c3a2e-0000-4000-8000-000000000006"];
    const view = room();
    const [ana, bia] = view.room.participants;
    const participants = [
      ana,
      { ...bia, id: joao, displayName: "João" },
      { ...bia, id: lu, ordinal: 2, displayName: "Lu" },
    ];
    await open({ ...view, room: { ...view.room, participants } });
    const animal = (name: string) => screen.getByRole("button", { name }).querySelector("img")?.getAttribute("src");

    expect(animal("João")).toBe("/guest-animals/rabbit.svg");
    expect(animal("Lu")).toBe("/guest-animals/sea-turtle.svg");
  });

  it("marks an item for the one person lit in the rail", async () => {
    const user = await open(room());

    await user.click(screen.getByRole("button", { name: "Bia" }));
    await user.click(screen.getByRole("button", { name: "Você" }));
    await user.click(screen.getByRole("button", { name: "Marcar Prato para Bia" }));

    expect(mocks.shareMember).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      itemId: "plate",
      participantId: "bia",
      member: true,
    });
    await waitFor(() => expect(leaving()).toBe(false));
  });

  it("joins a taken item from the guest's own row", async () => {
    const user = await open(room({ role: "participant", self: "bia", claims: [held("plate", "ana")] }));

    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    expect(mocks.shareMember).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      itemId: "plate",
      participantId: "bia",
      member: true,
    });
    expect(screen.getByRole("button", { name: "Tirar Prato" })).toBeInTheDocument();
  });

  it.each([
    [360_000, "Não está mais disponível. Sobrou 1."],
    [480_000, "Alguém pegou antes de você."],
  ])("tells a guest what remains when someone else took the units", async (takenTicks, message) => {
    mocks.claim.mockImplementation(async () => {
      commit("drafts", () => [held("drafts", "ana", takenTicks)]);
      throw new RequestError("item_unavailable");
    });
    const user = await open(room({ role: "participant", self: "bia", items: [DRAFTS] }));

    await user.click(screen.getByRole("button", { name: "Somar 1 Chope" }));

    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("asks the guest to call the host on an unevenly split item", async () => {
    const user = await open(
      room({
        role: "participant",
        self: "bia",
        items: [{ ...PLATE, splitMode: "per_unit" }],
        claims: [held("plate", "ana")],
      }),
    );

    await user.click(screen.getByRole("button", { name: "Prato já está dividido" }));

    expect(screen.getByText("Esse item já está dividido. Peça pra Ana incluir você.")).toBeInTheDocument();
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it("says every unit has an owner", async () => {
    const user = await open(room({ items: [DRAFTS], claims: [held("drafts", "bia", 480_000)] }));

    await user.click(screen.getByRole("button", { name: "Chope: todas as unidades já têm dono" }));

    expect(screen.getByText("Todas as unidades já têm dono.")).toBeInTheDocument();
  });

  it("takes a person off the open item when their face is turned off in the rail", async () => {
    const user = await open(room({ claims: [held("plate", "ana", 60_000), held("plate", "bia", 60_000)] }));
    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));
    expect(screen.getByRole("slider", { name: "Sua parte em Prato" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Bia" }));

    expect(screen.queryByRole("slider")).not.toBeInTheDocument();
    expect(screen.getByRole("group", { name: "Divisão de Prato" })).toBeInTheDocument();
    expect(mocks.shareMember).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      itemId: "plate",
      participantId: "bia",
      member: false,
    });
  });

  it("saves an adjusted split without a save button", async () => {
    mocks.switchSplitMode.mockImplementation(async () =>
      commit("plate", (claims) => claims, { splitMode: "per_unit" }),
    );
    mocks.setItemClaims.mockImplementation(async ({ shares }: { shares: { participantId: string; ticks: number }[] }) =>
      commit("plate", () => shares.map(({ participantId, ticks }) => held("plate", participantId, ticks))),
    );
    const user = await open(room({ claims: [held("plate", "ana", 60_000), held("plate", "bia", 60_000)] }));

    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));
    fireEvent.change(screen.getByRole("slider", { name: "Sua parte em Prato" }), { target: { value: "70" } });
    expect(screen.queryByRole("button", { name: /Salvar/ })).not.toBeInTheDocument();
    expect(mocks.switchSplitMode).not.toHaveBeenCalled();

    await waitFor(() =>
      expect(mocks.setItemClaims).toHaveBeenCalledWith({
        roomId: ROOM_ID,
        itemId: "plate",
        expectedItemRevision: 3,
        shares: [
          { participantId: "ana", ticks: 84_000 },
          { participantId: "bia", ticks: 36_000 },
        ],
      }),
    );
  });

  it("treats a slider back at half as equal parts", async () => {
    mocks.switchSplitMode.mockImplementation(async () =>
      commit("plate", () => [held("plate", "ana", 60_000), held("plate", "bia", 60_000)], { splitMode: "shared" }),
    );
    const user = await open(
      room({
        items: [{ ...PLATE, splitMode: "per_unit" }],
        claims: [held("plate", "ana", 84_000), held("plate", "bia", 36_000)],
      }),
    );

    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));
    fireEvent.change(screen.getByRole("slider", { name: "Sua parte em Prato" }), { target: { value: "50" } });

    await waitFor(() =>
      expect(mocks.switchSplitMode).toHaveBeenCalledWith({
        roomId: ROOM_ID,
        itemId: "plate",
        expectedItemRevision: 2,
        splitMode: "shared",
      }),
    );
    expect(mocks.setItemClaims).not.toHaveBeenCalled();
  });

  it("warns when the item changed while the host adjusted it", async () => {
    const user = await open(room({ claims: [held("plate", "ana", 60_000), held("plate", "bia", 60_000)] }));

    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));
    fireEvent.change(screen.getByRole("slider", { name: "Sua parte em Prato" }), { target: { value: "70" } });
    commit("plate", (claims) => claims);

    expect(await screen.findByText("A divisão mudou enquanto você ajustava. Confira.")).toBeInTheDocument();
    expect(mocks.switchSplitMode).not.toHaveBeenCalled();
  });

  it("shows the server's reason for any other rejection", async () => {
    mocks.shareMember.mockRejectedValue(new RequestError("room_closed"));
    mocks.load.mockResolvedValue(undefined);
    const user = await open(room());

    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    expect(await screen.findByText(requestErrorMessage(new RequestError("room_closed")))).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Marcar Prato" })).toHaveAttribute("aria-pressed", "false");
  });

  it("adds no notice on top of the removed access", async () => {
    mocks.shareMember.mockRejectedValue(new RequestError("invalid_token"));
    const user = await open(room({ role: "participant", self: "bia" }));
    mocks.load.mockImplementation(async () => {
      useRoomStore.getState().remove(ROOM_ID);
      throw new RequestError("invalid_token");
    });

    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    expect(
      await screen.findByText("Seu acesso foi removido. Peça um link novo a quem criou a sala."),
    ).toBeInTheDocument();
    expect(screen.queryByText(requestErrorMessage(new RequestError("invalid_token")))).not.toBeInTheDocument();
  });

  it("says edits wait while a save has no network", async () => {
    mocks.shareMember.mockRejectedValueOnce(new RequestError("network"));
    const user = await open(room());

    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    expect(await screen.findByText("Sem conexão. Suas escolhas serão salvas quando voltar.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Tirar Prato" })).toBeInTheDocument();
    expect(leaving()).toBe(true);
    await waitFor(() => expect(screen.queryByText(/Sem conexão/)).not.toBeInTheDocument(), { timeout: 3_000 });
  });

  it("divides the rest among everyone at the revisions on screen", async () => {
    const user = await open(room({ items: [PLATE, { ...BEER, revision: 7 }] }));

    await user.click(footer().getByRole("button", { name: "Dividir o resto por 2" }));

    expect(mocks.splitLeftovers).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      items: [
        { itemId: "plate", expectedItemRevision: 2 },
        { itemId: "beer", expectedItemRevision: 7 },
      ],
      participantIds: ["ana", "bia"],
    });
    expect(await screen.findByText("O resto foi dividido entre todos.")).toBeInTheDocument();
    expect(footer().getByRole("button", { name: "Fechar conta" })).toBeInTheDocument();
  });

  it("puts the leftovers back when the host undoes", async () => {
    const user = await open(room({ items: [PLATE, BEER] }));
    await user.click(footer().getByRole("button", { name: "Dividir o resto por 2" }));

    await user.click(await screen.findByRole("button", { name: "Desfazer" }));

    expect(footer().getByText("Sem dono")).toBeInTheDocument();
    await waitFor(() => expect(mocks.shareMember).toHaveBeenCalledTimes(4));
    await waitFor(() => expect(server().room.claims).toEqual([]));
    expect(screen.queryByText("Alguns itens mudaram e ficaram como estão.")).not.toBeInTheDocument();
  });

  it("says which undo left items alone", async () => {
    const user = await open(room({ items: [PLATE, BEER] }));
    await user.click(footer().getByRole("button", { name: "Dividir o resto por 2" }));
    await screen.findByText("O resto foi dividido entre todos.");
    commit("beer", () => [held("beer", "bia")]);

    await user.click(screen.getByRole("button", { name: "Desfazer" }));

    expect(screen.getByText("Alguns itens mudaram e ficaram como estão.")).toBeInTheDocument();
  });

  it("stops the division when the leftovers changed while saving", async () => {
    const write = Promise.withResolvers<void>();
    mocks.shareMember.mockImplementation(async (input) => {
      await write.promise;
      commit("beer", () => [held("beer", "bia")]);
      return setMember(input);
    });
    const user = await open(room({ items: [PLATE, BEER, item("fries", "Batata", 2)] }));
    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    await user.click(footer().getByRole("button", { name: "Dividir o resto por 2" }));
    await act(async () => write.resolve());

    expect(await screen.findByText("A sala mudou. Confira o que está sem dono.")).toBeInTheDocument();
    expect(mocks.splitLeftovers).not.toHaveBeenCalled();
  });

  it("shows Dividindo… until the division settles", async () => {
    mocks.splitLeftovers.mockReturnValue(new Promise(() => undefined));
    const user = await open(room());

    await user.click(footer().getByRole("button", { name: "Dividir o resto por 2" }));

    expect(footer().getByRole("button", { name: "Dividindo…" })).toBeDisabled();
  });

  it("waits for pending edits before closing the bill", async () => {
    const write = Promise.withResolvers<void>();
    mocks.shareMember.mockImplementation(async (input) => {
      await write.promise;
      return setMember(input);
    });
    mocks.close.mockResolvedValue(undefined);
    const user = await open(room({ items: [PLATE, BEER], claims: [held("beer", "bia")] }));
    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    await user.click(footer().getByRole("button", { name: "Fechar conta" }));
    expect(footer().getByRole("button", { name: "Fechando…" })).toBeDisabled();
    expect(mocks.close).not.toHaveBeenCalled();
    await act(async () => write.resolve());

    await waitFor(() => expect(mocks.close).toHaveBeenCalledWith({ roomId: ROOM_ID, expectedRevision: 5 }));
  });

  const LEFTOVERS_TEXT = "A sala mudou. Confira o que está sem dono.";
  const HALVED = [held("plate", "ana", 60_000), held("plate", "bia", 60_000)];

  async function dragThenHaveSomeoneElseMoveTheItem(footerButton: string, view: RoomView) {
    const user = await open(view);
    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));
    fireEvent.change(screen.getByRole("slider", { name: "Sua parte em Prato" }), { target: { value: "90" } });
    await user.click(footer().getByRole("button", { name: footerButton }));
    commit("plate", (claims) => claims);
  }

  it("does not close the bill after the host's split was dropped", async () => {
    await dragThenHaveSomeoneElseMoveTheItem("Fechar conta", room({ claims: HALVED }));

    expect(await screen.findByText("A divisão mudou enquanto você ajustava. Confira.")).toBeInTheDocument();
    await waitFor(() => expect(footer().getByRole("button", { name: "Fechar conta" })).toBeEnabled());
    expect(mocks.close).not.toHaveBeenCalled();
  });

  it("does not divide the rest after the host's split was dropped", async () => {
    await dragThenHaveSomeoneElseMoveTheItem("Dividir o resto por 2", room({ items: [PLATE, BEER], claims: HALVED }));

    expect(await screen.findByText("A divisão mudou enquanto você ajustava. Confira.")).toBeInTheDocument();
    await waitFor(() => expect(footer().getByRole("button", { name: "Dividir o resto por 2" })).toBeEnabled());
    expect(mocks.splitLeftovers).not.toHaveBeenCalled();
  });

  it.each([
    ["Fechar conta", () => room({ claims: [held("plate", "ana")] }), mocks.close],
    ["Dividir o resto por 2", () => room(), mocks.splitLeftovers],
  ])("says the room changed when %s meets a newer room", async (button, view, write) => {
    write.mockRejectedValue(new RequestError("stale_version"));
    const user = await open(view());

    await user.click(footer().getByRole("button", { name: button }));

    expect(await screen.findByText(LEFTOVERS_TEXT)).toBeInTheDocument();
    expect(screen.queryByText(requestErrorMessage(new RequestError("stale_version")))).not.toBeInTheDocument();
  });

  it("does not divide by more people than the button showed", async () => {
    const write = Promise.withResolvers<void>();
    mocks.shareMember.mockImplementation(async (input) => {
      await write.promise;
      const next = setMember(input);
      const [first] = next.room.participants;
      act(() => {
        useRoomStore.getState().install({
          ...next,
          room: {
            ...next.room,
            revision: next.room.revision + 1,
            participants: [...next.room.participants, { ...first, id: "caio", ordinal: 2, displayName: "Caio" }],
          },
        });
      });
      return next;
    });
    const user = await open(room({ items: [PLATE, BEER] }));
    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    await user.click(footer().getByRole("button", { name: "Dividir o resto por 2" }));
    await act(async () => write.resolve());

    expect(await screen.findByText(LEFTOVERS_TEXT)).toBeInTheDocument();
    expect(mocks.splitLeftovers).not.toHaveBeenCalled();
  });

  it("keeps the cancel question open with the error when cancelling fails", async () => {
    mocks.cancel.mockRejectedValueOnce(new RequestError("network"));
    const user = await open(room());

    await user.click(screen.getByRole("button", { name: "Mais" }));
    await user.click(screen.getByRole("button", { name: "Cancelar sala" }));
    const question = await screen.findByRole("alertdialog", { name: "Cancelar a sala?" });
    await user.click(within(question).getByRole("button", { name: "Cancelar sala" }));

    expect(await within(question).findByRole("alert")).toBeInTheDocument();
    expect(within(question).getByRole("button", { name: "Cancelar sala" })).toBeEnabled();
  });

  it("cancels the room at the revision left by its own save", async () => {
    const write = Promise.withResolvers<void>();
    mocks.shareMember.mockImplementation(async (input) => {
      await write.promise;
      return setMember(input);
    });
    mocks.cancel.mockResolvedValue(undefined);
    const user = await open(room());
    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));

    await user.click(screen.getByRole("button", { name: "Mais" }));
    await user.click(screen.getByRole("button", { name: "Cancelar sala" }));
    const question = await screen.findByRole("alertdialog", { name: "Cancelar a sala?" });
    await user.click(within(question).getByRole("button", { name: "Cancelar sala" }));
    expect(mocks.cancel).not.toHaveBeenCalled();
    await act(async () => write.resolve());

    await waitFor(() => expect(mocks.cancel).toHaveBeenCalledWith({ roomId: ROOM_ID, expectedRevision: 5 }));
  });

  const HALF_EACH = () => [held("plate", "ana", 60_000), held("plate", "bia", 60_000)];
  const pendingPlate = () => useRoomStore.getState().rooms[ROOM_ID].edits.plate;

  it("takes back one slider drag at a time", async () => {
    mocks.switchSplitMode.mockReturnValue(new Promise(() => undefined));
    const user = await open(room({ claims: HALF_EACH() }));
    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));
    const slider = screen.getByRole("slider", { name: "Sua parte em Prato" });
    fireEvent.change(slider, { target: { value: "70" } });
    fireEvent.pointerUp(slider);
    fireEvent.change(slider, { target: { value: "80" } });
    fireEvent.pointerUp(slider);

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(pendingPlate()).toMatchObject({
      kind: "split",
      shares: [
        { participantId: "ana", ticks: 84_000 },
        { participantId: "bia", ticks: 36_000 },
      ],
    });

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(pendingPlate()).toBeUndefined();
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
  });

  it("does not undo a drag over somebody who left the item meanwhile", async () => {
    mocks.switchSplitMode.mockReturnValue(new Promise(() => undefined));
    const user = await open(room({ claims: HALF_EACH() }));
    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));
    fireEvent.change(screen.getByRole("slider", { name: "Sua parte em Prato" }), { target: { value: "70" } });
    commit("plate", () => [held("plate", "ana")]);

    await user.click(screen.getByRole("button", { name: "Desfazer" }));

    expect(screen.getByText("Alguns itens mudaram e ficaram como estão.")).toBeInTheDocument();
    expect(pendingPlate()?.kind).not.toBe("members");
    expect(mocks.shareMember).not.toHaveBeenCalled();
  });

  it("keeps the newer split when another phone moved it before equal parts arrived", async () => {
    mocks.switchSplitMode.mockImplementation(async () => {
      commit("plate", () => [held("plate", "ana", 96_000), held("plate", "bia", 24_000)]);
      throw new RequestError("stale_version");
    });
    const user = await open(
      room({
        items: [{ ...PLATE, splitMode: "per_unit" }],
        claims: [held("plate", "ana", 84_000), held("plate", "bia", 36_000)],
      }),
    );
    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));

    await user.click(screen.getByRole("button", { name: "Dividir igual" }));

    expect(await screen.findByText("A divisão mudou enquanto você ajustava. Confira.")).toBeInTheDocument();
    expect(mocks.switchSplitMode).toHaveBeenCalledTimes(1);
  });

  it("frees the unit the pick ended up on after somebody else reached the first", async () => {
    const juices = [item("juice-1", "Suco", 0), item("juice-2", "Suco", 1)];
    mocks.shareMember.mockImplementationOnce(async (input) => {
      commit("juice-1", () => [held("juice-1", "ana")]);
      return setMember(input);
    });
    const user = await open(room({ role: "participant", self: "bia", items: juices }));
    const owners = () =>
      server()
        .room.claims.map((claim) => `${claim.itemId} ${claim.participantId}`)
        .sort();
    await user.click(screen.getByRole("button", { name: "Somar 1 Suco" }));
    await waitFor(() => expect(owners()).toEqual(["juice-1 ana", "juice-2 bia"]));

    await user.click(screen.getByRole("button", { name: "Desfazer" }));

    await waitFor(() => expect(owners()).toEqual(["juice-1 ana"]));
    expect(screen.queryByText("Alguns itens mudaram e ficaram como estão.")).not.toBeInTheDocument();
  });

  const FRIES = item("fries", "Batata", 2);

  async function tapDivideAndTapAgain() {
    const answer = Promise.withResolvers<void>();
    mocks.splitLeftovers.mockImplementation(async (input) => {
      await answer.promise;
      return divide(input);
    });
    const user = await open(room({ items: [PLATE, BEER, FRIES] }));
    await user.click(screen.getByRole("button", { name: "Marcar Prato" }));
    await user.click(footer().getByRole("button", { name: "Dividir o resto por 2" }));
    await waitFor(() => expect(mocks.splitLeftovers).toHaveBeenCalled());
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Tirar Prato" }));
    return { user, answer };
  }

  it("takes back a tap made while the division was on the way before the division", async () => {
    const { user, answer } = await tapDivideAndTapAgain();
    await act(async () => answer.resolve());
    await screen.findByText("O resto foi dividido entre todos.");

    await user.click(screen.getByRole("button", { name: "Desfazer" }));

    expect(screen.getByRole("button", { name: "Tirar Prato" })).toBeInTheDocument();
    expect(server().room.claims.filter((claim) => claim.itemId === "beer")).toHaveLength(2);
  });

  it("forgets the division that failed", async () => {
    const { user, answer } = await tapDivideAndTapAgain();
    await act(async () => answer.reject(new RequestError("network")));

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(screen.getByRole("button", { name: "Tirar Prato" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Desfazer" }));

    expect(screen.getByRole("button", { name: "Marcar Prato" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
  });

  it("takes back a tap made after dividing first, then the division", async () => {
    const user = await open(room({ items: [PLATE, BEER] }));
    await user.click(footer().getByRole("button", { name: "Dividir o resto por 2" }));
    await screen.findByRole("button", { name: "Desfazer" });
    mocks.shareMember.mockReturnValue(new Promise(() => undefined));
    await user.click(screen.getByRole("button", { name: "Prato, de você e Bia" }));
    await user.click(screen.getByRole("button", { name: "Bia" }));
    expect(screen.getByRole("button", { name: "Prato, de você" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(screen.getByRole("button", { name: "Prato, de você e Bia" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(footer().getByText("Sem dono")).toBeInTheDocument();
    expect(screen.queryByText("Alguns itens mudaram e ficaram como estão.")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
  });
});
