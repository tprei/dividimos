import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatThread } from "./chat-thread";
import { useAppStore } from "@/store/app-store";
import type { RoomSummary, OpenedRoomSummary } from "@/rooms/domain/room";
import type { GroupEvent } from "@/conversations/domain/message";
import type { GroupPerson } from "@/groups/domain/event-names";
import type { ChatMessage } from "@/groups/domain/message";
import type { Person } from "@/people/domain/person";

process.env.TZ = "UTC";

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => <a href={href}>{children}</a>,
}));

const meId = "user-1";
const bob: Person = {
  id: "user-2",
  handle: "bob",
  name: "Bob Silva",
  avatarUrl: null,
  isBot: false,
};

function makeMessage(
  overrides: Partial<Omit<ChatMessage, "erased" | "content">> & { content?: string } = {},
): ChatMessage {
  return {
    id: "msg-1",
    clientId: "c-1",
    groupId: "g-1",
    senderId: bob.id,
    content: "Oi Alice",
    erased: false,
    createdAt: "2026-01-01T12:00:00Z",
    sender: bob,
    ...overrides,
  };
}

function makeEvent(overrides: Partial<GroupEvent> = {}): GroupEvent {
  return {
    id: 1,
    groupId: "g-1",
    actorId: bob.id,
    kind: "member_joined",
    expenseId: null,
    settlementId: null,
    subjectUserId: bob.id,
    payload: {},
    createdAt: "2026-01-01T10:00:00Z",
    actor: bob,
    expenseTitle: null,
    ...overrides,
  };
}

const people: Record<string, GroupPerson> = {
  [meId]: { id: meId, name: "Alice Souza", avatarUrl: null, isBot: false, isGuest: false },
  [bob.id]: { ...bob, isGuest: false },
  "user-3": { ...bob, id: "user-3", name: "Carla Dias", isGuest: false },
};
const names: Record<string, string> = { [meId]: "você", [bob.id]: "Bob", "user-3": "Carla" };
const nameOf = (id: string) => names[id] ?? null;
const personOf = (id: string) => people[id] ?? null;

function renderThread(props: Partial<Parameters<typeof ChatThread>[0]> = {}) {
  return render(
    <ChatThread
      groupId="g-1"
      meId={meId}
      messages={[]}
      events={[]}
      settlements={[]}
      nameOf={nameOf}
      personOf={personOf}
      {...props}
    />,
  );
}

/** The sentence a screen shows, whatever its words are wrapped in. */
const sentences = () => screen.getAllByTestId("event-sentence").map((line) => line.textContent);

describe("ChatThread", () => {
  it("renders empty state when there are no items", () => {
    renderThread();
    expect(screen.getByText("Nenhuma mensagem")).toBeDefined();
  });

  it("shows the empty state under the arrivals until someone writes", () => {
    const arrivals = [
      makeEvent({ id: 1, kind: "member_invited", createdAt: "2026-01-01T10:00:00Z" }),
      makeEvent({ id: 2, kind: "member_joined", createdAt: "2026-01-01T10:01:00Z" }),
    ];
    const { unmount } = renderThread({ events: arrivals });
    expect(sentences()).toEqual(["Bob convidou Bob", "Bob entrou no grupo"]);
    expect(screen.getByText("Nenhuma mensagem")).toBeDefined();
    unmount();

    renderThread({ events: arrivals, messages: [makeMessage({ content: "Oi!" })] });
    expect(screen.getByText("Oi!")).toBeDefined();
    expect(screen.queryByText("Nenhuma mensagem")).toBeNull();
  });

  it.each([
    ["the history is still loading", { loading: true, events: [makeEvent({ id: 1, kind: "member_joined" })] }],
    ["older history was not fetched", { hasMore: true, events: [makeEvent({ id: 1, kind: "member_joined" })] }],
    ["the invitation is still pending", { events: [makeEvent({ id: 1, kind: "member_invited" })] }],
    [
      "a member left",
      { events: [makeEvent({ id: 1, kind: "member_joined" }), makeEvent({ id: 2, kind: "member_left" })] },
    ],
  ])("does not claim the chat is empty while %s", (_reason, props) => {
    renderThread(props);
    expect(screen.getByTestId("chat-thread")).toBeDefined();
    expect(screen.queryByText("Nenhuma mensagem")).toBeNull();
  });

  it("shows a chat skeleton instead of the empty state while the history loads", () => {
    renderThread({ loading: true });
    expect(screen.getByRole("status", { name: "Carregando mensagens" })).toBeDefined();
    expect(screen.queryByText("Nenhuma mensagem")).toBeNull();
  });

  it("does not suggest recording a payment when the group's money is hidden", () => {
    renderThread({ moneyHidden: true });
    expect(screen.getByText("Envie uma mensagem para começar a conversa.")).toBeDefined();
    expect(screen.queryByText(/registre um pagamento/)).toBeNull();
  });

  it("renders messages and events", () => {
    const msg = makeMessage({ content: "Oi tudo bem?" });
    const ev = makeEvent({ id: 2 });
    renderThread({ messages: [msg], events: [ev] });
    expect(screen.getByText("Oi tudo bem?")).toBeDefined();
    expect(sentences()).toEqual(["Bob entrou no grupo"]);
  });

  it("says conversa between two people", () => {
    renderThread({ events: [makeEvent()], isDm: true });
    expect(sentences()).toEqual(["Bob entrou na conversa"]);
  });

  it("puts one time in the gutter over what happened together, and in a bubble only another minute", () => {
    const bill = makeEvent({
      kind: "expense_created",
      expenseId: "e-1",
      expenseTitle: "Jantar",
      createdAt: "2026-01-01T12:00:00Z",
    });
    const first = makeMessage({ id: "m1", createdAt: "2026-01-01T12:00:30Z" });
    const second = makeMessage({ id: "m2", content: "Tudo certo", createdAt: "2026-01-01T12:01:00Z" });
    renderThread({ messages: [first, second], events: [bill] });
    expect(screen.getAllByText("12:00")).toHaveLength(1);
    expect(screen.getAllByText("12:01")).toHaveLength(1);
    expect(screen.getByText("12:00").closest("section")).toBe(screen.getByText("Tudo certo").closest("section"));
  });

  it("shows the viewer's own face too", () => {
    renderThread({ messages: [makeMessage({ senderId: meId })] });
    expect(screen.getByText("AS")).toBeInTheDocument();
    expect(screen.queryByText("Você")).toBeNull();
  });

  it("ends a group's last debt with Tudo acertado, unless the payment was undone", () => {
    const paid = makeEvent({
      kind: "settlement_recorded",
      settlementId: "s-1",
      clears: "group",
      payload: { amountCents: 5000, fromKind: "user", fromId: bob.id, toUserId: "user-3" },
    });
    const { unmount } = renderThread({ events: [paid] });
    expect(screen.getByText("Tudo acertado")).toBeInTheDocument();
    unmount();

    const undone = makeEvent({
      id: 2,
      kind: "settlement_voided",
      settlementId: "s-1",
      createdAt: "2026-01-01T10:30:00Z",
    });
    renderThread({ events: [paid, undone] });
    expect(screen.queryByText("Tudo acertado")).toBeNull();
    expect(screen.getByText("Desfeito")).toBeInTheDocument();
    expect(sentences()).toEqual(["Bob desfez um pagamento"]);
  });

  it("says two people are even in a conversation instead of a card for the group", () => {
    renderThread({
      isDm: true,
      events: [
        makeEvent({
          kind: "settlement_recorded",
          settlementId: "s-1",
          clears: "group",
          payload: { amountCents: 5000, fromKind: "user", fromId: bob.id, toUserId: meId },
        }),
      ],
    });
    expect(screen.getByText("Vocês estão quites")).toBeInTheDocument();
    expect(screen.queryByText("Tudo acertado")).toBeNull();
  });

  it("marks the start of a sender's run with their avatar and name once", () => {
    const first = makeMessage({ id: "m1", createdAt: "2026-01-01T12:00:00Z" });
    const second = makeMessage({ id: "m2", createdAt: "2026-01-01T12:01:00Z" });
    renderThread({ messages: [first, second] });
    expect(screen.getAllByText("BS")).toHaveLength(1);
    expect(screen.getAllByText("Bob")).toHaveLength(1);
  });

  it("shows the avatar again when messages are more than 5 minutes apart", () => {
    const first = makeMessage({ id: "m1", createdAt: "2026-01-01T12:00:00Z" });
    const second = makeMessage({ id: "m2", createdAt: "2026-01-01T12:06:00Z" });
    renderThread({ messages: [first, second] });
    expect(screen.getAllByText("BS")).toHaveLength(2);
  });

  it("leaves names out between two people", () => {
    renderThread({ messages: [makeMessage()], isDm: true });
    expect(screen.getByText("BS")).toBeDefined();
    expect(screen.queryByText("Bob")).toBeNull();
  });

  it("folds people who joined together into one line with their faces", () => {
    renderThread({
      events: [
        makeEvent({ id: 1 }),
        makeEvent({ id: 2, actorId: "user-3", subjectUserId: "user-3", createdAt: "2026-01-01T10:01:00Z" }),
      ],
    });
    expect(sentences()).toEqual(["Bob e Carla entraram no grupo"]);
    expect(screen.getByText("BS")).toBeInTheDocument();
    expect(screen.getByText("CD")).toBeInTheDocument();
  });

  it("opens someone else's profile from their face, never the viewer's", () => {
    const onOpenPerson = vi.fn();
    renderThread({
      messages: [makeMessage(), makeMessage({ id: "m2", senderId: meId, createdAt: "2026-01-01T12:01:00Z" })],
      onOpenPerson,
    });
    fireEvent.click(screen.getByRole("button", { name: "Ver perfil de Bob Silva" }));
    expect(onOpenPerson).toHaveBeenCalledExactlyOnceWith("user-2");
    expect(screen.queryByRole("button", { name: "Ver perfil de Alice Souza" })).toBeNull();
  });

  it("calls onLoadMore when clicking Carregar anteriores button", () => {
    const onLoadMore = vi.fn();
    const msg = makeMessage();
    renderThread({ messages: [msg], hasMore: true, onLoadMore });
    const btn = screen.getByTestId("chat-load-more");
    fireEvent.click(btn);
    expect(onLoadMore).toHaveBeenCalled();
  });
});

describe("ChatThread room-opened events", () => {
  const summary: OpenedRoomSummary = {
    id: "room-1",
    groupId: "g-1",
    status: "open",
    revision: 2,
    title: "Bar do Zé",
    occurredOn: "2026-01-01",
    totalCents: 18260,
    host: bob,
    createdAt: "2026-01-01T10:00:00Z",
    itemCount: 3,
    ownedItemCount: 0,
    claimers: [],
    expenseId: null,
    locked: false,
  };
  const roomEvent = makeEvent({
    id: 9,
    kind: "assignment_room_opened",
    subjectUserId: null,
    payload: { roomId: summary.id },
  });

  beforeEach(() => {
    useAppStore.getState().reset();
    useAppStore.getState().applyAssignmentRoomSummaries([summary]);
  });

  it("opens the room from the card with its summary", () => {
    const onOpenRoom = vi.fn();
    renderThread({ events: [roomEvent], onOpenRoom });

    fireEvent.click(screen.getByRole("button", { name: /Marcar meus itens/ }));

    expect(onOpenRoom).toHaveBeenCalledWith(summary);
  });

  it("follows the stored summary's latest status", () => {
    useAppStore.getState().applyAssignmentRoomSummaries([{ ...summary, revision: 5, status: "cancelled" }]);
    renderThread({ events: [roomEvent], onOpenRoom: vi.fn() });

    expect(screen.getByText("Cancelada")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Marcar meus itens/ })).not.toBeInTheDocument();
  });

  it("shows the locked copy when this device cannot open the stored summary", () => {
    const locked: RoomSummary = {
      id: summary.id,
      groupId: summary.groupId,
      status: "open",
      revision: 5,
      host: bob,
      createdAt: summary.createdAt,
      itemCount: 3,
      ownedItemCount: 0,
      expenseId: null,
      locked: true,
    };
    useAppStore.getState().applyAssignmentRoomSummaries([locked]);
    renderThread({ events: [roomEvent], onOpenRoom: vi.fn() });

    expect(screen.getByText("Divisão protegida neste aparelho")).toBeInTheDocument();
    expect(screen.queryByText("Bar do Zé")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Marcar meus itens|Ver conta/ })).not.toBeInTheDocument();
  });

  it("renders no room card where rooms cannot be opened", () => {
    renderThread({ events: [roomEvent] });

    expect(screen.queryByText("Bar do Zé")).not.toBeInTheDocument();
  });
});

describe("ChatThread message reporting", () => {
  const author = { groupId: "g-1", senderId: bob.id, sender: bob };

  it("offers the message menu only for readable messages that carry evidence", () => {
    renderThread({
      messages: [
        {
          ...author,
          id: "msg-1",
          clientId: "c-1",
          createdAt: "2026-01-01T12:00:00Z",
          erased: false,
          content: "Oi Alice",
          evidence: {
            scope: {
              groupId: "g-1",
              clientId: "c-1",
              senderId: bob.id,
              senderGeneration: 1,
              epoch: 1,
            },
            commitment: new Uint8Array(32),
            signature: new Uint8Array(64),
            salt: "A".repeat(43),
          },
        },
        {
          ...author,
          id: "msg-2",
          clientId: "c-2",
          createdAt: "2026-01-01T12:01:00Z",
          erased: false,
          content: null,
          status: "locked",
        },
        {
          ...author,
          id: "msg-3",
          clientId: "c-3",
          createdAt: "2026-01-01T12:02:00Z",
          erased: true,
          content: null,
        },
        {
          ...author,
          id: "msg-4",
          clientId: "c-4",
          createdAt: "2026-01-01T12:03:00Z",
          erased: false,
          content: "Sem evidência",
        },
        {
          ...author,
          id: "msg-5",
          clientId: "c-5",
          createdAt: "2026-01-01T12:04:00Z",
          erased: false,
          content: null,
          status: "invalid",
        },
      ],
    });

    expect(screen.getByText("Oi Alice")).toBeInTheDocument();
    expect(screen.getByText("Mensagem protegida neste aparelho")).toBeInTheDocument();
    expect(screen.getByText("Não foi possível verificar esta mensagem")).toBeInTheDocument();
    expect(screen.getByText("Mensagem apagada")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Opções da mensagem" })).toHaveLength(1);
  });
});

describe("ChatThread read acknowledgement", () => {
  it("does not acknowledge a boundary that arrives while the reader is scrolled away from the bottom", () => {
    const onRenderedThrough = vi.fn();
    const first = makeMessage({ id: "msg-1", clientId: "c-1", content: "Primeira" });
    const second = makeMessage({ id: "msg-2", clientId: "c-2", content: "Segunda", createdAt: "2026-01-01T12:01:00Z" });
    const view = renderThread({ messages: [first] });
    const thread = screen.getByTestId("chat-thread");
    Object.defineProperty(thread, "scrollHeight", { configurable: true, value: 1000 });
    Object.defineProperty(thread, "clientHeight", { configurable: true, value: 100 });
    Object.defineProperty(thread, "scrollTop", { configurable: true, writable: true, value: 0 });
    fireEvent.scroll(thread);

    view.rerender(
      <ChatThread
        groupId="g-1"
        meId={meId}
        messages={[first, second]}
        events={[]}
        settlements={[]}
        nameOf={nameOf}
        personOf={personOf}
        acknowledgeThroughId="msg-2"
        onRenderedThrough={onRenderedThrough}
      />,
    );
    expect(onRenderedThrough).not.toHaveBeenCalled();

    thread.scrollTop = 900;
    fireEvent.scroll(thread);
    expect(onRenderedThrough).toHaveBeenCalledWith("msg-2");
  });
});
