import { StrictMode } from "react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  AssignmentBillBreakdown,
  RoomClaim,
  RoomCompletion,
  RoomCompletionAction,
  RoomView,
} from "@/rooms/domain/room";
import type { ClaimMode } from "@/expenses/domain/claim-mode";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { useRoomStore } from "@/rooms/application/room-store";
import { RoomPageClient } from "./room-page-client";
import { startNewSession } from "@/shared/backend/session";

const mocks = vi.hoisted(() => ({
  rehydrate: vi.fn(() => Promise.resolve()),
  back: vi.fn(),
  push: vi.fn(),
  me: null as { id: string; name: string } | null,
  memberToken: null as string | null,
  joinToken: null as string | null,
  detachAuth: vi.fn(),
  stopRealtime: vi.fn(),
  attachAuth: vi.fn(),
  startLiveUpdates: vi.fn(),
  refresh: vi.fn(),
  refreshCompletion: vi.fn(),
  claimGuest: vi.fn(),
  acceptInvitation: vi.fn(),
  join: vi.fn(),
  joinAccount: vi.fn(),
  claim: vi.fn(),
  setItemClaims: vi.fn(),
  shareMember: vi.fn(),
  switchSplitMode: vi.fn(),
  removeParticipant: vi.fn(),
  rotateRoomJoin: vi.fn(),
  close: vi.fn(),
  cancel: vi.fn(),
  finalize: vi.fn(),
  readRoutes: vi.fn(),
  splitLeftovers: vi.fn(),
  setDone: vi.fn(),
}));

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: mocks.back, push: mocks.push }) }));
vi.mock("@/store/app-store", () => {
  const store = (selector: (state: { me: typeof mocks.me }) => unknown) =>
    selector({ me: mocks.me });
  store.persist = {
    rehydrate: mocks.rehydrate,
  };
  return { useAppStore: store };
});
vi.mock("@/account/application/sign-in-listener", () => ({ attachAuthListener: mocks.attachAuth }));
vi.mock("@/rooms/application/watch-room", () => ({
  startRoomRealtime: mocks.startLiveUpdates,
}));
vi.mock("@/rooms/application/finalize-room", () => ({
  readRoomFinalizationRoutes: mocks.readRoutes,
  finalizeRoom: mocks.finalize,
}));
vi.mock("@/rooms/application/rotate-invite", () => ({
  rotateRoomJoin: mocks.rotateRoomJoin,
}));
vi.mock("@/rooms/application/claim-room-guest", () => ({
  claimRoomGuest: mocks.claimGuest,
}));
vi.mock("@/rooms/application/load-room-completion", () => ({
  loadRoomCompletion: mocks.refreshCompletion,
}));
vi.mock("@/rooms/application/room-invite", () => ({
  getRoomJoinToken: () => mocks.joinToken,
  captureRoomLink: () => window.location.hash.slice(1) || null,
}));
vi.mock("@/rooms/application/remove-participant", () => ({
  removeRoomParticipant: mocks.removeParticipant,
}));
vi.mock("@/rooms/application/close-room", () => ({
  closeRoom: mocks.close,
  cancelRoom: mocks.cancel,
}));
vi.mock("@/rooms/application/mark-done", () => ({
  setRoomParticipantDone: mocks.setDone,
}));
vi.mock("@/rooms/application/divide-leftovers", () => ({
  splitRoomLeftovers: mocks.splitLeftovers,
}));
vi.mock("@/rooms/application/claim-item", () => ({
  setRoomItemSplitMode: mocks.switchSplitMode,
  setRoomShareMember: mocks.shareMember,
  setRoomItemClaims: mocks.setItemClaims,
  setRoomClaim: mocks.claim,
}));
vi.mock("@/rooms/application/join-room", () => ({
  joinRoom: mocks.join,
  getRoomJoinAccount: mocks.joinAccount,
}));
vi.mock("@/rooms/application/load-room", () => ({
  loadRoom: mocks.refresh,
}));
vi.mock("@/rooms/infrastructure/room-credentials", () => ({
  getRoomMemberToken: () => mocks.memberToken,
}));
vi.mock("@/rooms/ui/join/room-join", () => ({
  RoomJoin: ({
    identity,
    onRetryIdentity,
    onJoin,
    errorMessage,
  }: {
    identity: { status: string; name?: string | null };
    onRetryIdentity: () => void;
    onJoin: (name: string) => void;
    errorMessage?: string | null;
  }) => (
    <section>
      <p>{`identidade:${identity.status}`}</p>
      {identity.status === "account" && <p>{identity.name ?? "sem-nome"}</p>}
      {errorMessage && <p role="alert">{errorMessage}</p>}
      <button type="button" onClick={onRetryIdentity}>
        Tentar novamente
      </button>
      <button
        type="button"
        onClick={() => onJoin(identity.status === "account" ? "" : "Bia")}
      >
        Entrar
      </button>
    </section>
  ),
}));
vi.mock("@/rooms/ui/leftovers/room-leftovers", () => ({
  RoomLeftovers: ({
    onBack,
    onSplit,
    error,
    notice,
  }: {
    onBack: () => void;
    onSplit: (items: { itemId: string; expectedItemRevision: number }[], participantIds: string[]) => void;
    error?: string | null;
    notice?: { children: string; onDone: () => void } | null;
  }) => (
    <section>
      <p>sobras</p>
      {error && <p role="alert">{error}</p>}
      {notice && <p>{notice.children}</p>}
      {notice && <button type="button" onClick={notice.onDone}>Concluir aviso</button>}
      <button type="button" onClick={onBack}>
        Voltar da revisão
      </button>
      <button type="button" onClick={() => onSplit([{ itemId: ITEM_ID, expectedItemRevision: 2 }], [PARTICIPANT_ID])}>
        Dividir sobras
      </button>
    </section>
  ),
}));

vi.mock("@/groups/application/answer-invitation", () => ({
  acceptInvitation: mocks.acceptInvitation,
}));
vi.mock("@/rooms/ui/board/room-board", () => ({
  RoomBoard: ({
    view,
    onBack,
    onClaim,
    claimError,
    inviteOpen,
    onInviteOpenChange,
    inviteError,
    notice,
    onShareMember,
    onSwitchSplitMode,
    onRotateInvite,
    onReviewLeftovers,
    onDoneChange,
  }: {
    view: RoomView;
    onBack: () => void;
    onClaim: (itemId: string, participantId: string, ticks: number) => Promise<boolean>;
    claimError: { itemId: string; participantId: string; message: string } | null;
    inviteOpen: boolean;
    onInviteOpenChange: (open: boolean) => void;
    inviteError: string | null;
    notice?: { id: string | number; children: string; actionLabel?: string; onAction?: () => void } | null;
    onShareMember: (itemId: string, participantId: string, member: boolean) => void;
    onSwitchSplitMode: (
      itemId: string,
      splitMode: ClaimMode,
      expectedItemRevision: number,
    ) => Promise<boolean>;
    onRotateInvite: () => void;
    onReviewLeftovers: () => void;
    onDoneChange: (done: boolean) => void;
  }) => (
    <section>
      <p>{`${view.role}:${view.room.status}`}</p>
      <p>{inviteOpen ? "convite-aberto" : "convite-fechado"}</p>
      {claimError && (
        <p role="alert">{`${claimError.itemId}:${claimError.participantId}`}</p>
      )}
      {inviteError && <p role="alert">{inviteError}</p>}
      {notice && (
        <div>
          <p>{notice.children}</p>
          {notice.actionLabel && (
            <button type="button" onClick={notice.onAction}>{notice.actionLabel}</button>
          )}
        </div>
      )}
      <button type="button" onClick={onBack}>Voltar</button>
      <button type="button" onClick={() => onClaim(ITEM_ID, PARTICIPANT_ID, 120_000)}>
        Escolher
      </button>
      <button type="button" onClick={() => onInviteOpenChange(false)}>Fechar convite</button>
      <button type="button" onClick={onRotateInvite}>Rotacionar</button>
      <button type="button" onClick={() => onSwitchSplitMode(ITEM_ID, "per_unit", 2)}>
        Mudar para Por unidade
      </button>
      <button type="button" onClick={() => onSwitchSplitMode(ITEM_ID, "shared", 2)}>
        Mudar para Compartilhado
      </button>
      <button type="button" onClick={() => onShareMember(ITEM_ID, PARTICIPANT_ID, true)}>
        Entrar no item
      </button>
      <button type="button" onClick={onReviewLeftovers}>
        Revisar sobras
      </button>
      <button type="button" onClick={() => onDoneChange(true)}>
        Já escolhi tudo
      </button>
    </section>
  ),
}));
vi.mock("@/rooms/ui/review/room-review", () => ({
  RoomReview: ({
    onEditClaims,
    onFinalize,
    onSetPayerFull,
    routes,
  }: {
    onEditClaims: () => void;
    onFinalize: (payload: never) => void;
    onSetPayerFull: (userId: string) => void;
    routes: readonly unknown[] | null;
  }) => (
    <section>
      <p>Revisar conta</p>
      <p>{routes === null ? "rotas:pendentes" : `rotas:${routes.length}`}</p>
      <button type="button" onClick={onEditClaims}>Corrigir escolhas</button>
      <button type="button" onClick={() => onSetPayerFull("user-host")}>
        Selecionar pagador
      </button>
      <button type="button" onClick={() => onFinalize({} as never)}>Confirmar</button>
    </section>
  ),
}));
vi.mock("@/rooms/ui/finished/room-breakdown", () => ({
  RoomBreakdown: ({
    actionLabel,
    onAction,
    justRecorded,
  }: {
    actionLabel?: string;
    onAction?: () => void;
    justRecorded?: boolean;
  }) => (
    <>
      <p>Conta registrada</p>
      {justRecorded && <p>registrada-agora</p>}
      {actionLabel && (
        <button type="button" onClick={onAction}>
          {actionLabel}
        </button>
      )}
    </>
  ),
}));


const ROOM_ID = "00000000-0000-4000-8000-000000000001";
const ITEM_ID = "00000000-0000-4000-8000-000000000002";
const PARTICIPANT_ID = "00000000-0000-4000-8000-000000000003";
const USER_PARTICIPANT_ID = "00000000-0000-4000-8000-000000000004";
const SECOND_ITEM_ID = "00000000-0000-4000-8000-000000000005";
const INVITE = `armj1_${"A".repeat(43)}`;

function roomView(
  role: RoomView["role"] = "participant",
  status: RoomView["room"]["status"] = "open",
): RoomView {
  const base: RoomView = {
    role: "participant",
    room: {
      id: ROOM_ID,
      revision: 4,
      status,
      title: "Bar da esquina",
      occurredOn: "2026-09-19",
      serviceFeeBasisPoints: 0,
      fixedFeeCents: 0,
      totalCents: 1_000,
      selfParticipantId: PARTICIPANT_ID,
      items: [{
        id: ITEM_ID,
        ordinal: 0,
        revision: 2,
        description: "Prato",
        quantityMilliunits: 1_000,
        unitPriceCents: 1_000,
        totalPriceCents: 1_000,
        splitMode: "per_unit",
      }],
      participants: [{
        id: PARTICIPANT_ID,
        ordinal: 0,
        displayName: "Bia",
        avatarUrl: null,
        isGuest: true,
        erased: false,
        removed: false,
        done: false,
      }],
      claims: [],
      topic: null,
    },
  };
  if (role === "participant") return base;
  return {
    ...base,
    role: "host",
    groupTarget: { kind: "new", name: "Bar da esquina" },
    participantRefs: [],
  };
}
function hostViewWithCanonicalPayer(): Extract<RoomView, { role: "host" }> {
  const base = roomView("host", "closed");
  if (base.role !== "host") throw new Error("expected host");
  return {
    ...base,
    room: {
      ...base.room,
      selfParticipantId: USER_PARTICIPANT_ID,
      participants: [
        base.room.participants[0],
        {
          id: USER_PARTICIPANT_ID,
          ordinal: 1,
          displayName: "Ana",
          avatarUrl: null,
          isGuest: false,
          erased: false,
          removed: false,
          done: false,
        },
      ],
      claims: [{
        itemId: ITEM_ID,
        participantId: USER_PARTICIPANT_ID,
        ticks: 120_000,
      }],
    },
    participantRefs: [{
      participantId: USER_PARTICIPANT_ID,
      ref: { kind: "user", userId: "user-host" },
    }],
  };
}
function completionBill(): AssignmentBillBreakdown {
  return {
    status: "active",
    versionNo: 1,
    title: "Bar da esquina",
    occurredOn: "2026-09-19",
    items: [{
      description: "Prato",
      quantityMilliunits: 1_000,
      unitPriceCents: 1_000,
      totalPriceCents: 1_000,
    }],
    itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: 1_000 }],
    participants: [{
      participantIndex: 0,
      displayName: "Bia",
      avatarUrl: null,
      isGuest: false,
      erased: false,
    }],
    shares: [1_000],
    payers: [{ participantIndex: 0, amountCents: 1_000 }],
    totalCents: 1_000,
    serviceFeeBasisPoints: 0,
    fixedFeeCents: 0,
  };
}
function decryptedCompletion(action: RoomCompletionAction): RoomCompletion {
  return { roomId: ROOM_ID, bill: completionBill(), selfParticipantIndex: 0, action };
}


function splitRoomView({
  role,
  selfParticipantId,
  splitMode,
  itemRevision,
  claims,
  status,
}: {
  role: RoomView["role"];
  selfParticipantId: string;
  splitMode: ClaimMode;
  itemRevision: number;
  claims: RoomClaim[];
  status?: RoomView["room"]["status"];
}): RoomView {
  const base = roomView(role, status);
  const [bia] = base.room.participants;
  return {
    ...base,
    room: {
      ...base.room,
      selfParticipantId,
      items: base.room.items.map((item) => ({ ...item, splitMode, revision: itemRevision })),
      participants: [bia, { ...bia, id: USER_PARTICIPANT_ID, ordinal: 1, displayName: "Ana", isGuest: false }],
      claims,
    },
  };
}

function hostLeftoverView(
  status: RoomView["room"]["status"],
  itemRevision: number,
  claims: RoomClaim[],
): RoomView {
  return splitRoomView({
    role: "host",
    selfParticipantId: PARTICIPANT_ID,
    splitMode: "per_unit",
    itemRevision,
    claims,
    status,
  });
}

function twoLeftoversView(itemRevision: number, claims: RoomClaim[]): RoomView {
  const view = hostLeftoverView("open", itemRevision, claims);
  const [prato] = view.room.items;
  return {
    ...view,
    room: {
      ...view.room,
      items: [...view.room.items, { ...prato, id: SECOND_ITEM_ID, ordinal: 1, description: "Cerveja" }],
    },
  };
}

function guestOpenView(): RoomView {
  return splitRoomView({
    role: "participant",
    selfParticipantId: PARTICIPANT_ID,
    splitMode: "per_unit",
    itemRevision: 2,
    claims: [],
    status: "open",
  });
}

beforeEach(() => {
  useRoomStore.getState().reset();
  window.history.replaceState(null, "", "/");
  mocks.me = null;
  mocks.memberToken = null;
  mocks.joinToken = null;
  for (const mock of Object.values(mocks)) {
    if (typeof mock === "function" && "mockReset" in mock) mock.mockReset();
  }
  mocks.attachAuth.mockReturnValue(mocks.detachAuth);
  mocks.startLiveUpdates.mockReturnValue(mocks.stopRealtime);
  mocks.joinAccount.mockResolvedValue(null);
  mocks.readRoutes.mockResolvedValue([]);
});

describe("RoomPageClient", () => {
  it("clears the invite fragment before showing the anonymous join form without reading the room", async () => {
    window.history.replaceState(null, "", `/room/${ROOM_ID}#${INVITE}`);

    render(<StrictMode><RoomPageClient roomId={ROOM_ID} /></StrictMode>);

    expect(await screen.findByText("identidade:guest")).toBeInTheDocument();
    expect(window.location.hash).toBe("");
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.attachAuth).toHaveBeenCalledTimes(2);
  });

  it("joins with the one-time fragment and starts room recovery with the member capability", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", `/room/${ROOM_ID}#${INVITE}`);
    mocks.join.mockImplementation(async () => {
      mocks.memberToken = `armm1_${"B".repeat(43)}`;
      useRoomStore.getState().install(roomView());
    });
    mocks.refresh.mockResolvedValue(roomView());

    render(<RoomPageClient roomId={ROOM_ID} />);
    await user.click(await screen.findByRole("button", { name: "Entrar" }));

    expect(mocks.join).toHaveBeenCalledWith({ roomId: ROOM_ID, joinToken: INVITE, displayName: "Bia" });
    expect(await screen.findByText("participant:open")).toBeInTheDocument();
    await waitFor(() => expect(mocks.startLiveUpdates).toHaveBeenCalledWith(ROOM_ID));
  });

  it("resolves the join identity as a named account only while the session matches", async () => {
    mocks.me = { id: "user-1", name: "Ana" };
    mocks.joinAccount.mockResolvedValue({ id: "user-1" });
    window.history.replaceState(null, "", `/room/${ROOM_ID}#${INVITE}`);

    render(<RoomPageClient roomId={ROOM_ID} />);

    expect(screen.getByText("identidade:loading")).toBeInTheDocument();
    expect(await screen.findByText("identidade:account")).toBeInTheDocument();
    expect(screen.getByText("Ana")).toBeInTheDocument();

    mocks.me = null;
    mocks.joinAccount.mockResolvedValue({ id: "user-9" });
    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(await screen.findByText("sem-nome")).toBeInTheDocument();
  });

  it("never replaces the current form with a stale identity result", async () => {
    const stale = Promise.withResolvers<{ id: string } | null>();
    mocks.joinAccount.mockImplementationOnce(() => stale.promise);
    window.history.replaceState(null, "", `/room/${ROOM_ID}#${INVITE}`);

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(screen.getByText("identidade:loading")).toBeInTheDocument();

    // The retry bumps the identity counter and the auth generation, so the
    // still-pending first read must be discarded instead of overwriting the
    // form with a previous account.
    startNewSession();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect(mocks.joinAccount).toHaveBeenCalledTimes(2);

    await act(async () => {
      stale.resolve({ id: "user-1" });
    });
    expect(await screen.findByText("identidade:guest")).toBeInTheDocument();
    expect(screen.queryByText("identidade:account")).not.toBeInTheDocument();
  });

  it("restores a host room, submits revisioned claims, and disposes both listeners", async () => {
    const user = userEvent.setup();
    mocks.memberToken = null;
    mocks.joinToken = INVITE;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    const { unmount } = render(<RoomPageClient roomId={ROOM_ID} />);

    expect(await screen.findByText("host:open")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Escolher" }));
    expect(mocks.claim).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      participantId: PARTICIPANT_ID,
      expectedItemRevision: 2,
      ticks: 120_000,
    });

    unmount();
    expect(mocks.stopRealtime).toHaveBeenCalledTimes(1);
    expect(mocks.detachAuth).toHaveBeenCalledTimes(1);
  });

  it("keeps a rejected claim scoped to the item and participant", async () => {
    const user = userEvent.setup();
    mocks.joinToken = INVITE;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.claim.mockRejectedValue(new Error("boom"));

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("host:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Escolher" }));
    expect(
      await screen.findByText(`${ITEM_ID}:${PARTICIPANT_ID}`),
    ).toBeInTheDocument();
  });

  it("switches a shared item to per-unit and undoes it without touching claims", async () => {
    const user = userEvent.setup();
    const claims = [
      { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
      { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 60_000 },
    ];
    const shared = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "shared",
      itemRevision: 2,
      claims,
    });
    const perUnit = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 3,
      claims,
    });
    mocks.joinToken = INVITE;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(shared);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.switchSplitMode.mockResolvedValueOnce(perUnit).mockResolvedValueOnce(shared);

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("host:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mudar para Por unidade" }));
    expect(
      await screen.findByText("Prato virou por unidade; Bia e Você pagam o mesmo."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(mocks.switchSplitMode).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(mocks.switchSplitMode).toHaveBeenNthCalledWith(1, {
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      expectedItemRevision: 2,
      splitMode: "per_unit",
    });
    expect(mocks.switchSplitMode).toHaveBeenNthCalledWith(2, {
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      expectedItemRevision: 3,
      splitMode: "shared",
    });
    expect(mocks.setItemClaims).not.toHaveBeenCalled();
  });

  it("switches a per-unit item to shared and undo restores each saved share", async () => {
    const user = userEvent.setup();
    const perUnit = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 2,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 30_000 },
      ],
    });
    const shared = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "shared",
      itemRevision: 3,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 60_000 },
      ],
    });
    const restored = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 4,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 30_000 },
      ],
    });
    mocks.joinToken = INVITE;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(perUnit);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.switchSplitMode.mockResolvedValueOnce(shared).mockResolvedValueOnce(restored);
    mocks.setItemClaims.mockResolvedValueOnce(restored);

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("host:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mudar para Compartilhado" }));
    expect(
      await screen.findByText("Prato virou compartilhado: Bia paga mais."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(mocks.setItemClaims).toHaveBeenCalledTimes(1));
    expect(mocks.switchSplitMode).toHaveBeenNthCalledWith(2, {
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      expectedItemRevision: 3,
      splitMode: "per_unit",
    });
    expect(mocks.setItemClaims).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      expectedItemRevision: 4,
      shares: [
        { participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { participantId: PARTICIPANT_ID, ticks: 30_000 },
      ],
    });
  });

  it("reports a stale restore when undoing a switch to shared", async () => {
    const user = userEvent.setup();
    const perUnit = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 2,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 30_000 },
      ],
    });
    const shared = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "shared",
      itemRevision: 3,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 60_000 },
      ],
    });
    const restored = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 4,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 30_000 },
      ],
    });
    mocks.joinToken = INVITE;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(perUnit);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.switchSplitMode.mockResolvedValueOnce(shared).mockResolvedValueOnce(restored);
    mocks.setItemClaims.mockRejectedValueOnce(new RequestError("stale_version"));

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("host:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mudar para Compartilhado" }));
    expect(
      await screen.findByText("Prato virou compartilhado: Bia paga mais."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    expect(
      await screen.findByText("Essa conta mudou durante a edição. É preciso recarregar antes de salvar."),
    ).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
    expect(mocks.setItemClaims).toHaveBeenCalledTimes(1);
  });

  it("shows a rejected share under its own item instead of the page", async () => {
    const user = userEvent.setup();
    const view = splitRoomView({
      role: "participant",
      selfParticipantId: PARTICIPANT_ID,
      splitMode: "shared",
      itemRevision: 2,
      claims: [{ itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 }],
    });
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(view);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.shareMember.mockRejectedValueOnce(new RequestError("room_closed"));

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("participant:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Entrar no item" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(`${ITEM_ID}:${PARTICIPANT_ID}`);
  });

  it("drops the switch undo when the host leaves the closed claims editor", async () => {
    const user = userEvent.setup();
    const perUnit = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 2,
      status: "closed",
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 30_000 },
      ],
    });
    const shared = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "shared",
      itemRevision: 3,
      status: "closed",
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 60_000 },
      ],
    });
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(perUnit);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.switchSplitMode.mockResolvedValueOnce(shared);

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("Revisar conta")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Corrigir escolhas" }));
    await user.click(screen.getByRole("button", { name: "Mudar para Compartilhado" }));
    expect(await screen.findByRole("button", { name: "Desfazer" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(screen.getByText("Revisar conta")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Corrigir escolhas" }));
    expect(screen.queryByRole("button", { name: "Desfazer" })).not.toBeInTheDocument();
  });

  it("restores only the shares of participants still in the room when undoing a switch", async () => {
    const user = userEvent.setup();
    const perUnit = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 2,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 30_000 },
      ],
    });
    const shared = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "shared",
      itemRevision: 3,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 60_000 },
      ],
    });
    const restored = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 4,
      claims: [{ itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 }],
    });
    const restoredWithoutBia = {
      ...restored,
      room: {
        ...restored.room,
        participants: restored.room.participants.map((participant) =>
          participant.id === PARTICIPANT_ID ? { ...participant, removed: true } : participant,
        ),
      },
    };
    mocks.joinToken = INVITE;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(perUnit);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.switchSplitMode.mockResolvedValueOnce(shared).mockResolvedValueOnce(restoredWithoutBia);

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("host:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mudar para Compartilhado" }));
    expect(
      await screen.findByText("Prato virou compartilhado: Bia paga mais."),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Desfazer" }));
    await waitFor(() => expect(mocks.setItemClaims).toHaveBeenCalledTimes(1));
    expect(mocks.setItemClaims).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      expectedItemRevision: 4,
      shares: [{ participantId: USER_PARTICIPANT_ID, ticks: 60_000 }],
    });
  });

  it("ignores the switch undo while that item has a write in flight", async () => {
    const user = userEvent.setup();
    const perUnit = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 2,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 30_000 },
      ],
    });
    const shared = splitRoomView({
      role: "host",
      selfParticipantId: USER_PARTICIPANT_ID,
      splitMode: "shared",
      itemRevision: 3,
      claims: [
        { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 },
        { itemId: ITEM_ID, participantId: PARTICIPANT_ID, ticks: 60_000 },
      ],
    });
    mocks.joinToken = INVITE;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(perUnit);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.switchSplitMode.mockResolvedValueOnce(shared);

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("host:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Mudar para Compartilhado" }));
    expect(await screen.findByRole("button", { name: "Desfazer" })).toBeInTheDocument();

    expect(useRoomStore.getState().beginItemMutation(ROOM_ID, ITEM_ID)).toBe(true);
    await user.click(screen.getByRole("button", { name: "Desfazer" }));

    expect(mocks.switchSplitMode).toHaveBeenCalledTimes(1);
    expect(mocks.setItemClaims).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Desfazer" })).toBeInTheDocument();
  });

  it("tells a guest what remains when another claim took part of the item", async () => {
    const user = userEvent.setup();
    const view = splitRoomView({
      role: "participant",
      selfParticipantId: PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 2,
      claims: [{ itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 }],
    });
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(view);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.claim.mockRejectedValueOnce(new RequestError("item_unavailable"));

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("participant:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Escolher" }));
    expect(await screen.findByText("Não está mais disponível. Sobrou 1/2.")).toBeInTheDocument();
    expect(mocks.claim).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      itemId: ITEM_ID,
      participantId: PARTICIPANT_ID,
      expectedItemRevision: 2,
      ticks: 120_000,
    });
  });

  it("tells a guest when someone else took the whole item", async () => {
    const user = userEvent.setup();
    const view = splitRoomView({
      role: "participant",
      selfParticipantId: PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 2,
      claims: [{ itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 120_000 }],
    });
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(view);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.claim.mockRejectedValueOnce(new RequestError("item_unavailable"));

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("participant:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Escolher" }));
    expect(await screen.findByText("Alguém pegou antes de você.")).toBeInTheDocument();
  });

  it("keeps a stale guest claim silent", async () => {
    const user = userEvent.setup();
    const view = splitRoomView({
      role: "participant",
      selfParticipantId: PARTICIPANT_ID,
      splitMode: "per_unit",
      itemRevision: 2,
      claims: [],
    });
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(view);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.claim.mockRejectedValueOnce(new RequestError("stale_version"));

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("participant:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Escolher" }));
    await waitFor(() => expect(mocks.claim).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByText(/Alguém pegou antes de você|Não está mais disponível/)).not.toBeInTheDocument();
  });

  it("joins a shared item from the guest's own row", async () => {
    const user = userEvent.setup();
    const view = splitRoomView({
      role: "participant",
      selfParticipantId: PARTICIPANT_ID,
      splitMode: "shared",
      itemRevision: 2,
      claims: [{ itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 60_000 }],
    });
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(view);
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("participant:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Entrar no item" }));
    await waitFor(() =>
      expect(mocks.shareMember).toHaveBeenCalledWith({
        roomId: ROOM_ID,
        itemId: ITEM_ID,
        participantId: PARTICIPANT_ID,
        member: true,
      }),
    );
  });

  it("reports rotation failures inside the invitation instead of the page banner", async () => {
    const user = userEvent.setup();
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.rotateRoomJoin.mockRejectedValue(new Error("boom"));

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("host:open")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Rotacionar" }));
    expect(await screen.findByText(requestErrorMessage(new Error("boom")))).toBeInTheDocument();
    expect(screen.getAllByRole("alert")).toHaveLength(1);
  });
  it("opens the registered expense from the authorized completion action", async () => {
    mocks.joinToken = INVITE;
    mocks.me = { id: "user-1", name: "Ana" };
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion.mockResolvedValue(decryptedCompletion({
      kind: "view_expense",
      expenseId: "00000000-0000-4000-8000-000000000004",
      groupId: "00000000-0000-4000-8000-000000000005",
    }));

    render(<RoomPageClient roomId={ROOM_ID} />);

    await userEvent.click(await screen.findByRole("button", { name: "Ver conta" }));
    expect(mocks.push).toHaveBeenCalledWith(
      "/app/bill/00000000-0000-4000-8000-000000000004",
    );
  });

  it("accepts an invited account only after the explicit completion action", async () => {
    mocks.joinToken = INVITE;
    mocks.me = { id: "user-1", name: "Ana" };
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion.mockResolvedValue(decryptedCompletion({
      kind: "accept_invitation",
      expenseId: "00000000-0000-4000-8000-000000000006",
      groupId: "00000000-0000-4000-8000-000000000007",
    }));
    mocks.acceptInvitation.mockResolvedValue(undefined);

    render(<RoomPageClient roomId={ROOM_ID} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Aceitar convite e ver conta" }),
    );
    expect(mocks.acceptInvitation).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000007",
    );
    expect(mocks.push).toHaveBeenCalledWith(
      "/app/bill/00000000-0000-4000-8000-000000000006",
    );
  });
  it("links a guest share only after explicit consent and opens the expense", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.me = { id: "user-2", name: "Bia" };
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    const expenseId = "00000000-0000-4000-8000-000000000008";
    mocks.refreshCompletion
      .mockResolvedValueOnce(decryptedCompletion({ kind: "claim_guest" }))
      .mockResolvedValueOnce(decryptedCompletion({
        kind: "view_expense",
        expenseId,
        groupId: "00000000-0000-4000-8000-000000000009",
      }));
    mocks.claimGuest.mockResolvedValue({ expenseId });

    render(<RoomPageClient roomId={ROOM_ID} />);

    await userEvent.click(
      await screen.findByRole("button", { name: "Vincular minha parte e ver conta" }),
    );
    expect(mocks.claimGuest).toHaveBeenCalledWith(ROOM_ID);
    await waitFor(() => {
      expect(mocks.push).toHaveBeenCalledWith(`/app/bill/${expenseId}`);
    });
  });

  it("offers a retry when the guest's completion read fails and shows the sign-in action after it succeeds", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("participant", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion
      .mockRejectedValueOnce(new RequestError("network"))
      .mockResolvedValueOnce(decryptedCompletion({ kind: "sign_in" }));

    render(<RoomPageClient roomId={ROOM_ID} />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name: "Tentar de novo" }));

    expect(
      await screen.findByRole("button", { name: "Entrar para vincular minha parte" }),
    ).toBeInTheDocument();
    expect(mocks.refreshCompletion).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("retries a failed completion read when the guest returns to the tab", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("participant", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion
      .mockRejectedValueOnce(new RequestError("network"))
      .mockResolvedValueOnce(decryptedCompletion({ kind: "sign_in" }));

    render(<RoomPageClient roomId={ROOM_ID} />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });

    expect(
      await screen.findByRole("button", { name: "Entrar para vincular minha parte" }),
    ).toBeInTheDocument();
    expect(mocks.refreshCompletion).toHaveBeenCalledTimes(2);
  });

  it("starts one retry when the guest comes back online and to the tab", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("participant", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    const retry = Promise.withResolvers<RoomCompletion>();
    mocks.refreshCompletion
      .mockRejectedValueOnce(new RequestError("network"))
      .mockReturnValueOnce(retry.promise);

    render(<RoomPageClient roomId={ROOM_ID} />);

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(mocks.refreshCompletion).toHaveBeenCalledTimes(2);

    await act(async () => {
      retry.resolve(decryptedCompletion({ kind: "sign_in" }));
    });
    expect(
      await screen.findByRole("button", { name: "Entrar para vincular minha parte" }),
    ).toBeInTheDocument();
  });

  it("keeps the working action when a later completion refetch fails", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("participant", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion
      .mockResolvedValueOnce(decryptedCompletion({ kind: "sign_in" }))
      .mockRejectedValueOnce(new RequestError("network"));

    render(<RoomPageClient roomId={ROOM_ID} />);

    const signIn = "Entrar para vincular minha parte";
    expect(await screen.findByRole("button", { name: signIn })).toBeInTheDocument();
    act(() => {
      const current = roomView("participant", "finalized");
      useRoomStore.getState().install({
        ...current,
        room: { ...current.room, revision: current.room.revision + 1 },
      });
    });

    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(mocks.refreshCompletion).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: signIn })).toBeInTheDocument();
  });

  it("keeps a finalized room hidden until the decrypted completion arrives", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("participant", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion.mockReturnValue(new Promise(() => undefined));

    render(<RoomPageClient roomId={ROOM_ID} />);

    await waitFor(() => {
      expect(mocks.refreshCompletion).toHaveBeenCalled();
    });
    expect(screen.getByRole("status", { name: "Carregando sala…" })).toBeInTheDocument();
    expect(screen.queryByText("Conta registrada")).not.toBeInTheDocument();
    expect(screen.queryByText("participant:finalized")).not.toBeInTheDocument();
  });

  it("shows a retry instead of the finalized room when the decrypted completion read fails", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("participant", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion.mockRejectedValue(new RequestError("network"));

    render(<RoomPageClient roomId={ROOM_ID} />);

    expect(await screen.findByRole("button", { name: "Tentar de novo" })).toBeInTheDocument();
    expect(screen.queryByText("Conta registrada")).not.toBeInTheDocument();
    expect(screen.queryByText("participant:finalized")).not.toBeInTheDocument();
  });

  it("holds the completion retry as pending while the decrypted completion is read again", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("participant", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion.mockRejectedValue(new RequestError("network"));

    render(<RoomPageClient roomId={ROOM_ID} />);

    const retry = await screen.findByRole("button", { name: "Tentar de novo" });
    mocks.refreshCompletion.mockReturnValue(new Promise(() => undefined));
    await userEvent.click(retry);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: "Tentar de novo" })).toBeDisabled();
    });
    expect(screen.getByRole("button", { name: "Tentar de novo" })).toHaveAttribute("aria-busy", "true");
  });

  it("does not show the previous room's completion after switching to another finalized room", async () => {
    const OTHER_ROOM_ID = "00000000-0000-4000-8000-000000000009";
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async (roomId: string) => {
      const base = roomView("participant", "finalized");
      useRoomStore.getState().install({ ...base, room: { ...base.room, id: roomId } });
      useRoomStore.getState().setConnected(roomId, true);
    });
    mocks.refreshCompletion.mockImplementation((roomId: string) =>
      roomId === ROOM_ID
        ? Promise.resolve(decryptedCompletion({ kind: "sign_in" }))
        : new Promise(() => undefined),
    );

    const { rerender } = render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("Conta registrada")).toBeInTheDocument();

    rerender(<RoomPageClient roomId={OTHER_ROOM_ID} />);

    await waitFor(() => {
      expect(mocks.refreshCompletion).toHaveBeenLastCalledWith(OTHER_ROOM_ID);
    });
    expect(screen.getByRole("status", { name: "Carregando sala…" })).toBeInTheDocument();
    expect(screen.queryByText("Conta registrada")).not.toBeInTheDocument();
  });

  it("does not show the previous account's completion after the room is read again", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("participant", "finalized"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.refreshCompletion.mockResolvedValue(decryptedCompletion({ kind: "sign_in" }));

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("Conta registrada")).toBeInTheDocument();

    mocks.refreshCompletion.mockImplementation(() => new Promise(() => undefined));
    act(() => useRoomStore.getState().reset());
    act(() => useRoomStore.getState().install(roomView("participant", "finalized")));

    expect(screen.getByRole("status", { name: "Carregando sala…" })).toBeInTheDocument();
    expect(screen.queryByText("Conta registrada")).not.toBeInTheDocument();
  });

  it("opens the invitation from the one-time ?invite=1 flag and strips it from history", async () => {
    const user = userEvent.setup();
    window.history.replaceState(null, "", `/room/${ROOM_ID}?invite=1&tab=itens`);
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<StrictMode><RoomPageClient roomId={ROOM_ID} /></StrictMode>);

    expect(await screen.findByText("host:open")).toBeInTheDocument();
    expect(screen.getByText("convite-aberto")).toBeInTheDocument();
    expect(window.location.search).toBe("?tab=itens");

    await user.click(screen.getByRole("button", { name: "Fechar convite" }));
    expect(screen.getByText("convite-fechado")).toBeInTheDocument();
  });

  it("does not auto-open the invitation on reload without the flag", async () => {
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host"));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<StrictMode><RoomPageClient roomId={ROOM_ID} /></StrictMode>);

    expect(await screen.findByText("host:open")).toBeInTheDocument();
    expect(screen.getByText("convite-fechado")).toBeInTheDocument();
  });

  it("maps canonical payer identities to active room participant indexes", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(hostViewWithCanonicalPayer());
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.finalize.mockResolvedValue(undefined);

    render(<RoomPageClient roomId={ROOM_ID} />);

    expect(await screen.findByText("Revisar conta")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Selecionar pagador" }));
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    await waitFor(() => {
      expect(mocks.finalize).toHaveBeenCalledWith(expect.objectContaining({
        roomId: ROOM_ID,
        expectedRevision: 4,
        payload: expect.objectContaining({
          payers: [{ participantIndex: 1, amountCents: 1_000 }],
        }),
      }));
    });
  });

  it("celebrates the recorded bill only for the host who recorded it here", async () => {
    const user = userEvent.setup();
    mocks.refreshCompletion.mockResolvedValue(decryptedCompletion({ kind: "sign_in" }));
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(hostViewWithCanonicalPayer());
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.finalize.mockImplementation(async () => {
      const current = roomView("host", "finalized");
      useRoomStore.getState().install({ ...current, room: { ...current.room, revision: 5 } });
      throw new RequestError("network");
    });
    mocks.me = { id: "user-host", name: "Ana" };
    const { rerender, unmount } = render(<RoomPageClient roomId={ROOM_ID} />);

    await screen.findByText("Revisar conta");
    await user.click(screen.getByRole("button", { name: "Selecionar pagador" }));
    await user.click(screen.getByRole("button", { name: "Confirmar" }));

    expect(await screen.findByText("Conta registrada")).toBeInTheDocument();
    expect(screen.getByText("registrada-agora")).toBeInTheDocument();

    mocks.me = { id: "user-other", name: "Bia" };
    rerender(<RoomPageClient roomId={ROOM_ID} />);
    expect(screen.queryByText("registrada-agora")).not.toBeInTheDocument();
    unmount();

    render(<RoomPageClient roomId={ROOM_ID} />);
    expect(await screen.findByText("Conta registrada")).toBeInTheDocument();
    expect(screen.queryByText("registrada-agora")).not.toBeInTheDocument();
  });

  it("lets the host return from closed review to correct choices", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host", "closed"));
    });

    render(<RoomPageClient roomId={ROOM_ID} />);

    expect(await screen.findByText("Revisar conta")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Corrigir escolhas" }));
    expect(screen.getByText("host:closed")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(screen.getByText("Revisar conta")).toBeInTheDocument();
  });

  it("loads the finalization routes for a closed host before the review previews the room", async () => {
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(roomView("host", "closed"));
    });
    mocks.readRoutes.mockResolvedValue([{ roomParticipantId: PARTICIPANT_ID, userId: "user-host" }]);

    render(<RoomPageClient roomId={ROOM_ID} />);

    expect(await screen.findByText("rotas:1")).toBeInTheDocument();
    expect(mocks.readRoutes).toHaveBeenCalledWith(ROOM_ID, 4);
  });

  it("opens the leftover review from the host footer and returns to the board", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(hostLeftoverView("open", 2, []));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Revisar sobras" }));
    expect(screen.getByRole("button", { name: "Dividir sobras" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Revisar sobras" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Voltar da revisão" }));
    expect(await screen.findByRole("button", { name: "Revisar sobras" })).toBeInTheDocument();
  });

  it("sends the leftovers the review shows to the room and returns to the board after the split", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(hostLeftoverView("open", 2, []));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Revisar sobras" }));
    await user.click(screen.getByRole("button", { name: "Dividir sobras" }));

    expect(mocks.splitLeftovers).toHaveBeenCalledWith({
      roomId: ROOM_ID,
      items: [{ itemId: ITEM_ID, expectedItemRevision: 2 }],
      participantIds: [PARTICIPANT_ID],
    });
    expect(await screen.findByRole("button", { name: "Revisar sobras" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Dividir sobras" })).not.toBeInTheDocument();
  });

  it("keeps the leftover review open with the stale message when the split is rejected", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(hostLeftoverView("open", 2, []));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.splitLeftovers.mockRejectedValueOnce(new RequestError("stale_version"));

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Revisar sobras" }));
    await user.click(screen.getByRole("button", { name: "Dividir sobras" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Essa conta mudou durante a edição. É preciso recarregar antes de salvar.",
    );
    expect(screen.getByRole("button", { name: "Dividir sobras" })).toBeInTheDocument();
  });

  it("does not announce a leftover the host's own split takes", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(hostLeftoverView("open", 2, []));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.splitLeftovers.mockImplementation(async () => {
      useRoomStore
        .getState()
        .install(hostLeftoverView("open", 3, [{ itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 120_000 }]));
    });

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Revisar sobras" }));
    await user.click(screen.getByRole("button", { name: "Dividir sobras" }));

    expect(await screen.findByRole("button", { name: "Revisar sobras" })).toBeInTheDocument();
    expect(screen.queryByText("Ana pegou o Prato que sobrou")).not.toBeInTheDocument();
  });

  it("tells the host when someone takes a listed leftover while the review is open", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(hostLeftoverView("open", 2, []));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Revisar sobras" }));

    act(() => {
      useRoomStore
        .getState()
        .install(hostLeftoverView("open", 3, [{ itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 120_000 }]));
    });

    expect(await screen.findByText("Ana pegou o Prato que sobrou")).toBeInTheDocument();
  });

  it("clears the claimed-item notice from the leftover review when the split succeeds", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(hostLeftoverView("open", 2, []));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Revisar sobras" }));
    act(() => {
      useRoomStore
        .getState()
        .install(hostLeftoverView("open", 3, [{ itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 120_000 }]));
    });

    expect(await screen.findByText("Ana pegou o Prato que sobrou")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Dividir sobras" }));

    expect(await screen.findByRole("button", { name: "Revisar sobras" })).toBeInTheDocument();
    expect(screen.queryByText("Ana pegou o Prato que sobrou")).not.toBeInTheDocument();
  });

  it("shows the second leftover notice after the first one finishes", async () => {
    const user = userEvent.setup();
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(twoLeftoversView(2, []));
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Revisar sobras" }));
    act(() => {
      useRoomStore.getState().install(
        twoLeftoversView(3, [
          { itemId: ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 120_000 },
          { itemId: SECOND_ITEM_ID, participantId: USER_PARTICIPANT_ID, ticks: 120_000 },
        ]),
      );
    });

    expect(await screen.findByText("Ana pegou o Prato que sobrou")).toBeInTheDocument();
    expect(screen.queryByText("Ana pegou a Cerveja que sobrou")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Concluir aviso" }));

    expect(await screen.findByText("Ana pegou a Cerveja que sobrou")).toBeInTheDocument();
    expect(screen.queryByText("Ana pegou o Prato que sobrou")).not.toBeInTheDocument();
  });

  it("sends the guest's done choice to the open room", async () => {
    const user = userEvent.setup();
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(guestOpenView());
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Já escolhi tudo" }));

    expect(mocks.setDone).toHaveBeenCalledWith({ roomId: ROOM_ID, done: true });
  });

  it("shows the room-closed message when the done write is rejected", async () => {
    const user = userEvent.setup();
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(guestOpenView());
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.setDone.mockRejectedValueOnce(new RequestError("room_closed"));

    render(<RoomPageClient roomId={ROOM_ID} />);

    await user.click(await screen.findByRole("button", { name: "Já escolhi tudo" }));

    expect(await screen.findByText("A escolha de itens já foi encerrada.")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("sends one done write while the first is still pending", async () => {
    const user = userEvent.setup();
    mocks.memberToken = `armm1_${"B".repeat(43)}`;
    mocks.refresh.mockImplementation(async () => {
      useRoomStore.getState().install(guestOpenView());
      useRoomStore.getState().setConnected(ROOM_ID, true);
    });
    mocks.setDone.mockReturnValue(new Promise<void>(() => undefined));

    render(<RoomPageClient roomId={ROOM_ID} />);

    const doneButton = await screen.findByRole("button", { name: "Já escolhi tudo" });
    await user.click(doneButton);
    await user.click(doneButton);

    expect(mocks.setDone).toHaveBeenCalledTimes(1);
  });
});
