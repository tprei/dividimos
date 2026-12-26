import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { OpenRoomsCard } from "./group-open-rooms-card";
import type * as FramerMotion from "framer-motion";
import type { RoomClaimer, RoomStatus, OpenRoom, OpenedRoomSummary } from "@/rooms/domain/room";

vi.mock("@/shared/device/haptics", () => ({
  haptics: {
    tap: vi.fn(),
    impact: vi.fn(),
    success: vi.fn(),
    error: vi.fn(),
    selectionChanged: vi.fn(),
  },
}));

vi.mock("framer-motion", async (importOriginal) => ({
  ...(await importOriginal<typeof FramerMotion>()),
  useReducedMotion: () => true,
}));

const viewerId = "bia";
const marina = { id: "marina", handle: "marina", name: "Marina Prado", avatarUrl: null, isBot: false };
const viewer = { id: viewerId, handle: "bia", name: "Bia Lima", avatarUrl: null, isBot: false };

function claimer(id: string, name: string): RoomClaimer {
  return { participantId: `p-${id}`, userId: id, name, avatarUrl: null };
}

const caio = claimer("caio", "Caio Nunes");
const lu = claimer("lu", "Lu Andrade");
const rafa = claimer("rafa", "Rafa Moreira");
const duda = claimer("duda", "Duda Lins");

function room(id: string, overrides: Partial<OpenedRoomSummary & { joined: boolean }> = {}): OpenRoom {
  return {
    id,
    groupId: "g1",
    status: "open",
    revision: 1,
    locked: false,
    title: `Conta ${id}`,
    occurredOn: "2026-09-20",
    totalCents: 12345,
    host: marina,
    createdAt: "2026-09-21T12:00:00Z",
    itemCount: 2,
    ownedItemCount: 0,
    claimers: [],
    expenseId: null,
    joined: false,
    ...overrides,
  };
}

function lockedRoom(id: string, status: RoomStatus = "open"): OpenRoom {
  return {
    id,
    groupId: "g1",
    status,
    revision: 1,
    locked: true,
    host: marina,
    createdAt: "2026-09-21T12:00:00Z",
    itemCount: 2,
    ownedItemCount: 0,
    expenseId: null,
    joined: false,
  };
}

function card(rooms: OpenRoom[], pendingRoomId: string | null = null, onOpenRoom = vi.fn()) {
  return <OpenRoomsCard rooms={rooms} viewerId={viewerId} pendingRoomId={pendingRoomId} onOpenRoom={onOpenRoom} />;
}

function titlesInOrder() {
  return screen.getAllByText(/^Conta r\d$/).map((title) => title.textContent);
}

describe("OpenRoomsCard", () => {
  it("renders nothing when there are no open rooms", () => {
    const { container } = render(card([]));
    expect(container).toBeEmptyDOMElement();
  });

  it("says who opened the bill, how much it is, and opens it from the button", async () => {
    const onOpenRoom = vi.fn();
    const bar = room("r1", { title: "Boteco da Esquina", totalCents: 14234 });
    render(card([bar], null, onOpenRoom));

    expect(screen.getByText("Marina abriu")).toBeInTheDocument();
    expect(screen.getByText("Boteco da Esquina")).toBeInTheDocument();
    expect(screen.getByText(/R\$\s142,34/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Marcar meus itens Boteco da Esquina" }));
    expect(onOpenRoom).toHaveBeenCalledTimes(1);
    expect(onOpenRoom).toHaveBeenCalledWith(bar);
  });

  it("only names the list when there is more than one room", () => {
    const { rerender } = render(card([room("r1")]));
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();

    rerender(card([room("r1"), room("r2")]));
    expect(screen.getByRole("heading", { name: /Salas abertas\s*2/ })).toBeInTheDocument();
  });

  it.each([
    ["one person", [caio], "Caio já marcou"],
    ["three people", [caio, lu, rafa], "Caio, Lu e Rafa já marcaram"],
    ["a crowd", [claimer("marina", "Marina Prado"), caio, lu, rafa, duda], "5 pessoas já marcaram"],
  ])("tells who already marked for %s", (_, claimers, sentence) => {
    render(card([room("r1", { claimers })]));
    expect(screen.getByText(sentence)).toBeInTheDocument();
  });

  it("stays quiet about marks while nobody besides the host has marked", () => {
    const { rerender } = render(card([room("r1")]));
    expect(screen.queryByText(/já marc|com dono/)).not.toBeInTheDocument();

    rerender(card([room("r1", { claimers: [claimer("marina", "Marina Prado")] })]));
    expect(screen.queryByText(/já marc|com dono/)).not.toBeInTheDocument();
  });

  it("tells apart a host and a claimer with the same first name", () => {
    const host = { id: "ana-s", handle: "anas", name: "Ana Souza", avatarUrl: null, isBot: false };
    render(card([room("r1", { host, claimers: [claimer("ana-l", "Ana Lima")] })]));

    expect(screen.getByText("Ana S. abriu")).toBeInTheDocument();
    expect(screen.getByText("Ana L. já marcou")).toBeInTheDocument();
  });

  it.each([
    ["joined the room", room("r1", { joined: true, claimers: [claimer(viewerId, "Bia Lima"), caio] }), "Marina abriu"],
    ["hosts the room", room("r1", { host: viewer }), "Você abriu"],
  ])("offers Ver conta to a viewer who %s", async (_, entry, news) => {
    const onOpenRoom = vi.fn();
    render(card([entry], null, onOpenRoom));

    expect(screen.getByText(news)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Marcar meus itens/ })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Ver conta Conta r1" }));
    expect(onOpenRoom).toHaveBeenCalledWith(entry);
  });

  it("puts the first room left to mark on top and keeps every other room reachable", async () => {
    const onOpenRoom = vi.fn();
    const second = room("r3");
    render(card([room("r1", { joined: true }), room("r2"), second], null, onOpenRoom));

    expect(titlesInOrder()).toEqual(["Conta r2", "Conta r1", "Conta r3"]);
    expect(screen.getByRole("button", { name: "Ver conta Conta r1" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: "Marcar meus itens Conta r3" }));
    expect(onOpenRoom).toHaveBeenCalledWith(second);
  });

  it("shows the wait only on the tapped room and ignores the others", async () => {
    const onOpenRoom = vi.fn();
    render(card([room("r1"), room("r2")], "r1", onOpenRoom));

    const tapped = screen.getByRole("button", { name: "Abrindo… Conta r1" });
    expect(tapped).toBeDisabled();
    expect(tapped).toHaveAttribute("aria-busy", "true");

    const other = screen.getByRole("button", { name: "Marcar meus itens Conta r2" });
    expect(other).toBeDisabled();
    expect(other).not.toHaveAttribute("aria-busy");
    await userEvent.click(other);
    expect(onOpenRoom).not.toHaveBeenCalled();
  });

  it("holds the list still from the tap until the room opens", async () => {
    const before = [room("r1"), room("r2")];
    const after = [room("r1", { joined: true }), room("r2")];
    const { rerender } = render(card(before));
    await userEvent.click(screen.getByRole("button", { name: "Marcar meus itens Conta r1" }));

    rerender(card(after, "r1"));
    expect(titlesInOrder()).toEqual(["Conta r1", "Conta r2"]);
    expect(screen.getByRole("button", { name: "Abrindo… Conta r1" })).toBeInTheDocument();

    rerender(card(after));
    expect(titlesInOrder()).toEqual(["Conta r2", "Conta r1"]);
    expect(screen.getByRole("button", { name: "Ver conta Conta r1" })).toBeEnabled();
  });

  it("shows three rooms until asked for all, then focuses the first new one", async () => {
    render(card([room("r1"), room("r2"), room("r3"), room("r4"), room("r5")]));

    expect(titlesInOrder()).toEqual(["Conta r1", "Conta r2", "Conta r3"]);

    await userEvent.click(screen.getByRole("button", { name: "Ver todas (5)" }));
    const revealed = screen.getByRole("group", { name: "Conta r4" });
    expect(revealed).toHaveFocus();
    expect(within(revealed).getByRole("button", { name: /Marcar meus itens/ })).toBeEnabled();
    expect(screen.getByText("Conta r5")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Ver todas/ })).not.toBeInTheDocument();
  });

  it("keeps a protected room visible without a room-opening action", async () => {
    const user = userEvent.setup();
    const onOpenRoom = vi.fn();
    render(card([lockedRoom("sealed"), room("r2")], null, onOpenRoom));

    await user.click(screen.getByText("Divisão protegida neste aparelho"));
    expect(onOpenRoom).not.toHaveBeenCalled();
    expect(screen.getByText("Criada por Marina")).toBeInTheDocument();
    expect(screen.getAllByRole("button")).toEqual([screen.getByRole("button", { name: "Marcar meus itens Conta r2" })]);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
  });

  it.each([
    ["open", "0 de 2 itens com dono"],
    ["closed", "Em revisão"],
    ["cancelled", "Cancelada"],
  ] as const)("shows public %s status without amounts or claimers", (status, label) => {
    render(card([lockedRoom("sealed", status)]));

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.queryByText(/R\$/)).not.toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /Marcaram itens/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
