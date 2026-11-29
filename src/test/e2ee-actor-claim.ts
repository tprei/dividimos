import { aeadOpen, aeadSeal, importAeadKey } from "@/lib/e2ee/aead";
import { encodeFields, fromBase64Url, fromPgBytea, fromUtf8, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import type { ValidationResult } from "@/lib/expense-money";
import { decodeMutationAck } from "@/lib/ledger/decode";
import { exactKeys, fail, id, int, isRecord, ok, pgBytea, str } from "@/lib/ledger/decode-expense";
import type { Database } from "@/types/database";
import type { MutationAck, WireIssue } from "@/types/ledger";
import type { E2eeActor } from "./e2ee-actor";
import { actorRpcValue } from "./e2ee-actor-rpc";

const READY_KEYS = [
  "status", "guestId", "versionNo", "groupId", "groupName", "currentEpoch", "sealedKeyring", "sealedPreview",
] as const;

type ReadyClaim = {
  status: "ready";
  guestId: string;
  versionNo: number;
  groupId: string;
  groupName: string;
  currentEpoch: number;
  sealedKeyring: string;
  sealedPreview: string;
};

type ClaimResolution = ReadyClaim | { status: "not_found" | "already_claimed" };

export function decodeActorClaimResolution(raw: unknown): ValidationResult<ClaimResolution, WireIssue> {
  if (!isRecord(raw)) return fail([]);
  if (raw.status === "not_found" || raw.status === "already_claimed") {
    const keys = exactKeys(raw, ["status"], []);
    return keys.ok ? ok({ status: raw.status }) : keys;
  }
  if (raw.status !== "ready") return fail(["status"]);
  const keys = exactKeys(raw, READY_KEYS, []);
  if (!keys.ok) return keys;
  const guestId = id(raw.guestId, ["guestId"]);
  if (!guestId.ok) return guestId;
  const versionNo = int(raw.versionNo, ["versionNo"]);
  if (!versionNo.ok) return versionNo;
  if (versionNo.value < 1) return fail(["versionNo"]);
  const groupId = id(raw.groupId, ["groupId"]);
  if (!groupId.ok) return groupId;
  const groupName = str(raw.groupName, ["groupName"]);
  if (!groupName.ok) return groupName;
  const currentEpoch = int(raw.currentEpoch, ["currentEpoch"]);
  if (!currentEpoch.ok) return currentEpoch;
  if (currentEpoch.value < 1) return fail(["currentEpoch"]);
  const sealedKeyring = pgBytea(raw.sealedKeyring, ["sealedKeyring"]);
  if (!sealedKeyring.ok) return sealedKeyring;
  const sealedPreview = pgBytea(raw.sealedPreview, ["sealedPreview"]);
  if (!sealedPreview.ok) return sealedPreview;
  return ok({
    status: "ready", guestId: guestId.value, versionNo: versionNo.value, groupId: groupId.value,
    groupName: groupName.value, currentEpoch: currentEpoch.value,
    sealedKeyring: sealedKeyring.value, sealedPreview: sealedPreview.value,
  });
}

function decodeIssuedClaim(raw: unknown): ValidationResult<{ token: string; expiresAt: string }, WireIssue> {
  if (!isRecord(raw)) return fail([]);
  const keys = exactKeys(raw, ["token", "expiresAt"], []);
  if (!keys.ok) return keys;
  const token = str(raw.token, ["token"]);
  if (!token.ok) return token;
  if (!/^gst1_[A-Za-z0-9_-]{43}$/.test(token.value)) return fail(["token"]);
  const expiresAt = str(raw.expiresAt, ["expiresAt"]);
  if (!expiresAt.ok) return expiresAt;
  if (!Number.isFinite(Date.parse(expiresAt.value))) return fail(["expiresAt"]);
  return ok({ token: token.value, expiresAt: expiresAt.value });
}

export function decodeRevokedClaim(raw: unknown): ValidationResult<{ guestId: string }, WireIssue> {
  if (!isRecord(raw)) return fail([]);
  const keys = exactKeys(raw, ["guestId"], []);
  if (!keys.ok) return keys;
  const guestId = id(raw.guestId, ["guestId"]);
  return guestId.ok ? ok({ guestId: guestId.value }) : guestId;
}

export function decodeRedeemedClaim(raw: unknown): ValidationResult<MutationAck, WireIssue> {
  if (!isRecord(raw)) return fail([]);
  const keys = exactKeys(raw, ["groupId", "expenseId", "ledgerVersion", "eventId"], []);
  return keys.ok ? decodeMutationAck(raw) : keys;
}

type IssueInput = { groupId: string; guestId: string; versionNo: number; epoch: number; preview: string };

type IssueArgs = Database["public"]["Functions"]["issue_ledger_guest_claim"]["Args"];

function previewAad({ groupId, guestId, versionNo }: Pick<IssueInput, "groupId" | "guestId" | "versionNo">) {
  return encodeFields("guest-claim-preview", [groupId, guestId, versionNo]);
}

export async function prepareActorClaim(actor: E2eeActor, input: IssueInput) {
  const { sealed, linkKey } = await actor.sealLinkKeyring(input.groupId);
  const preview = await aeadSeal(await importAeadKey(fromBase64Url(linkKey)), utf8(input.preview), previewAad(input));
  const args: IssueArgs = {
    p_guest_id: input.guestId,
    p_sealed_keyring: toPgBytea(sealed),
    p_sealed_preview: toPgBytea(preview),
    p_expected_version_no: input.versionNo,
    p_current_epoch: input.epoch,
  };
  return {
    args,
    async send() {
      return { ...actorRpcValue(await actor.client.rpc("issue_ledger_guest_claim", args), decodeIssuedClaim), linkKey };
    },
  };
}

export async function openActorClaimPreview(claim: ReadyClaim, linkKey: string): Promise<string> {
  const bytes = await aeadOpen(await importAeadKey(fromBase64Url(linkKey)), fromPgBytea(claim.sealedPreview), previewAad(claim));
  return fromUtf8(bytes);
}
