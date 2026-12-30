/**
 * Dispatch-claim boundary for POST /api/notify.
 *
 * The route runs against the real database and the real Supabase session
 * reader: the actor signs in for real, the group event is a signed append
 * from the actor's E2EE client, and the claim is the route's real conditional
 * update on group_events.notified_at. Only the outbound push transport is
 * stubbed (notifyUser) — the route requires a deliverable recipient, but a
 * test must not send actual web pushes.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { isIntegrationTestReady, adminClient } from "@/test/integration-setup";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { decodeAnnounceRoomResult } from "@/rooms/infrastructure/room-wire";
import { createKeyedGroup, lunchExpense, splitExpense } from "@/test/e2ee-actor-fixtures";
import { prepareActorKeyedRoom } from "@/test/e2ee-actor-room";
import {
  acceptInvitation,
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  dmArgs,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";

vi.mock("server-only", () => ({}));

const notifyUserMock = vi.hoisted(() => vi.fn());
vi.mock("@/notifications/server/notify-user", () => ({
  notifyUser: (userId: string, payload: unknown) => notifyUserMock(userId, payload),
}));

const cookieJar: Array<{ name: string; value: string }> = [];

vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...cookieJar],
    set: () => {
      // Writes back into a request-scoped cookie store carry no session
      // change these assertions depend on.
    },
  }),
}));

// Imported after the vi.mock factories and the cookieJar declaration: the
// factories close over module state, so the route module must only evaluate
// once that state exists (a static import would resolve them against
// uninitialized bindings).
const { POST } = await import("@/app/api/notify/route");

const AUTH_COOKIE_NAME = `sb-${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname.split(".")[0]}-auth-token`;

/** exp claim of the real access token — the session's true expiry second. */
function accessTokenExpiry(accessToken: string): number {
  const payloadSegment = accessToken.split(".")[1];
  const payload = JSON.parse(Buffer.from(payloadSegment, "base64url").toString("utf8")) as { exp?: unknown };
  if (typeof payload.exp !== "number") {
    throw new Error("access token carries no exp claim");
  }
  return payload.exp;
}

function actAs(user: TestUser): void {
  if (!user.accessToken || !user.refreshToken) {
    throw new Error(`user ${user.handle} has no sign-in tokens`);
  }
  const session = {
    access_token: user.accessToken,
    refresh_token: user.refreshToken,
    token_type: "bearer",
    expires_at: accessTokenExpiry(user.accessToken),
  };
  cookieJar.splice(0, cookieJar.length, {
    name: AUTH_COOKIE_NAME,
    value: `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`,
  });
}

function notifyRequest(eventId: number): Request {
  return new Request("http://localhost/api/notify", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ eventId }),
  });
}

async function claimState(eventId: number): Promise<string | null> {
  const { data, error } = await adminClient!.from("group_events").select("notified_at").eq("id", eventId).single();
  if (error) throw new Error(`claim read failed: ${error.message}`);
  return data.notified_at;
}

function storedEvent(eventId: number | null): number {
  if (eventId === null) throw new Error("the append stored no event");
  return eventId;
}

async function archiveAs(user: TestUser, groupId: string): Promise<void> {
  const { error } = await authenticateAs(user).rpc("archive_group", { p_group_id: groupId });
  if (error) throw new Error(`archive_group failed: ${error.message}`);
}

async function setPreferencesAs(user: TestUser, preferences: Record<string, boolean>): Promise<void> {
  const { error } = await authenticateAs(user).rpc("update_profile", { p_notification_preferences: preferences });
  if (error) throw new Error(`update_profile failed: ${error.message}`);
}

async function archivedAtOf(groupId: string, userId: string): Promise<string | null> {
  const { data, error } = await adminClient!
    .from("group_members")
    .select("archived_at")
    .eq("group_id", groupId)
    .eq("user_id", userId)
    .single();
  if (error) throw new Error(`membership read failed: ${error.message}`);
  return data.archived_at;
}

describe.skipIf(!isIntegrationTestReady)("notify dispatch claim boundary", () => {
  let actor: TestUser;
  let member: TestUser;
  let claimedEventId: number;
  let claimedExpenseId: string;

  beforeAll(async () => {
    [actor, member] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: actor, accepted: [member] });
    const expense = splitExpense(groupId, [actor.id, member.id], [2500, 2500]);
    claimedExpenseId = expense.expenseId;
    const ack = await (await createE2eeActor(actor)).createExpense(expense);
    claimedEventId = storedEvent(ack.eventId);
    expect(await claimState(claimedEventId)).toBeNull();
    actAs(actor);
  });

  beforeEach(() => {
    notifyUserMock.mockReset();
    notifyUserMock.mockResolvedValue({ sent: 0, cleaned: 0, failed: 0 });
  });

  it("lets exactly one of two concurrent requests claim the dispatch", async () => {
    notifyUserMock.mockResolvedValue({ sent: 1, cleaned: 0, failed: 0 });

    const [first, second] = await Promise.all([
      POST(notifyRequest(claimedEventId)),
      POST(notifyRequest(claimedEventId)),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([200, 204]);

    const winner = first.status === 200 ? first : second;
    const body = (await winner.json()) as { recipients: number; sent: number };
    expect(body.recipients).toBe(1); // the other member, never the actor
    expect(body.sent).toBe(1);
    expect(notifyUserMock).toHaveBeenCalledTimes(1);
    expect(notifyUserMock).toHaveBeenCalledWith(member.id, {
      title: "Dividimos",
      body: "Nova atividade em um grupo",
      url: `/app/bill/${claimedExpenseId}`,
      tag: `event-${claimedEventId}`,
    });

    // Single state transition: the claim is held after exactly one dispatch.
    expect(await claimState(claimedEventId)).not.toBeNull();
  });

  it("releases the claim when delivery fails, so a retry can claim again", async () => {
    const groupId = await createKeyedGroup({ owner: actor, accepted: [member] });
    const ack = await (
      await createE2eeActor(actor)
    ).createExpense(splitExpense(groupId, [actor.id, member.id], [2500, 2500]));
    const eventId = storedEvent(ack.eventId);
    expect(await claimState(eventId)).toBeNull();

    notifyUserMock.mockResolvedValue({ sent: 0, cleaned: 0, failed: 2 });

    const failed = await POST(notifyRequest(eventId));
    expect(failed.status).toBe(200);
    expect(await failed.json()).toEqual({
      sent: 0,
      cleaned: 0,
      failed: 2,
      recipients: 1,
      skipped: 0,
    });
    // The failed delivery must not wedge the event: the claim is released.
    expect(await claimState(eventId)).toBeNull();

    notifyUserMock.mockResolvedValue({ sent: 1, cleaned: 0, failed: 0 });
    const retried = await POST(notifyRequest(eventId));
    expect(retried.status).toBe(200);
    expect(await retried.json()).toMatchObject({ sent: 1, failed: 0 });
    expect(await claimState(eventId)).not.toBeNull();
  });
});

describe.skipIf(!isIntegrationTestReady)("notify dispatch for signed ledger appends", () => {
  const GENERIC = { title: "Dividimos", body: "Nova atividade em um grupo" };

  beforeEach(() => {
    notifyUserMock.mockReset();
  });

  it("claims a signed expense once under concurrent requests and pushes only generic text", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const eventId = storedEvent((await (await createE2eeActor(ana)).createExpense(meal)).eventId);
    actAs(ana);
    notifyUserMock.mockResolvedValue({ sent: 1, cleaned: 0, failed: 0 });

    const responses = await Promise.all([POST(notifyRequest(eventId)), POST(notifyRequest(eventId))]);

    expect(responses.map(({ status }) => status).sort()).toEqual([200, 204]);
    expect(notifyUserMock.mock.calls).toEqual([
      [bruno.id, { ...GENERIC, url: `/app/bill/${meal.expenseId}`, tag: `event-${eventId}` }],
    ]);
    expect(await claimState(eventId)).not.toBeNull();
  });

  it("releases a signed payment's claim when delivery fails and reaches the creditor on retry", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const [owner, debtor] = await Promise.all([createE2eeActor(ana), createE2eeActor(bruno)]);
    await owner.createExpense(lunchExpense(groupId, [ana.id, bruno.id]));
    const settlementId = crypto.randomUUID();
    const eventId = storedEvent(
      (
        await debtor.recordSettlement({
          groupId,
          settlementId,
          operationId: settlementId,
          fromKind: "user",
          fromId: bruno.id,
          toUserId: ana.id,
          amountCents: 800,
          allowOverpay: false,
        })
      ).eventId,
    );
    actAs(bruno);
    notifyUserMock.mockResolvedValue({ sent: 0, cleaned: 0, failed: 1 });

    const failed = await POST(notifyRequest(eventId));
    expect(await failed.json()).toEqual({ sent: 0, cleaned: 0, failed: 1, recipients: 1, skipped: 0 });
    expect(await claimState(eventId)).toBeNull();

    notifyUserMock.mockResolvedValue({ sent: 1, cleaned: 0, failed: 0 });
    const retried = await POST(notifyRequest(eventId));
    expect(await retried.json()).toMatchObject({ sent: 1, recipients: 1 });
    const generic = [ana.id, { ...GENERIC, url: "/app", tag: `event-${eventId}` }];
    expect(notifyUserMock.mock.calls).toEqual([generic, generic]);
    expect(await claimState(eventId)).not.toBeNull();
  });
});

describe.skipIf(!isIntegrationTestReady)("notify dispatch — structural generic copy across channels", () => {
  beforeEach(() => {
    notifyUserMock.mockReset();
    notifyUserMock.mockResolvedValue({ sent: 1, cleaned: 0, failed: 0 });
  });

  it("pushes generic invite copy for a group invitation without group or actor names", async () => {
    const [ana, bruno] = await createTestUsers(2, { name: "Pessoa Secreta" });
    const owner = await createE2eeActor(ana);
    const ack = await rpcDecoded(
      owner.client,
      "create_group",
      await createGroupArgs(ana, "Viagem Secreta", [bruno.id]),
      decodeMutationAck,
    );
    const eventId = storedEvent(ack.eventId);
    actAs(ana);

    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
    expect(notifyUserMock.mock.calls).toEqual([
      [
        bruno.id,
        {
          title: "Dividimos",
          body: "Você recebeu um convite",
          url: `/app/groups/${ack.groupId}`,
          tag: `event-${eventId}`,
        },
      ],
    ]);
  });

  it("pushes generic invite and conversation copy for DM events without names or money", async () => {
    const [ana, bruno] = await createTestUsers(2, { name: "Contato Secreto" });
    const owner = await createE2eeActor(ana);
    const dm = await rpcDecoded(owner.client, "get_or_create_dm", await dmArgs(ana, bruno.id), decodeMutationAck);
    const inviteEventId = storedEvent(dm.eventId);
    actAs(ana);

    const inviteRes = await POST(notifyRequest(inviteEventId));
    expect(inviteRes.status).toBe(200);
    expect(notifyUserMock.mock.calls).toEqual([
      [
        bruno.id,
        {
          title: "Dividimos",
          body: "Você recebeu um convite",
          url: `/app/conversations/${ana.id}`,
          tag: `event-${inviteEventId}`,
        },
      ],
    ]);

    await acceptInvitation(bruno, dm.groupId);
    notifyUserMock.mockClear();
    const meal = lunchExpense(dm.groupId, [ana.id, bruno.id]);
    const expenseEventId = storedEvent((await owner.createExpense(meal)).eventId);

    const expenseRes = await POST(notifyRequest(expenseEventId));
    expect(expenseRes.status).toBe(200);
    expect(notifyUserMock.mock.calls).toEqual([
      [
        bruno.id,
        {
          title: "Dividimos",
          body: "Nova atividade em uma conversa",
          url: `/app/bill/${meal.expenseId}`,
          tag: `event-${expenseEventId}`,
        },
      ],
    ]);
  });

  it("pushes generic copy for nudges and room announcements without names, titles or money", async () => {
    const [ana, bruno] = await createTestUsers(2, { name: "Membro Secreto" });
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], name: "Churrasco Privado" });
    const owner = await createE2eeActor(ana);
    const nudge = await rpcDecoded(
      owner.client,
      "send_nudge",
      { p_group_id: groupId, p_user_id: bruno.id },
      decodeMutationAck,
    );
    const nudgeEventId = storedEvent(nudge.eventId);
    actAs(ana);

    const nudgeRes = await POST(notifyRequest(nudgeEventId));
    expect(nudgeRes.status).toBe(200);
    expect(notifyUserMock.mock.calls).toEqual([
      [bruno.id, { title: "Dividimos", body: "Nova atividade em um grupo", url: "/app", tag: `event-${nudgeEventId}` }],
    ]);

    notifyUserMock.mockClear();
    const room = await prepareActorKeyedRoom(owner, {
      groupTarget: { kind: "existing", groupId },
      header: {
        title: "Jantar Confidencial",
        occurredOn: "2026-11-26",
        serviceFeeBasisPoints: 1_000,
        fixedFeeCents: 100,
        discountCents: 0,
      },
      items: [
        {
          description: "Picanha",
          quantityMilliunits: 1_000,
          unitPriceCents: 9_500,
          totalPriceCents: 9_500,
          splitMode: "per_unit",
        },
      ],
      participants: [{ id: crypto.randomUUID(), displayName: ana.name, userId: ana.id }],
    });
    await room.send();
    const announced = await rpcDecoded(
      owner.client,
      "announce_assignment_room",
      { p_room_id: room.roomId },
      decodeAnnounceRoomResult,
    );

    const roomRes = await POST(notifyRequest(announced.eventId));
    expect(roomRes.status).toBe(200);
    expect(notifyUserMock.mock.calls).toEqual([
      [
        bruno.id,
        {
          title: "Dividimos",
          body: "Divisão de itens disponível",
          url: `/app/groups/${groupId}`,
          tag: `event-${announced.eventId}`,
        },
      ],
    ]);
  });
});

describe.skipIf(!isIntegrationTestReady)("notify dispatch for archived accepted members", () => {
  beforeEach(() => {
    notifyUserMock.mockReset();
    notifyUserMock.mockResolvedValue({ sent: 1, cleaned: 0, failed: 0 });
  });

  it("pushes a money event to an archived accepted member and leaves the archive in place", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const meal = lunchExpense(groupId, [ana.id, bruno.id]);
    const eventId = storedEvent((await owner.createExpense(meal)).eventId);
    await archiveAs(bruno, groupId);
    const archivedAt = await archivedAtOf(groupId, bruno.id);
    expect(archivedAt).not.toBeNull();
    actAs(ana);

    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
    expect(notifyUserMock.mock.calls).toEqual([
      [
        bruno.id,
        {
          title: "Dividimos",
          body: "Nova atividade em um grupo",
          url: `/app/bill/${meal.expenseId}`,
          tag: `event-${eventId}`,
        },
      ],
    ]);
    expect(await archivedAtOf(groupId, bruno.id)).toBe(archivedAt);
  });

  it("pushes a nudge to an archived accepted member as the only target", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno, carla] });
    await archiveAs(bruno, groupId);
    const owner = await createE2eeActor(ana);
    const nudge = await rpcDecoded(
      owner.client,
      "send_nudge",
      { p_group_id: groupId, p_user_id: bruno.id },
      decodeMutationAck,
    );
    const eventId = storedEvent(nudge.eventId);
    actAs(ana);

    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
    expect(notifyUserMock.mock.calls).toEqual([
      [bruno.id, { title: "Dividimos", body: "Nova atividade em um grupo", url: "/app", tag: `event-${eventId}` }],
    ]);
  });

  it("sends nothing when the recipient blocked the actor, and the event stays claimed", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const eventId = storedEvent((await owner.createExpense(lunchExpense(groupId, [ana.id, bruno.id]))).eventId);
    await archiveAs(bruno, groupId);
    const { error } = await authenticateAs(bruno).rpc("block_user", { p_user_id: ana.id });
    if (error) throw new Error(`block_user failed: ${error.message}`);
    actAs(ana);

    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 });
    expect(notifyUserMock).not.toHaveBeenCalled();
    expect(await claimState(eventId)).not.toBeNull();
  });

  it("suppresses a money push to an archived member who turned expense notifications off", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const eventId = storedEvent((await owner.createExpense(lunchExpense(groupId, [ana.id, bruno.id]))).eventId);
    await archiveAs(bruno, groupId);
    await setPreferencesAs(bruno, { expenses: false });
    actAs(ana);

    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 });
    expect(notifyUserMock).not.toHaveBeenCalled();
  });

  it("answers 204 and leaves the event unclaimed when an archived member dispatches another member's event", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const eventId = storedEvent((await owner.createExpense(lunchExpense(groupId, [ana.id, bruno.id]))).eventId);
    await archiveAs(bruno, groupId);
    actAs(bruno);

    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(204);
    expect(notifyUserMock).not.toHaveBeenCalled();
    expect(await claimState(eventId)).toBeNull();
  });

  it("sends nothing for a nudge whose target was removed before dispatch", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno] });
    const owner = await createE2eeActor(ana);
    const nudge = await rpcDecoded(
      owner.client,
      "send_nudge",
      { p_group_id: groupId, p_user_id: bruno.id },
      decodeMutationAck,
    );
    const eventId = storedEvent(nudge.eventId);
    const { error } = await owner.client.rpc("remove_member", { p_group_id: groupId, p_user_id: bruno.id });
    if (error) throw new Error(`remove_member failed: ${error.message}`);
    actAs(ana);

    const res = await POST(notifyRequest(eventId));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ sent: 0, cleaned: 0, failed: 0, recipients: 0, skipped: 0 });
    expect(notifyUserMock).not.toHaveBeenCalled();
  });

  it("skips an archived bystander for a join and still pushes the other accepted member", async () => {
    const [ana, bruno, carla] = await createTestUsers(3);
    const groupId = await createKeyedGroup({ owner: ana, accepted: [bruno], invited: [carla] });
    await archiveAs(bruno, groupId);
    await acceptInvitation(carla, groupId);
    const { data: join, error } = await adminClient!
      .from("group_events")
      .select("id")
      .eq("group_id", groupId)
      .eq("kind", "member_joined")
      .order("id", { ascending: false })
      .limit(1)
      .single();
    if (error) throw new Error(`join read failed: ${error.message}`);
    actAs(carla);

    const res = await POST(notifyRequest(join.id));

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ sent: 1, recipients: 1 });
    expect(notifyUserMock.mock.calls.map(([userId]) => userId)).toEqual([ana.id]);
  });
});
