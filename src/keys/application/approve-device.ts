import { z } from "zod/mini";
import { equalBytes, fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { deviceApprovalCode, deviceApprovalCommitment } from "@/keys/infrastructure/device-approval-code";
import { deviceLabel } from "@/keys/domain/device-label";
import { generateEncryptionKeyPair, hpkeOpen, hpkeSeal, importDecryptionKey } from "@/keys/infrastructure/key-wrapping";
import {
  clearExpiredPendingDeviceApproval,
  clearPendingDeviceApproval,
  exportAccountBundle,
  loadPendingDeviceApproval,
  savePendingDeviceApproval,
} from "@/keys/infrastructure/key-storage";
import { DEVICE_APPROVAL_INFO, deviceApprovalAad } from "@/keys/infrastructure/labels";
import { decodeWire, PgByteaHex, pgByteaWithin, WireBool, WireId, WireString } from "@/shared/kernel/wire";
import { useKeyStore } from "@/keys/application/keys-store";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { recoveryAccountUserId, restoreAccountBundle, supersedeHeldAccount, validateActiveAccountBundle } from "./unlock-account";
import { currentSession, onSessionChange, type Session } from "@/shared/backend/session";

const Timestamp = WireString.check(z.refine((time) => Number.isFinite(Date.parse(time))));
const Bytes32 = z.pipe(pgByteaWithin(32, 32), z.transform(fromPgBytea));

const RequestSchema = z
  .strictObject({
    id: WireId,
    deviceLabel: WireString,
    createdAt: Timestamp,
    expiresAt: Timestamp,
    commitment: Bytes32,
    approverNonce: z.nullable(Bytes32),
    ephemeralPublicKey: z.nullable(Bytes32),
    requesterNonce: z.nullable(Bytes32),
  })
  .check(
    z.refine((request) => (request.ephemeralPublicKey === null) === (request.requesterNonce === null), {
      path: ["requesterNonce"],
    }),
    z.refine((request) => request.ephemeralPublicKey === null || request.approverNonce !== null, {
      path: ["approverNonce"],
    }),
  );

const DeviceSchema = z.pipe(
  z.strictObject({
    id: WireId,
    label: WireString,
    createdAt: Timestamp,
    lastSeenAt: z.nullable(Timestamp),
    revokedAt: z.nullable(Timestamp),
    current: WireBool,
  }),
  z.transform((device) => ({ ...device, lastSeenAt: device.lastSeenAt ?? device.createdAt })),
);

const StartSchema = z.strictObject({ requestId: WireId, expiresAt: Timestamp });

const StatusSchema = z.pipe(
  z.strictObject({
    status: z.enum([
      "awaiting_approver",
      "awaiting_reveal",
      "awaiting_bundle",
      "approved",
      "expired",
      "consumed",
      "declined",
      "cancelled",
    ]),
    approverNonce: z.nullable(Bytes32),
  }),
  z.transform(({ status, approverNonce }) => ({ status, nonce: approverNonce })),
);

const ConsumedSchema = z.pipe(
  z.strictObject({
    status: z.enum(["approved", "pending", "expired", "consumed", "declined", "cancelled"]),
    sealedBundle: z.nullable(PgByteaHex),
  }),
  z.transform(({ status, sealedBundle }) => ({ status, sealed: sealedBundle })),
);

const DeviceListSchema = z.array(DeviceSchema);
const RequestListSchema = z.array(RequestSchema);

export type DeviceApprovalRow = z.output<typeof RequestSchema>;
export type DeviceSummary = z.output<typeof DeviceSchema>;
export type DeviceApprovalProgress = { kind: "waiting"; code: string | null } | { kind: "restored" };
type Observed = z.output<typeof StatusSchema>;

export function listAccountDevices(): Promise<DeviceSummary[]> {
  return rpc("list_my_devices", {}, (raw) => decodeWire(DeviceListSchema, raw));
}
export function listDeviceApprovalRequests(): Promise<DeviceApprovalRow[]> {
  return rpc("list_device_approval_requests", {}, (raw) => decodeWire(RequestListSchema, raw));
}

type Scope = { session: Session; userId: string };
function owns(scope: Scope): boolean {
  return scope.session.isCurrent() && useKeyStore.getState().userId === scope.userId;
}
function checkOwner(scope: Scope): void {
  if (!owns(scope)) throw new RequestError("unauthenticated");
}
const expired = (expiresAt: string) => Date.parse(expiresAt) <= Date.now();
const nonce32 = () => crypto.getRandomValues(new Uint8Array(32));
const info = utf8(DEVICE_APPROVAL_INFO);

type Requester = Scope & {
  requestId: string; expiresAt: string; ephemeralPublicRaw: Uint8Array;
  recipientKey: CryptoKey; requesterNonce: Uint8Array; approverNonce: Uint8Array | null;
  code: string | null; inFlight?: Promise<DeviceApprovalProgress>;
};
let requester: Requester | null = null;
let starting: { session: Session } | null = null;

export async function startDeviceApproval(): Promise<{ requestId: string; expiresAt: string }> {
  const session = currentSession();
  if (starting?.session === session || (requester && owns(requester) && !expired(requester.expiresAt))
      || useKeyStore.getState().status !== "needs_unlock") throw new RequestError("invalid_operation");
  const token = { session };
  starting = token;
  try {
    const userId = await recoveryAccountUserId();
    const scope = { userId, session };
    checkOwner(scope);
    await clearExpiredPendingDeviceApproval(userId, Date.now());
    checkOwner(scope);
    const staged = await loadPendingDeviceApproval(userId);
    checkOwner(scope);
    if (staged) {
      const stagedKey = await importDecryptionKey(staged.requesterPkcs8);
      checkOwner(scope);
      requester = {
        ...scope, requestId: staged.requestId, expiresAt: staged.expiresAt,
        ephemeralPublicRaw: staged.ephemeralPublicRaw, recipientKey: stagedKey,
        requesterNonce: staged.requesterNonce, approverNonce: null, code: null,
      };
      return { requestId: staged.requestId, expiresAt: staged.expiresAt };
    }
    const { publicRaw: ephemeralPublicRaw, privatePkcs8 } = await generateEncryptionKeyPair();
    const requesterNonce = nonce32();
    const [recipientKey, commitment] = await Promise.all([
      importDecryptionKey(privatePkcs8), deviceApprovalCommitment({ userId, ephemeralPublicRaw, requesterNonce }),
    ]);
    checkOwner(scope);
    const result = await rpc("create_device_approval_request", {
      p_device_label: deviceLabel(navigator.userAgent), p_commitment: toPgBytea(commitment),
    }, (raw) => decodeWire(StartSchema, raw));
    checkOwner(scope);
    await savePendingDeviceApproval({
      userId, requestId: result.requestId, expiresAt: result.expiresAt,
      ephemeralPublicRaw, requesterNonce, requesterPkcs8: privatePkcs8,
    });
    checkOwner(scope);
    requester = { ...scope, ...result, recipientKey, requesterNonce, ephemeralPublicRaw, approverNonce: null, code: null };
    return result;
  } finally {
    if (starting === token) starting = null;
  }
}

export function cancelDeviceApproval(requestId: string): void {
  if (requester?.requestId === requestId) requester = null;
}

export async function abandonDeviceApproval(requestId: string, userId: string): Promise<void> {
  cancelDeviceApproval(requestId);
  await clearPendingDeviceApproval(userId);
  await rpcVoid("cancel_device_approval", { p_request_id: requestId });
}

function checkRequester(slot: Requester): void {
  checkOwner(slot);
  if (slot !== requester) throw new RequestError("request_obsolete");
}
export async function advanceDeviceApproval(requestId: string): Promise<DeviceApprovalProgress> {
  const slot = requester;
  if (!slot || slot.requestId !== requestId) throw new RequestError("request_obsolete");
  checkRequester(slot);
  slot.inFlight ??= advance(slot).catch(async (error: unknown) => {
    const live = slot === requester && owns(slot);
    if (live && error instanceof RequestError && error.code === "network") {
      return { kind: "waiting", code: slot.code } as const;
    }
    cancelDeviceApproval(requestId);
    if (live) {
      await clearPendingDeviceApproval(slot.userId).catch((clearError: unknown) => {
        console.error("[device-approval] could not clear the pending request:", clearError);
      });
    }
    throw error;
  }).finally(() => { slot.inFlight = undefined; });
  return slot.inFlight;
}

const CLOSED_COPY = {
  expired: "Esse pedido expirou. Peça de novo.",
  declined: "O outro aparelho recusou o pedido de acesso.",
  cancelled: "Esse pedido foi cancelado.",
  consumed: "Não deu pra receber a aprovação. Peça de novo.",
};
function closed(status: keyof typeof CLOSED_COPY): RequestError {
  return new RequestError("request_obsolete", { message: CLOSED_COPY[status] });
}

async function advance(slot: Requester): Promise<DeviceApprovalProgress> {
  if (expired(slot.expiresAt)) throw closed("expired");
  const observed = await rpc("get_device_approval", { p_request_id: slot.requestId }, (raw) => decodeWire(StatusSchema, raw));
  checkRequester(slot);
  return settle(slot, observed.status === "awaiting_reveal" ? await reveal(slot, observed) : observed);
}

async function reveal(slot: Requester, observed: Observed): Promise<Observed> {
  const { requestId, ephemeralPublicRaw, requesterNonce } = slot;
  const { nonce } = observed;
  if (!nonce || (slot.approverNonce && !equalBytes(slot.approverNonce, nonce))) throw new RequestError("invalid_wire");
  slot.approverNonce = nonce;
  const args = { p_request_id: requestId };
  try {
    await rpcVoid("reveal_device_approval", {
      ...args, p_ephemeral_public_key: toPgBytea(ephemeralPublicRaw), p_requester_nonce: toPgBytea(requesterNonce),
    });
    return { status: "awaiting_bundle", nonce };
  } catch (error) {
    if (!(error instanceof RequestError) || error.code !== "network") throw error;
    checkRequester(slot);
    const reobserved = await rpc("get_device_approval", args, (raw) => decodeWire(StatusSchema, raw));
    checkRequester(slot);
    if (!reobserved.nonce || !equalBytes(nonce, reobserved.nonce)) throw new RequestError("invalid_wire");
    return reobserved;
  }
}

async function settle(slot: Requester, { status, nonce }: Observed): Promise<DeviceApprovalProgress> {
  if (status === "expired" || status === "declined" || status === "cancelled") throw closed(status);
  if (status === "approved" || status === "consumed") return receive(slot);
  if (!nonce) {
    if (status === "awaiting_approver" && !slot.approverNonce) return { kind: "waiting", code: null };
    throw new RequestError("invalid_wire");
  }
  if (status === "awaiting_approver" || (slot.approverNonce && !equalBytes(slot.approverNonce, nonce))) {
    throw new RequestError("invalid_wire");
  }
  slot.approverNonce = nonce;
  if (status === "awaiting_reveal") return { kind: "waiting", code: null };
  const code = slot.code ?? await deviceApprovalCode({
    userId: slot.userId, requestId: slot.requestId, ephemeralPublicRaw: slot.ephemeralPublicRaw,
    requesterNonce: slot.requesterNonce, approverNonce: nonce,
  });
  checkRequester(slot);
  slot.code = code;
  return { kind: "waiting", code };
}

async function receive(slot: Requester): Promise<DeviceApprovalProgress> {
  const { requestId, userId, session, ephemeralPublicRaw } = slot;
  useKeyStore.getState().setStatus("unlocking");
  try {
    const { status, sealed } = await rpc("consume_device_approval", { p_request_id: requestId }, (raw) => decodeWire(ConsumedSchema, raw));
    checkRequester(slot);
    if (status === "pending") throw new RequestError("invalid_wire");
    if (status !== "approved") throw closed(status);
    if (!sealed) throw new RequestError("invalid_wire");
    let bundle: Uint8Array;
    try {
      bundle = await hpkeOpen({ recipientKey: slot.recipientKey, recipientPublicRaw: ephemeralPublicRaw,
        info, aad: deviceApprovalAad(userId, requestId), sealed: fromPgBytea(sealed) });
    } catch (cause) {
      throw new RequestError("request_obsolete", { message: CLOSED_COPY.consumed, cause });
    }
    checkRequester(slot);
    await restoreAccountBundle({ userId, bundle, session });
  } catch (error) {
    if (owns(slot)) useKeyStore.getState().setStatus("needs_unlock");
    throw error;
  }
  cancelDeviceApproval(requestId);
  await clearPendingDeviceApproval(userId);
  return { kind: "restored" };
}

type Challenge = { nonce: Uint8Array; commitment: Uint8Array; expiresAt: string; sent?: Promise<void>; fulfilling: boolean };
type Inbox = Scope & {
  challenges: Map<string, Challenge>; dismissed: Map<string, string>;
  timer?: ReturnType<typeof setTimeout>; inFlight?: Promise<void>; dirty: boolean;
};
let inbox: Inbox | null = null;
function readyInbox(): Inbox | null {
  const { userId, status } = useKeyStore.getState();
  if (inbox && !owns(inbox)) {
    clearTimeout(inbox.timer);
    inbox = null;
    useKeyStore.getState().setDeviceApprovalRequests([]);
  }
  if (!userId || status !== "ready") return null;
  inbox ??= { userId, session: currentSession(), challenges: new Map(), dismissed: new Map(), dirty: false };
  return inbox;
}
onSessionChange(() => {
  requester = null;
  starting = null;
  if (inbox) clearTimeout(inbox.timer);
  inbox = null;
  const store = useKeyStore.getState();
  if (store.deviceApprovalRequests.length) store.setDeviceApprovalRequests([]);
});

export async function loadDeviceApprovals(): Promise<void> {
  const scope = readyInbox();
  if (!scope) return;
  scope.dirty = true;
  scope.inFlight ??= reconcileInbox(scope).finally(() => { scope.inFlight = undefined; });
  return scope.inFlight;
}
async function reconcileInbox(scope: Inbox): Promise<void> {
  await clearExpiredPendingDeviceApproval(scope.userId, Date.now());
  while (scope.dirty && owns(scope)) {
    scope.dirty = false;
    const rows = await listDeviceApprovalRequests();
    if (owns(scope)) publishInbox(scope, rows);
  }
}
function publishInbox(scope: Inbox, candidates: DeviceApprovalRow[]): void {
  clearTimeout(scope.timer);
  for (const [id, end] of scope.dismissed) if (expired(end)) scope.dismissed.delete(id);
  for (const [id, value] of scope.challenges) if (expired(value.expiresAt)) scope.challenges.delete(id);
  const rows = candidates.filter(({ id, expiresAt, approverNonce }) => {
    const challenge = scope.challenges.get(id);
    return !expired(expiresAt) && !scope.dismissed.has(id)
      && (!approverNonce || (challenge && equalBytes(approverNonce, challenge.nonce)));
  });
  useKeyStore.getState().setDeviceApprovalRequests(rows);
  const expiry = Math.min(...rows.map((row) => Date.parse(row.expiresAt)),
    ...Array.from(scope.dismissed.values(), Date.parse),
    ...Array.from(scope.challenges.values(), ({ expiresAt }) => Date.parse(expiresAt)));
  if (Number.isFinite(expiry)) scope.timer = setTimeout(() => {
    if (owns(scope)) publishInbox(scope, rows);
    else if (inbox === scope) inbox = null;
  }, Math.max(0, expiry - Date.now()));
}

export async function challengeDeviceApproval(row: DeviceApprovalRow): Promise<void> {
  const scope = readyInbox();
  if (!scope || expired(row.expiresAt) || scope.dismissed.has(row.id)) throw new RequestError("request_obsolete");
  const existing = scope.challenges.get(row.id);
  if (row.approverNonce && (!existing || !equalBytes(row.approverNonce, existing.nonce))) {
    throw new RequestError("request_obsolete");
  }
  if (existing?.sent) return existing.sent;
  const challenge: Challenge = existing ?? {
    nonce: nonce32(), expiresAt: row.expiresAt, commitment: row.commitment.slice(), fulfilling: false,
  };
  scope.challenges.set(row.id, challenge);
  challenge.sent = Promise.resolve().then(async () => {
    checkOwner(scope);
    if (scope.dismissed.has(row.id) || expired(challenge.expiresAt)) throw new RequestError("request_obsolete");
    if (!existing) {
      try {
        await rpcVoid("respond_device_approval", { p_request_id: row.id, p_approver_nonce: toPgBytea(challenge.nonce) });
        checkOwner(scope);
        return;
      } catch {
        checkOwner(scope);
      }
    }
    const current = (await listDeviceApprovalRequests()).find((item) => item.id === row.id);
    checkOwner(scope);
    if (!current?.approverNonce || !equalBytes(current.approverNonce, challenge.nonce)) {
      if (!current || current.approverNonce) dismissDeviceApproval(row.id);
      throw new RequestError("request_obsolete");
    }
  }).catch((error: unknown) => {
    challenge.sent = undefined;
    throw error;
  });
  return challenge.sent;
}

export async function verifiedDeviceApprovalCode(row: DeviceApprovalRow): Promise<string | null> {
  const scope = readyInbox();
  const challenge = scope?.challenges.get(row.id);
  if (!scope || !challenge || scope.dismissed.has(row.id) || expired(challenge.expiresAt)) return null;
  const { approverNonce, requesterNonce, ephemeralPublicKey: ephemeralPublicRaw } = row;
  if (!equalBytes(row.commitment, challenge.commitment) || (approverNonce && !equalBytes(approverNonce, challenge.nonce))) throw new RequestError("invalid_wire");
  if (!approverNonce || !requesterNonce || !ephemeralPublicRaw) return null;
  if (requesterNonce.length !== 32 || ephemeralPublicRaw.length !== 32) throw new RequestError("invalid_wire");
  const transcript = { userId: scope.userId, ephemeralPublicRaw, requesterNonce };
  if (!equalBytes(await deviceApprovalCommitment(transcript), challenge.commitment)) throw new RequestError("invalid_wire");
  const code = await deviceApprovalCode({ ...transcript, requestId: row.id, approverNonce });
  checkOwner(scope);
  return expired(challenge.expiresAt) || scope.dismissed.has(row.id) ? null : code;
}

export async function approveDevice(row: DeviceApprovalRow): Promise<void> {
  const scope = readyInbox();
  const challenge = scope?.challenges.get(row.id);
  if (!scope || !challenge || challenge.fulfilling || scope.dismissed.has(row.id)) return;
  challenge.fulfilling = true;
  let sent = false;
  try {
    const current = (await listDeviceApprovalRequests()).find((item) => item.id === row.id);
    checkOwner(scope);
    if (!current || expired(current.expiresAt)) throw new RequestError("request_obsolete");
    const { ephemeralPublicKey, requesterNonce } = current;
    if (!ephemeralPublicKey || !requesterNonce || !row.ephemeralPublicKey || !row.requesterNonce
        || !equalBytes(ephemeralPublicKey, row.ephemeralPublicKey) || !equalBytes(requesterNonce, row.requesterNonce)
        || !await verifiedDeviceApprovalCode(current)) throw new RequestError("invalid_wire");
    const bundle = await exportAccountBundle(scope.userId);
    checkOwner(scope);
    if (!bundle) throw new RequestError("account_locked");
    const exported = await validateActiveAccountBundle({ ...scope, bundle });
    if (useKeyStore.getState().account?.generation !== exported.generation) throw new RequestError("stale_account_key");
    const sealed = await hpkeSeal({ recipientPublicRaw: ephemeralPublicKey, info,
      aad: deviceApprovalAad(scope.userId, row.id), plaintext: bundle });
    checkOwner(scope);
    if (expired(challenge.expiresAt) || scope.dismissed.has(row.id)) throw new RequestError("request_obsolete");
    if (useKeyStore.getState().account?.generation !== exported.generation) throw new RequestError("stale_account_key");
    sent = true;
    try {
      await rpcVoid("fulfill_device_approval", {
        p_request_id: row.id, p_sealed_bundle: toPgBytea(sealed), p_account_generation: exported.generation,
      });
    } catch (error) {
      if (error instanceof RequestError && error.code === "stale_account_key") {
        await supersedeHeldAccount(exported, scope.session);
      }
      throw error;
    }
    if (owns(scope)) dismissDeviceApproval(row.id);
  } catch (error) {
    if (owns(scope) && (sent || !(error instanceof RequestError && error.code === "network"))) {
      dismissDeviceApproval(row.id);
    } else {
      challenge.fulfilling = false;
    }
    throw error;
  }
}

export function dismissDeviceApproval(requestId: string): void {
  const scope = readyInbox();
  if (!scope) return;
  const rows = useKeyStore.getState().deviceApprovalRequests;
  const expiresAt = rows.find(({ id }) => id === requestId)?.expiresAt ?? scope.challenges.get(requestId)?.expiresAt;
  if (!expiresAt) return;
  scope.dismissed.set(requestId, expiresAt);
  scope.challenges.delete(requestId);
  publishInbox(scope, rows);
}

export async function declineDeviceApproval(row: DeviceApprovalRow): Promise<void> {
  const scope = readyInbox();
  if (!scope) throw new RequestError("request_obsolete");
  checkOwner(scope);
  try {
    await rpcVoid("decline_device_approval", { p_request_id: row.id });
  } catch (error) {
    if (!(error instanceof RequestError && (error.code === "request_obsolete" || error.code === "request_not_found"))) throw error;
  }
  checkOwner(scope);
  dismissDeviceApproval(row.id);
}
