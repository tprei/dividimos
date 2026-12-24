import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Group } from "@/groups/domain/group";
import { RequestError } from "@/shared/kernel/request-error";
import { dispatchNotification, notify } from "./announce-event";

const mocks = vi.hoisted(() => ({
  currentEpochKey: vi.fn(),
  pushPreviewEpochKey: vi.fn(),
  sealWebPushPreview: vi.fn(),
}));

vi.mock("@/shared/backend/session", () => ({
  getAuthGeneration: () => 1,
}));
vi.mock("@/keys/application/load-group-keys", () => ({
  currentEpochKey: mocks.currentEpochKey,
  pushPreviewEpochKey: mocks.pushPreviewEpochKey,
}));
vi.mock("@/notifications/infrastructure/sealed-preview", () => ({ sealWebPushPreview: mocks.sealWebPushPreview }));

const GROUP_ID = "6f1c2d3e-4a5b-4c6d-8e9f-0a1b2c3d4e5f";
const EVENT_ID = 42;
const SEALED = { v: 1, ct: "sealed" };

function group(name: string): Group {
  return {
    id: GROUP_ID, kind: "group", name, creatorId: "creator", dmUserA: null, dmUserB: null,
    ledgerVersion: 1, createdAt: "2026-01-01T00:00:00.000Z",
  };
}

const fetchMock = vi.fn();

function postedBodies(): unknown[] {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse((init as RequestInit).body as string));
}

beforeEach(() => {
  fetchMock.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  vi.stubGlobal("fetch", fetchMock);
  mocks.currentEpochKey.mockReset().mockResolvedValue({ epoch: 3, key: {} });
  mocks.pushPreviewEpochKey.mockReset().mockReturnValue({});
  mocks.sealWebPushPreview.mockReset().mockResolvedValue(SEALED);
});
afterEach(() => vi.unstubAllGlobals());

describe("push preview dispatch", () => {
  it("sends the sealed preview when the group name is open and the key is available", async () => {
    await dispatchNotification(EVENT_ID, { groupId: GROUP_ID, kind: "expense_created", group: group("Praia") });

    expect(postedBodies()).toEqual([{ eventId: EVENT_ID, sealed: SEALED }]);
  });

  it("sends the generic notification for a group whose profile is not open, without sealing", async () => {
    await dispatchNotification(EVENT_ID, { groupId: GROUP_ID, kind: "expense_created", group: group("") });

    expect(mocks.sealWebPushPreview).not.toHaveBeenCalled();
    expect(postedBodies()).toEqual([{ eventId: EVENT_ID }]);
  });

  it("sends the generic notification for a locked group", async () => {
    mocks.currentEpochKey.mockRejectedValue(new RequestError("group_locked"));

    await dispatchNotification(EVENT_ID, { groupId: GROUP_ID, kind: "expense_created", group: group("Praia") });

    expect(postedBodies()).toEqual([{ eventId: EVENT_ID }]);
  });

  it("still sends the generic notification and reports the error when sealing fails", async () => {
    const report = vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.sealWebPushPreview.mockRejectedValue(new Error("malformed"));

    notify(EVENT_ID, { groupId: GROUP_ID, kind: "expense_created", group: group("Praia") });

    await vi.waitFor(() => expect(postedBodies()).toEqual([{ eventId: EVENT_ID }]));
    expect(report).toHaveBeenCalledOnce();
    report.mockRestore();
  });
});
