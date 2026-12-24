import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ChatThread, mergeTimeline } from "./chat-thread";
import { useAppStore } from "@/stores/app-store";
import type { AssignmentRoomSummary, OpenedAssignmentRoomSummary } from "@/types/assignment-room";
import type { GroupEvent } from "@/conversations/domain/message";
import type { ChatMessage } from "@/groups/domain/message";
import type { UserProfile } from "@/people/domain/person";

process.env.TZ = "UTC";

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

const meId = "user-1";
const bob: UserProfile = {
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

function renderThread(props: Partial<Parameters<typeof ChatThread>[0]> = {}) {
  return render(
    <ChatThread
      groupId="g-1"
      meId={meId}
      messages={[]}
      events={[]}
      settlements={[]}
      nameOf={() => "Bob Silva"}
      {...props}
    />,
  );
}

describe("mergeTimeline", () => {
  it("sorts by createdAt asc and puts events first on ties", () => {
    const msg: ChatMessage = makeMessage({ id: "m1", createdAt: "2026-01-01T10:00:00Z" });
    const ev: GroupEvent = makeEvent({ id: 1, createdAt: "2026-01-01T10:00:00Z" });
    const laterMsg: ChatMessage = makeMessage({ id: "m2", createdAt: "2026-01-01T11:00:00Z" });

    const merged = mergeTimeline([laterMsg, msg], [ev]);
    expect(merged).toHaveLength(3);
    expect(merged[0]).toEqual({ kind: "event", at: "2026-01-01T10:00:00Z", event: ev });
    expect(merged[1]).toEqual({ kind: "message", at: "2026-01-01T10:00:00Z", message: msg });
    expect(merged[2]).toEqual({ kind: "message", at: "2026-01-01T11:00:00Z", message: laterMsg });
  });
});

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
    expect(screen.getByText("Bob Silva entrou no grupo")).toBeDefined();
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
    expect(screen.getByText("Bob Silva entrou no grupo")).toBeDefined();
  });
  it("shows each message time once, inside its bubble", () => {
    const first = makeMessage({ id: "m1", createdAt: "2026-01-01T12:00:00Z" });
    const second = makeMessage({ id: "m2", content: "Tudo certo", createdAt: "2026-01-01T12:01:00Z" });
    renderThread({ messages: [first, second] });
    expect(screen.getAllByText("12:00")).toHaveLength(1);
    expect(screen.getAllByText("12:01")).toHaveLength(1);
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

  it("omits sender names when the thread asks for it", () => {
    renderThread({ messages: [makeMessage()], showSenderNames: false });
    expect(screen.getByText("BS")).toBeDefined();
    expect(screen.queryByText("Bob")).toBeNull();
  });

  it("stacks the inviter and first invitee on the rail and counts the rest", () => {
    const people: Record<string, UserProfile> = {
      "user-3": { ...bob, id: "user-3", name: "Carla Dias" },
      "user-4": { ...bob, id: "user-4", name: "Davi Lima" },
      "user-5": { ...bob, id: "user-5", name: "Eva Nunes" },
    };
    const invite = makeEvent({
      kind: "member_invited",
      subjectUserId: null,
      payload: { userIds: ["user-3", "user-4", "user-5"] },
    });
    renderThread({
      events: [invite],
      nameOf: (id) => people[id]?.name ?? "Bob Silva",
      profileOf: (id) => people[id],
    });
    expect(screen.getByText("Bob Silva convidou Carla Dias, Davi Lima e Eva Nunes")).toBeDefined();
    expect(screen.getByText("BS")).toBeDefined();
    expect(screen.getByText("CD")).toBeDefined();
    expect(screen.queryByText("DL")).toBeNull();
    expect(screen.getByText("+2")).toBeDefined();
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
  const summary: OpenedAssignmentRoomSummary = {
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
    useAppStore.getState().applyAssignmentRoomSummaries([
      { ...summary, revision: 5, status: "cancelled" },
    ]);
    renderThread({ events: [roomEvent], onOpenRoom: vi.fn() });

    expect(screen.getByText("Cancelada")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Marcar meus itens/ })).not.toBeInTheDocument();
  });

  it("shows the locked copy when this device cannot open the stored summary", () => {
    const locked: AssignmentRoomSummary = {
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
        nameOf={() => "Bob Silva"}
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
