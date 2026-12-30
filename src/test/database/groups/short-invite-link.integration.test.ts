import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { decodeInviteLink, decodeInvitePreview } from "@/groups/infrastructure/invite-wire";
import { randomBytes } from "@/keys/infrastructure/hash";
import { decodeMutationAck } from "@/ledger/infrastructure/mutation-ack-wire";
import { toBase64Url } from "@/shared/kernel/bytes";
import { inviteLinkArgs } from "@/test/e2ee-actor";
import { isIntegrationTestReady } from "@/test/integration-setup";
import {
  authenticateAs,
  createE2eeActor,
  createGroupArgs,
  createTestUsers,
  expectRpcError,
  rpcDecoded,
  type TestUser,
} from "@/test/integration-helpers";

const newToken = () => toBase64Url(randomBytes(30));
const codeOf = (token: string) => token.slice(0, 8);

function anonClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("the anon client needs the Supabase URL and anon key");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

const preview = (token: string) =>
  rpcDecoded(anonClient(), "preview_invite_link", { p_token: token, p_preview_version: 1 }, decodeInvitePreview);

async function keyedGroup(owner: TestUser): Promise<string> {
  const actor = await createE2eeActor(owner);
  const { groupId } = await rpcDecoded(
    actor.client,
    "create_group",
    await createGroupArgs(owner, "Pizza"),
    decodeMutationAck,
  );
  return groupId;
}

async function shortLinkArgs(owner: TestUser, groupId: string, token: string) {
  const { args } = await inviteLinkArgs(await createE2eeActor(owner), groupId);
  return { ...args, p_token: token };
}

async function createShortLink(owner: TestUser, groupId: string, token = newToken()): Promise<string> {
  const args = await shortLinkArgs(owner, groupId, token);
  const link = await rpcDecoded(authenticateAs(owner), "create_invite_link", args, decodeInviteLink);
  return link.token;
}

describe.skipIf(!isIntegrationTestReady)("short invite links", () => {
  it("finds the invite by the code in the link's path, and joins only with the whole token", async () => {
    const [ana, bruno] = await createTestUsers(2);
    const groupId = await keyedGroup(ana);
    const token = newToken();
    expect(await createShortLink(ana, groupId, token)).toBe(token);

    expect(await preview(codeOf(token))).toMatchObject({ valid: true, groupId, creatorName: ana.name, memberCount: 1 });
    expect(await preview(token)).toMatchObject({ valid: true, groupId });

    const joiner = await createE2eeActor(bruno);
    expect(await expectRpcError(Promise.resolve(joiner.client.rpc("join_via_link", { p_token: codeOf(token) })))).toBe(
      "invalid_link",
    );
    expect(await preview(token)).toMatchObject({ memberCount: 1 });
    await rpcDecoded(joiner.client, "join_via_link", { p_token: token }, decodeMutationAck);
    expect(await preview(token)).toMatchObject({ memberCount: 2 });
  });

  it("finds nothing by another token with the same code, or by a longer or shorter piece", async () => {
    const [ana] = await createTestUsers(1);
    const token = await createShortLink(ana, await keyedGroup(ana));

    for (const wrong of [
      codeOf(token) + "x".repeat(32),
      token.slice(0, 32),
      token.slice(0, 7),
      token.slice(0, 9),
      "",
    ]) {
      expect(await preview(wrong)).toMatchObject({ valid: false, groupId: null, creatorName: null });
    }
  });

  it("refuses a malformed token, a stranger, and a code another link has, keeping the live link", async () => {
    const [ana, eve] = await createTestUsers(2);
    const [groupId, evesGroupId] = [await keyedGroup(ana), await keyedGroup(eve)];
    const token = await createShortLink(ana, groupId);
    const args = await shortLinkArgs(ana, groupId, newToken());
    const refusal = (user: TestUser, wrong: Partial<typeof args>) =>
      expectRpcError(Promise.resolve(authenticateAs(user).rpc("create_invite_link", { ...args, ...wrong })));

    expect(await refusal(ana, { p_token: "short" })).toBe("invalid_argument");
    expect(await refusal(ana, { p_token: `${"x".repeat(39)}!` })).toBe("invalid_argument");
    expect(await refusal(eve, {})).toBe("not_a_member");
    const taken = await shortLinkArgs(eve, evesGroupId, codeOf(token) + "x".repeat(32));
    expect(await expectRpcError(authenticateAs(eve).rpc("create_invite_link", taken))).toBe("invalid_argument");

    expect(await preview(codeOf(token))).toMatchObject({ valid: true, groupId });
  });

  it("turns a short link off like any other", async () => {
    const [ana] = await createTestUsers(1);
    const groupId = await keyedGroup(ana);
    const first = await createShortLink(ana, groupId);
    const second = await createShortLink(ana, groupId);
    expect(await preview(codeOf(first))).toMatchObject({ valid: false });
    expect(await preview(codeOf(second))).toMatchObject({ valid: true });

    const { error } = await authenticateAs(ana).rpc("deactivate_invite_link", { p_group_id: groupId });
    expect(error).toBeNull();
    expect(await preview(codeOf(second))).toMatchObject({ valid: false });
  });
});
