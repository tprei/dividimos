import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { withoutOpenedIdentity } from "@/groups/domain/group-snapshot";
import { me, namedMember, snapshot } from "@/test/store-fixtures";
import type { WizardFlow } from "./use-wizard-flow";
import { useRoomCompany } from "./use-room-company";
import { scannedReceipt } from "@/test/receipt-fixtures";

const receipt = scannedReceipt({ merchant: "Boteco da Esquina", totalCents: 25_289 });
const truco = snapshot("truco", {
  group: { ...snapshot("truco").group, name: "Truco de quinta" },
  members: [namedMember(me.id, "accepted", me.name), namedMember("user-2", "accepted", "Bob Reis")],
});

type Input = Parameters<typeof useRoomCompany>[0];

function renderAsking({
  startGroup = null as Input["group"]["startGroup"],
  groups = [truco],
  groupsPending = false,
  error = null as string | null,
  roomTarget = null as WizardFlow["roomTarget"],
} = {}) {
  const room = {
    shareReceipt: vi.fn(async () => undefined),
    clearError: vi.fn(),
    leaveReceipt: vi.fn(),
    pending: false,
    error,
  };
  const group: Input["group"] = {
    startGroup,
    roomGroups: groups,
    choosesRoomGroup: groupsPending || groups.length > 0,
    asksRoomGroupFirst: false,
    assignmentRoomEntry: room,
  };
  const flow = { roomTarget, dispatch: vi.fn() };
  const { result } = renderHook(() => useRoomCompany({ meId: me.id, groupsPending, group, flow, onLeave: vi.fn() }));
  return { result, room };
}

const share = (result: { current: ReturnType<typeof useRoomCompany> }) =>
  act(() => result.current.shareReceipt(receipt, "2026-12-25"));

describe("useRoomCompany", () => {
  it("creates the room at once for the group picked before the camera", () => {
    const { result, room } = renderAsking({ roomTarget: { kind: "existing", groupId: "truco" } });
    share(result);

    expect(room.shareReceipt).toHaveBeenCalledExactlyOnceWith(receipt, "2026-12-25", {
      kind: "existing",
      groupId: "truco",
    });
    expect(result.current.company).toBeNull();
  });

  it.each([
    { from: "a bill started in the group", asked: { startGroup: truco }, label: "Criar sala em Truco de quinta" },
    {
      from: "the group picked before the camera",
      asked: { roomTarget: { kind: "existing" as const, groupId: "truco" } },
      label: "Criar sala em Truco de quinta",
    },
    {
      from: "a conversation",
      asked: {
        startGroup: {
          ...truco,
          dmCounterparty: { id: "caio", handle: "caio", name: "Caio Nunes", avatarUrl: null, isBot: false },
        },
      },
      label: "Criar sala com Caio",
    },
    {
      from: "a group whose name is still sealed",
      asked: { startGroup: withoutOpenedIdentity(truco) },
      label: undefined,
    },
    { from: "a new group", asked: { roomTarget: { kind: "new" as const, name: "Churras" } }, label: undefined },
    { from: "a receipt with no group yet", asked: {}, label: undefined },
  ])("says on the button where the room goes: $from", ({ asked, label }) => {
    expect(renderAsking(asked).result.current.shareLabel).toBe(label);
  });

  it("names a group left unnamed before the camera after the restaurant", () => {
    const { result, room } = renderAsking({ roomTarget: { kind: "new", name: "" } });
    share(result);

    expect(room.shareReceipt).toHaveBeenCalledExactlyOnceWith(receipt, "2026-12-25", {
      kind: "new",
      name: "Boteco da Esquina",
    });
  });

  it("creates the room at once for someone with no groups", () => {
    const { result, room } = renderAsking({ groups: [] });
    share(result);

    expect(room.shareReceipt).toHaveBeenCalledExactlyOnceWith(receipt, "2026-12-25");
    expect(result.current.company).toBeNull();
  });

  it("creates the room only after a group is picked", () => {
    const { result, room } = renderAsking();
    share(result);
    expect(room.shareReceipt).not.toHaveBeenCalled();

    act(() => result.current.company?.onPickGroup("truco"));
    expect(room.shareReceipt).toHaveBeenCalledExactlyOnceWith(receipt, "2026-12-25", {
      kind: "existing",
      groupId: "truco",
    });
  });

  it("shows no group to tap until every name is open", () => {
    const { result } = renderAsking({ groups: [truco, withoutOpenedIdentity(truco)], groupsPending: true });
    share(result);

    expect(result.current.company).toMatchObject({ groups: [], groupsPending: true });
  });

  it("forgets a failed try when the question closes and when it opens again", () => {
    const { result, room } = renderAsking({ error: "Parece que você está sem conexão." });
    share(result);
    expect(room.clearError).toHaveBeenCalledTimes(1);

    act(() => result.current.company?.onBack());
    expect(room.clearError).toHaveBeenCalledTimes(2);
    expect(result.current.company).toBeNull();
  });
});
