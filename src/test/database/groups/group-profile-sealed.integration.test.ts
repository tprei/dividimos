import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { importAeadKey } from "@/keys/infrastructure/encryption";
import { fromPgBytea, toPgBytea } from "@/shared/kernel/bytes";
import { sealChat } from "@/groups/infrastructure/message-format";
import {
  GROUP_PHOTO_CT_MAX_BYTES,
  openGroupPhoto,
  openGroupProfile,
  sealGroupPhoto,
  sealGroupProfile,
} from "@/groups/infrastructure/group-profile-format";
import { type GroupProfileV1 } from "@/groups/domain/group-profile";
import { sha256 } from "@/keys/infrastructure/hash";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { createActorKeyring, epochProofArgs, sealActorWraps } from "@/test/e2ee-actor-keyring";
import { actorRpcValue, openActorAccount, type ActorSession } from "@/test/e2ee-actor-rpc";
import {
  acceptInvitation,
  authenticateAs,
  createTestUsers,
  expectRpcError,
  withPg,
  type TestUser,
} from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const seed = new Uint8Array(32).fill(27);
const jpeg = Uint8Array.from(
  Buffer.from(
    "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYwLjMxLjEwMgD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBg" +
      "YGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABKAAEAAAAAAAAAAAAAAAAAAAAA" +
      "AQEAAAAAAAAAAAAAAAAAAAAAEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAAgACAw" +
      "EiAAIRAAMRAP/aAAwDAQACEQMRAD8AAA//2Q==",
    "base64",
  ),
);
const original: GroupProfileV1 = { v: 1, name: "Travessia do Iguaçu", avatar: { kind: "initials" } };

async function openDevice(user: TestUser) {
  const session: ActorSession = { userId: user.id, client: authenticateAs(user), seed };
  const account = await openActorAccount(session, new Map());
  const client: SupabaseClient = session.client;
  return {
    user,
    client,
    account,
    ring: createActorKeyring(session, account),
    publicKey: {
      userId: user.id,
      generation: account.generation,
      encryptionPublicRaw: account.encryptionPublicRaw,
    },
  };
}

type Device = Awaited<ReturnType<typeof openDevice>>;

type ProfileSnapshot = {
  current_epoch: number;
  ledger_version: number;
  profile_epoch: number;
  profile_revision: number;
  profile_ct: string;
  profile_create_digest: string;
  profile_photo_id: string | null;
  profile_photo_ct: string | null;
  clear_name: string | null;
  clear_emoji: string | null;
  clear_photo_id: string | null;
  avatar_objects: number;
  invite_events: number;
  epochs: number;
};

async function snapshot(groupId: string): Promise<ProfileSnapshot> {
  const {
    rows: [row],
  } = await withPg((pg) =>
    pg.query<ProfileSnapshot>(
      `
    select current_epoch, ledger_version::int, profile_epoch, profile_revision, profile_ct::text,
           profile_create_digest::text, profile_photo_id, profile_photo_ct::text,
           to_jsonb(g)->>'name' as clear_name, to_jsonb(g)->>'avatar_emoji' as clear_emoji,
           to_jsonb(g)->>'avatar_photo_id' as clear_photo_id,
           (select count(*)::int from storage.objects o where o.bucket_id = 'group-avatars'
              and starts_with(o.name, g.id::text || '/')) as avatar_objects,
           (select count(*)::int from public.group_events e where e.group_id = g.id
              and e.kind = 'member_invited') as invite_events,
           (select count(*)::int from public.group_epochs e where e.group_id = g.id) as epochs
      from public.groups g where g.id = $1`,
      [groupId],
    ),
  );
  if (!row) throw new Error("sealed group not found");
  return row;
}

function rpcData({ data, error }: { data: unknown; error: { message: string } | null }): unknown {
  if (error !== null) throw new Error(error.message);
  return data;
}

async function epochKey(device: Device, groupId: string, epoch: number): Promise<CryptoKey> {
  await device.ring.sync();
  const key = await device.ring.epochKey(groupId, epoch);
  if (key === null) throw new Error(`device ${device.user.id} cannot open epoch ${epoch}`);
  return key;
}

function openSnapshot(groupId: string, row: ProfileSnapshot, key: CryptoKey) {
  return openGroupProfile({
    groupId,
    epoch: row.profile_epoch,
    revision: row.profile_revision,
    key,
    ct: fromPgBytea(row.profile_ct),
  });
}

async function createGroup(owner: Device, members: readonly Device[]) {
  const groupId = crypto.randomUUID();
  const { proof, wraps, raw } = await owner.ring.mint({
    groupId,
    epoch: 1,
    recipients: [owner.publicKey, ...members.map(({ publicKey }) => publicKey)],
  });
  const key = await importAeadKey(raw);
  const ct = await sealGroupProfile({ groupId, epoch: 1, revision: 1, key, value: original });
  const args = {
    p_group_id: groupId,
    p_profile_ct: toPgBytea(ct),
    p_member_ids: members.map(({ user }) => user.id),
    p_wraps: wraps,
    ...epochProofArgs(proof),
  };
  const ack = actorRpcValue(await owner.client.rpc("create_group", args), decodeMutationAck);
  expect(ack).toEqual({ groupId, ledgerVersion: expect.any(Number), eventId: expect.any(Number) });
  await Promise.all(members.map(({ user }) => acceptInvitation(user, groupId)));
  return { groupId, args, ack, digest: toPgBytea(await sha256(ct)) };
}

async function picture(input: { groupId: string; epoch: number; revision: number; key: CryptoKey; name: string }) {
  const { groupId, epoch, revision, key, name } = input;
  const photoId = crypto.randomUUID();
  const value: GroupProfileV1 = { v: 1, name, avatar: { kind: "photo", photoId } };
  const [profileCt, photoCt] = await Promise.all([
    sealGroupProfile({ groupId, epoch, revision, key, value }),
    sealGroupPhoto({ groupId, epoch, photoId, key, bytes: jpeg }),
  ]);
  return {
    value,
    args: {
      p_group_id: groupId,
      p_expected_profile_revision: revision - 1,
      p_profile_epoch: epoch,
      p_profile_ct: toPgBytea(profileCt),
      p_photo_id: photoId,
      p_photo_ct: toPgBytea(photoCt),
    },
  };
}

async function lookupPhoto(client: SupabaseClient, groupId: string, photoId: string): Promise<string | null> {
  const data = rpcData(await client.rpc("get_group_profile_photo", { p_group_id: groupId, p_photo_id: photoId }));
  if (data !== null && typeof data !== "string") throw new Error("photo lookup returned unexpected wire data");
  return data;
}

async function chatWrite(device: Device, groupId: string, key: CryptoKey) {
  const scope = {
    groupId,
    epoch: 1,
    clientId: crypto.randomUUID(),
    senderId: device.user.id,
    senderGeneration: device.account.generation,
  };
  const chat = await sealChat({ scope, key, signingKey: device.account.signingKey, text: "Só participantes aceitos" });
  return {
    p_group_id: groupId,
    p_epoch: scope.epoch,
    p_client_id: scope.clientId,
    p_sender_generation: scope.senderGeneration,
    p_ct: toPgBytea(chat.ct),
    p_commitment: toPgBytea(chat.commitment),
    p_signature: toPgBytea(chat.signature),
  };
}

const noClearProfile = { clear_name: null, clear_emoji: null, clear_photo_id: null, avatar_objects: 0 };

describe.skipIf(!isIntegrationTestReady)("sealed group profile RPCs", () => {
  it("creates a keyed profile and limits the current photo to accepted members and eligible direct invites", async () => {
    const [alice, bob, carol, dave] = await createTestUsers(4);
    const [owner, member, invitee] = await Promise.all([alice, bob, carol].map(openDevice));
    const outsider = authenticateAs(dave);
    const created = await createGroup(owner, [member]);
    const { groupId } = created;
    const [initial, ownerKey, memberKey] = await Promise.all([
      snapshot(groupId),
      epochKey(owner, groupId, 1),
      epochKey(member, groupId, 1),
    ]);
    expect(initial).toMatchObject({
      ...noClearProfile,
      current_epoch: 1,
      profile_epoch: 1,
      profile_revision: 1,
      profile_ct: created.args.p_profile_ct,
      profile_create_digest: created.digest,
      profile_photo_id: null,
      profile_photo_ct: null,
      invite_events: 1,
      epochs: 1,
    });
    await expect(openSnapshot(groupId, initial, memberKey)).resolves.toEqual(original);

    const wraps = await sealActorWraps({
      groupId,
      recipients: [invitee.publicKey],
      epochs: member.ring.allEpochs(groupId),
    });
    const invitation = actorRpcValue(
      await member.client.rpc("invite_member", {
        p_group_id: groupId,
        p_user_id: invitee.user.id,
        p_wraps: wraps,
      }),
      decodeMutationAck,
    );
    const { args, value } = await picture({ groupId, epoch: 1, revision: 2, key: ownerKey, name: original.name });
    const { p_photo_id: photoId, p_photo_ct: photoCt } = args;
    const version = invitation.ledgerVersion + 1;
    expect(rpcData(await owner.client.rpc("set_group_avatar", args))).toEqual({
      groupId,
      ledgerVersion: version,
      profileRevision: 2,
    });

    const [current, inviteKey, served, broadcast] = await Promise.all([
      snapshot(groupId),
      epochKey(invitee, groupId, 1),
      Promise.all([owner, member, invitee].map(({ client }) => lookupPhoto(client, groupId, photoId))),
      withPg((pg) =>
        pg.query<{ payload: unknown }>(
          `
        select payload - 'id' as payload from realtime.messages
         where topic = $1 and event = 'ledger' and payload->>'ledger_version' = $2`,
          [`group:${groupId}`, String(version)],
        ),
      ),
    ]);
    expect(current).toMatchObject({
      ...noClearProfile,
      profile_epoch: 1,
      profile_revision: 2,
      ledger_version: version,
      profile_ct: args.p_profile_ct,
      profile_create_digest: created.digest,
      profile_photo_id: photoId,
      profile_photo_ct: photoCt,
    });
    expect(broadcast.rows).toEqual([
      { payload: { group_id: groupId, ledger_version: version, event_id: invitation.eventId } },
    ]);
    expect(served).toEqual([photoCt, photoCt, photoCt]);
    await expect(openSnapshot(groupId, current, inviteKey)).resolves.toEqual(value);
    const ct = fromPgBytea(served[2] ?? "");
    const photo = { groupId, epoch: 1, photoId, key: inviteKey, ct };
    expect(ct).not.toEqual(jpeg);
    await expect(openGroupPhoto(photo)).resolves.toEqual(jpeg);

    const wrongId = crypto.randomUUID();
    const wrongGroup = crypto.randomUUID();
    await expect(openGroupPhoto({ ...photo, photoId: wrongId })).rejects.toMatchObject({ code: "decrypt_failed" });
    await expect(openGroupPhoto({ ...photo, groupId: wrongGroup })).rejects.toMatchObject({ code: "decrypt_failed" });
    expect(
      await Promise.all([
        lookupPhoto(member.client, groupId, wrongId),
        lookupPhoto(invitee.client, groupId, wrongId),
        lookupPhoto(member.client, wrongGroup, photoId),
        lookupPhoto(outsider, wrongGroup, photoId),
        lookupPhoto(outsider, groupId, photoId),
        lookupPhoto(outsider, groupId, wrongId),
      ]),
    ).toEqual([null, null, null, null, null, null]);

    const message = rpcData(await owner.client.rpc("send_message", await chatWrite(owner, groupId, ownerKey)));
    const page = {
      p_group_id: groupId,
      p_chat_version: 1,
      p_limit: 10,
      p_message_before_created_at: null,
      p_message_before_id: null,
      p_event_before_created_at: null,
      p_event_before_id: null,
    };
    const [memberPage, invitedMetadata, readDenied, sendDenied, editDenied, outsiderEdit] = await Promise.all([
      member.client.rpc("get_ledger_conversation", page),
      invitee.client.rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }),
      expectRpcError(invitee.client.rpc("get_ledger_conversation", page)),
      expectRpcError(invitee.client.rpc("send_message", await chatWrite(invitee, groupId, inviteKey))),
      expectRpcError(invitee.client.rpc("set_group_avatar", args)),
      expectRpcError(outsider.rpc("set_group_avatar", args)),
    ]);
    expect(rpcData(memberPage)).toMatchObject({ messages: [message] });
    expect(rpcData(invitedMetadata)).toMatchObject({ lastMessage: null, unreadCount: 0 });
    expect([readDenied, sendDenied, editDenied, outsiderEdit]).toEqual(Array(4).fill("not_a_member"));

    for (const [blocker, blocked] of [
      [member, invitee],
      [invitee, owner],
    ]) {
      rpcData(await blocker.client.rpc("block_user", { p_user_id: blocked.user.id }));
      const { rows } = await withPg((pg) =>
        pg.query<{ status: string; invited_by: string }>(
          "select status, invited_by from public.group_members where group_id = $1 and user_id = $2",
          [groupId, carol.id],
        ),
      );
      expect(rows).toEqual([{ status: "invited", invited_by: bob.id }]);
      expect(
        await Promise.all([
          lookupPhoto(invitee.client, groupId, photoId),
          lookupPhoto(invitee.client, groupId, wrongId),
          lookupPhoto(invitee.client, wrongGroup, photoId),
          lookupPhoto(owner.client, groupId, photoId),
        ]),
      ).toEqual([null, null, null, photoCt]);
      rpcData(await blocker.client.rpc("unblock_user", { p_user_id: blocked.user.id }));
      await expect(lookupPhoto(invitee.client, groupId, photoId)).resolves.toBe(photoCt);
    }
  });

  it("serializes profile revisions at the active epoch and replays creation by the original ciphertext digest", async () => {
    const [owner, member, removed] = await Promise.all((await createTestUsers(3)).map(openDevice));
    const created = await createGroup(owner, [member, removed]);
    const { groupId } = created;
    const memberKey = await epochKey(member, groupId, 1);
    const before = await snapshot(groupId);
    const first = await picture({ groupId, epoch: 1, revision: 2, key: memberKey, name: "Foto do grupo" });
    const firstAck = { groupId, ledgerVersion: before.ledger_version + 1, profileRevision: 2 };
    expect(rpcData(await member.client.rpc("set_group_avatar", first.args))).toEqual(firstAck);
    await expect(lookupPhoto(removed.client, groupId, first.args.p_photo_id)).resolves.toBe(first.args.p_photo_ct);

    const stale = await picture({ groupId, epoch: 1, revision: 3, key: memberKey, name: "Epoch anterior" });
    rpcData(await owner.client.rpc("remove_member", { p_group_id: groupId, p_user_id: removed.user.id }));
    await expect(lookupPhoto(removed.client, groupId, first.args.p_photo_id)).resolves.toBeNull();
    await expect(expectRpcError(member.client.rpc("set_group_avatar", stale.args))).resolves.toBe(
      "epoch_rotation_required",
    );

    const rotation = await owner.ring.mint({ groupId, epoch: 2, recipients: [owner.publicKey, member.publicKey] });
    expect(
      rpcData(
        await owner.client.rpc("rotate_group_epoch", {
          p_group_id: groupId,
          p_expected_epoch: 1,
          p_wraps: rotation.wraps,
          ...epochProofArgs(rotation.proof),
        }),
      ),
    ).toEqual({ epoch: 2 });
    const [rotated, ownerKey, memberNewKey] = await Promise.all([
      snapshot(groupId),
      epochKey(owner, groupId, 2),
      epochKey(member, groupId, 2),
    ]);
    expect(rotated).toMatchObject({
      current_epoch: 2,
      profile_epoch: 1,
      profile_revision: 2,
      profile_ct: first.args.p_profile_ct,
      profile_photo_ct: first.args.p_photo_ct,
    });
    await expect(openSnapshot(groupId, rotated, memberKey)).resolves.toEqual(first.value);
    await expect(lookupPhoto(owner.client, groupId, first.args.p_photo_id)).resolves.toBe(first.args.p_photo_ct);
    await expect(expectRpcError(member.client.rpc("set_group_avatar", stale.args))).resolves.toBe("stale_epoch");

    const [ownerEdit, memberEdit] = await Promise.all([
      picture({ groupId, epoch: 2, revision: 3, key: ownerKey, name: "Nova foto da criadora" }),
      picture({ groupId, epoch: 2, revision: 3, key: memberNewKey, name: "Nova foto do membro" }),
    ]);
    await expect(
      sealGroupPhoto({
        groupId,
        epoch: 2,
        key: memberNewKey,
        photoId: memberEdit.args.p_photo_id,
        bytes: Uint8Array.of(0, 1, 2),
      }),
    ).rejects.toMatchObject({ code: "malformed" });
    for (const patch of [
      { p_photo_ct: null },
      { p_photo_id: null },
      { p_photo_ct: toPgBytea(new Uint8Array(GROUP_PHOTO_CT_MAX_BYTES + 1)) },
    ]) {
      await expect(
        expectRpcError(member.client.rpc("set_group_avatar", { ...memberEdit.args, ...patch })),
      ).resolves.toBe("invalid_argument");
    }
    expect(await snapshot(groupId)).toEqual(rotated);

    const results = await Promise.all([
      owner.client.rpc("set_group_avatar", ownerEdit.args),
      member.client.rpc("set_group_avatar", memberEdit.args),
    ]);
    expect(results.map(({ error }) => error?.message ?? "ok").sort()).toEqual(["ok", "stale_version"]);
    const won = results[0].error === null;
    const winner = won ? ownerEdit : memberEdit;
    const loser = won ? memberEdit : ownerEdit;
    const writer = won ? owner : member;
    const updateAck = { groupId, ledgerVersion: rotated.ledger_version + 1, profileRevision: 3 };
    expect(rpcData(results[won ? 0 : 1])).toEqual(updateAck);
    expect(rpcData(await writer.client.rpc("set_group_avatar", winner.args))).toEqual(updateAck);

    const latest = await snapshot(groupId);
    expect(latest).toMatchObject({
      ...noClearProfile,
      current_epoch: 2,
      profile_epoch: 2,
      profile_revision: 3,
      ledger_version: updateAck.ledgerVersion,
      profile_create_digest: created.digest,
      profile_ct: winner.args.p_profile_ct,
      profile_photo_id: winner.args.p_photo_id,
      profile_photo_ct: winner.args.p_photo_ct,
      invite_events: 1,
      epochs: 2,
    });
    await expect(openSnapshot(groupId, latest, memberNewKey)).resolves.toEqual(winner.value);
    await expect(openSnapshot(groupId, { ...latest, profile_epoch: 1 }, memberNewKey)).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    await expect(openSnapshot(groupId, { ...latest, profile_revision: 2 }, memberNewKey)).rejects.toMatchObject({
      code: "decrypt_failed",
    });
    const photoId = winner.args.p_photo_id;
    const served = await lookupPhoto(member.client, groupId, photoId);
    expect(served).toBe(winner.args.p_photo_ct);
    await expect(
      openGroupPhoto({ groupId, epoch: 2, photoId, key: memberNewKey, ct: fromPgBytea(served ?? "") }),
    ).resolves.toEqual(jpeg);
    expect(
      await Promise.all([
        lookupPhoto(owner.client, groupId, first.args.p_photo_id),
        lookupPhoto(member.client, groupId, loser.args.p_photo_id),
        lookupPhoto(removed.client, groupId, photoId),
      ]),
    ).toEqual([null, null, null]);

    const replay = actorRpcValue(await owner.client.rpc("create_group", created.args), decodeMutationAck);
    expect(replay).toEqual({ ...created.ack, ledgerVersion: latest.ledger_version });
    const resealed = await sealGroupProfile({
      groupId,
      epoch: 1,
      revision: 1,
      key: await epochKey(owner, groupId, 1),
      value: original,
    });
    for (const p_profile_ct of [latest.profile_ct, toPgBytea(resealed)]) {
      await expect(expectRpcError(owner.client.rpc("create_group", { ...created.args, p_profile_ct }))).resolves.toBe(
        "invalid_argument",
      );
    }
    await expect(expectRpcError(member.client.rpc("create_group", created.args))).resolves.toBe("invalid_argument");
    expect(await snapshot(groupId)).toEqual(latest);

    const clearPhoto = await sealGroupProfile({ groupId, epoch: 2, revision: 4, key: ownerKey, value: original });
    expect(
      rpcData(
        await owner.client.rpc("set_group_avatar", {
          p_group_id: groupId,
          p_expected_profile_revision: 3,
          p_profile_epoch: 2,
          p_profile_ct: toPgBytea(clearPhoto),
          p_photo_id: null,
          p_photo_ct: null,
        }),
      ),
    ).toEqual({ groupId, ledgerVersion: latest.ledger_version + 1, profileRevision: 4 });
    const cleared = await snapshot(groupId);
    expect(cleared).toMatchObject({
      ...noClearProfile,
      profile_revision: 4,
      profile_photo_id: null,
      profile_photo_ct: null,
      profile_create_digest: created.digest,
    });
    await expect(openSnapshot(groupId, cleared, memberNewKey)).resolves.toEqual(original);
    await expect(lookupPhoto(member.client, groupId, photoId)).resolves.toBeNull();
  });
});
