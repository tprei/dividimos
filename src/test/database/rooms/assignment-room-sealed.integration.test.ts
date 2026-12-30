import { describe, expect, it } from "vitest";
import { toPgBytea } from "@/shared/kernel/bytes";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import type { CreateRoomInput } from "@/rooms/domain/room";
import { adminClient, isIntegrationTestReady } from "@/test/integration-setup";
import {
  createE2eeActor,
  createTestUsers,
  dmArgs,
  expectRpcError,
  rpcDecoded,
  withPg,
} from "@/test/integration-helpers";
import type { E2eeActor } from "@/test/e2ee-actor";
import { createKeyedGroup } from "@/test/e2ee-actor-fixtures";
import { anonymousVisitor, openActorRoom, prepareActorKeyedRoom } from "@/test/e2ee-actor-room";

function memberToken(): string {
  return `armm1_${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url")}`;
}

const header = {
  title: "Almoço",
  occurredOn: "2026-09-26",
  serviceFeeBasisPoints: 0,
  fixedFeeCents: 0,
  discountCents: 0,
};
const items: CreateRoomInput["items"] = [
  {
    description: "Prato",
    quantityMilliunits: 1_000,
    unitPriceCents: 4_000,
    totalPriceCents: 4_000,
    splitMode: "per_unit",
  },
];

async function openSealedRoom() {
  const [host] = await createTestUsers(1);
  const actor = await createE2eeActor(host);
  const groupId = await createKeyedGroup({ owner: host, accepted: [], name: "Almoço" });
  const room = await openActorRoom(actor, {
    groupTarget: { kind: "existing", groupId },
    header,
    items,
    hostName: "Anfitrião",
  });
  return { host, room };
}

async function finalizedGuestRoom() {
  const [ana, carla] = await createTestUsers(2);
  const [host, claimer] = await Promise.all([ana, carla].map(createE2eeActor));
  const room = await openActorRoom(host, {
    hostName: ana.name,
    groupTarget: { kind: "new", name: "Almoço" },
    header,
    items,
  });
  const guest = await room.join(anonymousVisitor(), "Convidado");
  await room.claim(0, [
    { participantId: room.hostParticipantId, ticks: 60_000 },
    { participantId: guest.participantId, ticks: 60_000 },
  ]);
  const prepared = await host.prepareRoomFinalize({
    view: await room.close(),
    roomKey: room.roomKey,
    payers: [{ participantIndex: 0, amountCents: 4_000 }],
  });
  await prepared.send();
  return { host: ana, claimer, room, guest };
}

async function expectReplayThenReusedRoomIdRejected(host: E2eeActor, groupTarget: CreateRoomInput["groupTarget"]) {
  const prepared = await prepareActorKeyedRoom(host, {
    groupTarget,
    header,
    items,
    participants: [{ id: crypto.randomUUID(), displayName: "Anfitrião", userId: host.userId }],
  });
  const created = await host.client.rpc("create_assignment_room", prepared.args);
  expect(created.error).toBeNull();

  const replay = await host.client.rpc("create_assignment_room", prepared.args);
  expect(replay.error).toBeNull();
  expect(replay.data).toEqual(created.data);

  const reused = { ...prepared.args, p_header_ct: toPgBytea(crypto.getRandomValues(new Uint8Array(64))) };
  const message = await expectRpcError(host.client.rpc("create_assignment_room", reused));
  expect(message).toContain("invalid_argument");
}

describe.skipIf(!isIntegrationTestReady)("salas de rateio selada", () => {
  it("convidado entra com identidade selada e recebe apenas o snapshot selado", async () => {
    const { room } = await openSealedRoom();

    const { data, error } = await anonymousVisitor().rpc("join_assignment_room", {
      p_room_id: room.roomId,
      p_join_token: room.joinToken,
      p_member_token: memberToken(),
      p_participant_id: crypto.randomUUID(),
      p_person_ct: toPgBytea(crypto.getRandomValues(new Uint8Array(64))),
    });

    expect(error).toBeNull();
    const body = JSON.stringify(data);
    expect(body).not.toContain("Almoço");
    expect(body).not.toContain("Prato");
  });

  it("rejeita identidade selada fora do limite de bytes", async () => {
    const { room } = await openSealedRoom();

    const message = await expectRpcError(
      anonymousVisitor().rpc("join_assignment_room", {
        p_room_id: room.roomId,
        p_join_token: room.joinToken,
        p_member_token: memberToken(),
        p_participant_id: crypto.randomUUID(),
        p_person_ct: toPgBytea(crypto.getRandomValues(new Uint8Array(10))),
      }),
    );
    expect(message).toContain("invalid_argument");
  });

  it("não expõe texto claro do cabeçalho nem dos itens nas linhas da sala", async () => {
    const { room } = await openSealedRoom();

    const { rows: columns } = await withPg((pg) =>
      pg.query<{ table_name: string; column_name: string }>(
        `SELECT table_name, column_name
           FROM information_schema.columns
          WHERE table_schema = 'public'
            AND ((table_name = 'assignment_rooms' AND column_name = 'header')
              OR (table_name = 'assignment_room_items' AND column_name IN ('description', 'unit_price_cents', 'total_price_cents', 'icon'))
              OR (table_name = 'assignment_room_participants' AND column_name = 'display_name'))`,
      ),
    );
    expect(columns).toEqual([]);

    const { rows } = await withPg((pg) =>
      pg.query<{ row: unknown }>(
        `SELECT to_jsonb(r) AS row FROM public.assignment_rooms r WHERE r.id = $1
         UNION ALL SELECT to_jsonb(i) FROM public.assignment_room_items i WHERE i.room_id = $1
         UNION ALL SELECT to_jsonb(p) FROM public.assignment_room_participants p WHERE p.room_id = $1`,
        [room.roomId],
      ),
    );
    expect(rows.length).toBeGreaterThan(1);
    const body = JSON.stringify(rows);
    expect(body).not.toContain("Almoço");
    expect(body).not.toContain("Prato");
  });

  it("apaga a identidade selada do participante quando a conta é excluída", async () => {
    const { host, room } = await finalizedGuestRoom();

    if (!adminClient) throw new Error("admin client unavailable");
    const { error } = await adminClient.rpc("delete_account", { p_user_id: host.id });
    expect(error).toBeNull();

    const { rows } = await withPg((pg) =>
      pg.query<{ person_ct: Buffer | null; identity_erased_at: Date | null; removed_at: Date | null }>(
        "SELECT person_ct, identity_erased_at, removed_at FROM public.assignment_room_participants WHERE room_id = $1 AND user_id = $2",
        [room.roomId, host.id],
      ),
    );
    expect(rows).toEqual([{ person_ct: null, identity_erased_at: expect.any(Date), removed_at: expect.any(Date) }]);
  });

  it("repete a criação idêntica e rejeita outro cabeçalho com o mesmo id em grupo existente", async () => {
    const [host] = await createTestUsers(1);
    const actor = await createE2eeActor(host);
    const groupId = await createKeyedGroup({ owner: host, accepted: [], name: "Almoço" });
    await expectReplayThenReusedRoomIdRejected(actor, { kind: "existing", groupId });
  });

  it("repete a criação idêntica e rejeita outro cabeçalho com o mesmo id em grupo novo", async () => {
    const [host] = await createTestUsers(1);
    const actor = await createE2eeActor(host);
    await expectReplayThenReusedRoomIdRejected(actor, { kind: "new", name: "Almoço" });
  });

  it("repete a criação idêntica e rejeita outro cabeçalho com o mesmo id em conversa direta", async () => {
    const [host, partner] = await createTestUsers(2);
    const actor = await createE2eeActor(host);
    const { groupId } = await rpcDecoded(
      actor.client,
      "get_or_create_dm",
      await dmArgs(host, partner.id),
      decodeMutationAck,
    );
    await expectReplayThenReusedRoomIdRejected(actor, { kind: "existing", groupId });
  });

  it("repete o resgate do convidado com o mesmo ack e o mesmo keyring", async () => {
    const { claimer, room, guest } = await finalizedGuestRoom();
    const args = { p_room_id: room.roomId, p_member_token: guest.memberToken };

    const first = await claimer.client.rpc("redeem_assignment_room_ledger_guest", args);
    expect(first.error).toBeNull();
    expect(first.data).toMatchObject({
      ack: {
        groupId: expect.any(String),
        expenseId: expect.any(String),
        ledgerVersion: expect.any(Number),
        eventId: expect.any(Number),
      },
      keyring: { groupId: expect.any(String), currentEpoch: expect.any(Number), sealedKeyring: expect.any(String) },
    });

    const second = await claimer.client.rpc("redeem_assignment_room_ledger_guest", args);
    expect(second.error).toBeNull();
    expect(second.data).toEqual(first.data);
  });
});
