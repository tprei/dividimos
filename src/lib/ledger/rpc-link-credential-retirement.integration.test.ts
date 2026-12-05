import { describe, expect, it } from "vitest";
import { generateSymmetricKeyBytes, importAeadKey } from "@/lib/e2ee/aead";
import { fromPgBytea, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { makeEpochProof } from "@/lib/e2ee/epoch-proof";
import { sealGroupProfile, sealInviteProfile } from "@/lib/e2ee/group-profile";
import { generateEncryptionKeyPair, hpkeSeal } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair, importSigningKey, sign } from "@/lib/e2ee/identity";
import { openInviteKeyring, sealInviteKeyring } from "@/lib/e2ee/invite-keyring";
import { KEYRING_WRAP_INFO, endorsementMessage, keyringWrapAad } from "@/lib/e2ee/labels";
import { anonClient } from "@/lib/ledger/rpc-key-directory-test-support";
import { rpcErrorCode, rpcOk } from "@/test/e2ee-rpc-test-support";
import { authenticateAs, createGroup, createTestUsers, withPg } from "@/test/integration-helpers";
import { isIntegrationTestReady } from "@/test/integration-setup";

const PROFILE = { v: 1, name: "Comprometido", avatar: { kind: "initials" } } as const;

async function keyedGroup() {
  const [owner] = await createTestUsers(1);
  const identity = await generateIdentityKeyPair();
  const encryption = await generateEncryptionKeyPair();
  const signingKey = await importSigningKey(identity.privatePkcs8);
  const endorsement = await sign(
    signingKey,
    endorsementMessage(owner.id, 1, identity.publicRaw, encryption.publicRaw),
  );
  await rpcOk(authenticateAs(owner), "register_account_keys", {
    p_identity_public_key: toPgBytea(identity.publicRaw),
    p_encryption_public_key: toPgBytea(encryption.publicRaw),
    p_endorsement: toPgBytea(endorsement),
    p_device_label: "Principal",
  });
  const { groupId } = await createGroup(owner, "Comprometido");
  const epochKey = generateSymmetricKeyBytes();
  const proof = await makeEpochProof({
    groupId,
    epoch: 1,
    creatorId: owner.id,
    creatorGeneration: 1,
    raw: epochKey,
    signingKey,
  });
  const sealed = await hpkeSeal({
    recipientPublicRaw: encryption.publicRaw,
    info: utf8(KEYRING_WRAP_INFO),
    aad: keyringWrapAad(groupId, 1, owner.id, 1),
    plaintext: epochKey,
  });
  await rpcOk(authenticateAs(owner), "initialize_group_keyring", {
    p_group_id: groupId,
    p_wraps: [{ epoch: 1, recipientId: owner.id, recipientGeneration: 1, sealed: toPgBytea(sealed) }],
    p_commitment: toPgBytea(proof.commitment),
    p_signature: toPgBytea(proof.signature),
    p_creator_generation: 1,
  });
  const profileCt = await sealGroupProfile({
    groupId,
    epoch: 1,
    revision: 1,
    key: await importAeadKey(epochKey),
    value: PROFILE,
  });
  await withPg((db) =>
    db.query(
      "update public.groups set profile_ct = $2::bytea, profile_epoch = 1, profile_revision = 1, " +
        "profile_create_digest = extensions.digest($2::bytea, 'sha256') where id = $1",
      [groupId, toPgBytea(profileCt)],
    ),
  );
  return { owner, groupId, epochKey };
}

async function linkArgs(groupId: string, epochKey: Uint8Array, overrides: Record<string, unknown> = {}) {
  const { linkKey, sealed } = await sealInviteKeyring(groupId, [{ epoch: 1, key: epochKey }]);
  const profileCt = await sealInviteProfile({
    groupId,
    profileEpoch: 1,
    profileRevision: 1,
    key: await importAeadKey(linkKey),
    value: PROFILE,
  });
  const args = {
    p_group_id: groupId,
    p_sealed_keyring: toPgBytea(sealed),
    p_profile_preview_ct: toPgBytea(profileCt),
    p_profile_epoch: 1,
    p_profile_revision: 1,
    p_expires_at: null,
    p_max_uses: null,
    ...overrides,
  };
  return { linkKey, profileCt, args };
}

async function linkRows(groupId: string) {
  const result = await withPg((db) =>
    db.query<{ is_active: boolean; keyed: boolean }>(
      "select is_active, sealed_keyring is not null as keyed from public.group_invite_links where group_id = $1 order by created_at",
      [groupId],
    ),
  );
  return result.rows;
}

describe.skipIf(!isIntegrationTestReady)("invite link credential retirement", () => {
  it("previews a keyed link's sealed keyring and profile to anonymous readers", async () => {
    const { owner, groupId, epochKey } = await keyedGroup();
    const { linkKey, profileCt, args } = await linkArgs(groupId, epochKey);
    const { token } = await rpcOk<{ token: string }>(authenticateAs(owner), "create_invite_link", args);
    const preview = await rpcOk<{ valid: boolean; sealedKeyring: string; profilePreview: { ct: string } }>(
      anonClient(),
      "preview_invite_link",
      { p_token: token, p_preview_version: 1 },
    );
    expect(preview.valid).toBe(true);
    expect(await openInviteKeyring(groupId, linkKey, fromPgBytea(preview.sealedKeyring))).toEqual([
      { epoch: 1, key: epochKey },
    ]);
    expect(fromPgBytea(preview.profilePreview.ct)).toEqual(profileCt);
  });

  it("retires the keyring of the previous active link when a new one is created", async () => {
    const { owner, groupId, epochKey } = await keyedGroup();
    await rpcOk(authenticateAs(owner), "create_invite_link", (await linkArgs(groupId, epochKey)).args);
    await rpcOk(authenticateAs(owner), "create_invite_link", (await linkArgs(groupId, epochKey)).args);
    expect(await linkRows(groupId)).toEqual([
      { is_active: false, keyed: false },
      { is_active: true, keyed: true },
    ]);
  });

  it("retires the keyring of an exhausted link when it is previewed", async () => {
    const { owner, groupId, epochKey } = await keyedGroup();
    const [invitee] = await createTestUsers(1);
    const { args } = await linkArgs(groupId, epochKey, { p_max_uses: 1 });
    const { token } = await rpcOk<{ token: string }>(authenticateAs(owner), "create_invite_link", args);
    await rpcOk(authenticateAs(invitee), "join_via_link", { p_token: token });
    const preview = await rpcOk<{ valid: boolean }>(anonClient(), "preview_invite_link", {
      p_token: token,
      p_preview_version: 1,
    });
    expect(preview.valid).toBe(false);
    expect(await linkRows(groupId)).toEqual([{ is_active: false, keyed: false }]);
  });

  it("joins a keyed link and keeps repeat joins idempotent", async () => {
    const { owner, groupId, epochKey } = await keyedGroup();
    const [invitee] = await createTestUsers(1);
    const { args } = await linkArgs(groupId, epochKey);
    const { token } = await rpcOk<{ token: string }>(authenticateAs(owner), "create_invite_link", args);
    const first = await rpcOk<{ groupId: string }>(authenticateAs(invitee), "join_via_link", { p_token: token });
    const repeat = await rpcOk<{ groupId: string }>(authenticateAs(invitee), "join_via_link", { p_token: token });
    expect([first.groupId, repeat.groupId]).toEqual([groupId, groupId]);
    expect(await rpcErrorCode(authenticateAs(invitee), "join_via_link", { p_token: "unknown-token" })).toBe(
      "invalid_link",
    );
  });

  it("refuses link creation by outsiders", async () => {
    const { groupId, epochKey } = await keyedGroup();
    const [outsider] = await createTestUsers(1);
    const { args } = await linkArgs(groupId, epochKey);
    expect(await rpcErrorCode(authenticateAs(outsider), "create_invite_link", args)).toBe("not_a_member");
  });

  it.each([
    { name: "zero max uses", overrides: { p_max_uses: 0 }, code: "invalid_argument" },
    { name: "expiry in the past", overrides: { p_expires_at: "2000-01-01T00:00:00Z" }, code: "invalid_argument" },
    { name: "zero profile epoch", overrides: { p_profile_epoch: 0 }, code: "invalid_argument" },
    { name: "zero profile revision", overrides: { p_profile_revision: 0 }, code: "invalid_argument" },
    { name: "empty sealed keyring", overrides: { p_sealed_keyring: "\\x" }, code: "invalid_argument" },
    {
      name: "sealed keyring above 64 KiB",
      overrides: { p_sealed_keyring: toPgBytea(new Uint8Array(65537)) },
      code: "invalid_argument",
    },
    {
      name: "profile preview below the minimum",
      overrides: { p_profile_preview_ct: toPgBytea(new Uint8Array(28)) },
      code: "invalid_argument",
    },
    { name: "stale profile epoch", overrides: { p_profile_epoch: 2 }, code: "stale_epoch" },
    { name: "stale profile revision", overrides: { p_profile_revision: 2 }, code: "stale_version" },
  ])("refuses link creation with $name", async ({ overrides, code }) => {
    const { owner, groupId, epochKey } = await keyedGroup();
    const { args } = await linkArgs(groupId, epochKey, overrides);
    expect(await rpcErrorCode(authenticateAs(owner), "create_invite_link", args)).toBe(code);
  });

  it("validates the sealed keyring size constraint", async () => {
    const result = await withPg((db) =>
      db.query<{ convalidated: boolean }>(
        "select convalidated from pg_constraint where conname = 'group_invite_links_sealed_keyring_size'",
      ),
    );
    expect(result.rows).toEqual([{ convalidated: true }]);
  });
});
