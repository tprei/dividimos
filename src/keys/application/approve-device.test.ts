import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fromPgBytea, toPgBytea, utf8 } from "@/shared/kernel/bytes";
import { generateEncryptionKeyPair, hpkeSeal } from "@/keys/infrastructure/key-wrapping";
import { generateIdentityKeyPair } from "@/keys/infrastructure/signing";
import { exportAccountBundle, validateAccountBundle } from "@/keys/infrastructure/key-storage";
import {
  clearPendingDeviceApproval,
  loadPendingDeviceApproval,
  savePendingDeviceApproval,
} from "../infrastructure/device-approval-storage";
import type * as KeystoreModule from "@/keys/infrastructure/key-storage";
import { accountBundleBytes, DEVICE_APPROVAL_INFO, deviceApprovalAad } from "@/keys/infrastructure/labels";
import { useKeyStore } from "@/keys/application/keys-store";
import { wireMutations } from "@/test/wire-mutations";
import { rpc, rpcVoid } from "@/shared/backend/rpc";
import type * as ClientModule from "@/shared/backend/rpc";
import {
  abandonDeviceApproval,
  advanceDeviceApproval,
  approveDevice,
  cancelDeviceApproval,
  challengeDeviceApproval,
  declineDeviceApproval,
  dismissDeviceApproval,
  loadDeviceApprovals,
  startDeviceApproval,
  verifiedDeviceApprovalCode,
} from "./approve-device";
import {
  listAccountDevices,
  listDeviceApprovalRequests,
  type DeviceApprovalRow,
} from "../infrastructure/device-approval-rpc";
import { RequestError } from "@/shared/kernel/request-error";
import { restoreAccountBundle, supersedeHeldAccount, validateActiveAccountBundle } from "./unlock-account";
import { currentSession, startNewSession } from "@/shared/backend/session";

vi.mock("@/shared/backend/rpc", async (actual) => ({
  ...(await actual<typeof ClientModule>()),
  rpc: vi.fn(),
  rpcVoid: vi.fn(),
}));
vi.mock("./unlock-account", () => ({
  recoveryAccountUserId: async () => ME,
  restoreAccountBundle: vi.fn(),
  supersedeHeldAccount: vi.fn(),
  validateActiveAccountBundle: vi.fn(),
}));
vi.mock("@/keys/infrastructure/key-storage", async (actual) => ({
  ...(await actual<typeof KeystoreModule>()),
  exportAccountBundle: vi.fn(),
}));
const ME = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const nonce = toPgBytea(new Uint8Array(32).fill(1));
let wire: Record<string, unknown>;
let expiresAt: string;

function reply(rows: Record<string, unknown>) {
  vi.mocked(rpc).mockImplementation(async (name, _args, decode) => {
    const decoded = decode(await rows[name]);
    if (!decoded.ok) throw new RequestError("invalid_wire");
    return decoded.value;
  });
}

beforeEach(async () => {
  vi.resetAllMocks();
  await clearPendingDeviceApproval(ME);
  startNewSession();
  useKeyStore.getState().reset();
  useKeyStore.getState().setUserId(ME);
  useKeyStore.getState().setStatus("needs_unlock");
  expiresAt = new Date(Date.now() + 600_000).toISOString();
  wire = {
    create_device_approval_request: { requestId: ID, expiresAt },
    get_device_approval: { status: "awaiting_reveal", approverNonce: nonce },
  };
  reply(wire);
  vi.mocked(rpcVoid).mockResolvedValue();
});

function stagedRequest(expiresAt: string) {
  return {
    userId: ME,
    requestId: "stale-request",
    expiresAt,
    ephemeralPublicRaw: new Uint8Array(32).fill(4),
    requesterNonce: new Uint8Array(32).fill(5),
    requesterPkcs8: utf8("stale"),
  };
}

async function inboxWithOneRequest(): Promise<DeviceApprovalRow> {
  wire.list_device_approval_requests = [
    {
      id: ID,
      deviceLabel: "Chrome",
      createdAt: new Date().toISOString(),
      expiresAt,
      commitment: nonce,
      approverNonce: null,
      ephemeralPublicKey: null,
      requesterNonce: null,
    },
  ];
  useKeyStore.getState().setStatus("ready");
  await loadDeviceApprovals();
  const row = useKeyStore.getState().deviceApprovalRequests.find((candidate) => candidate.id === ID);
  if (!row) throw new Error("request missing from inbox");
  return row;
}

it("counts a newly registered device that hasn't been touched yet and keeps the current session marker", async () => {
  wire.list_my_devices = [
    { id: ID, label: "Chrome", createdAt: expiresAt, lastSeenAt: null, revokedAt: null, current: true },
  ];
  await expect(listAccountDevices()).resolves.toEqual([
    { id: ID, label: "Chrome", createdAt: expiresAt, lastSeenAt: expiresAt, revokedAt: null, current: true },
  ]);
  wire.list_my_devices = [
    { id: ID, label: "Chrome", createdAt: expiresAt, lastSeenAt: null, revokedAt: null, current: null },
  ];
  await expect(listAccountDevices()).rejects.toMatchObject({ code: "invalid_wire" });
});

it("binds the first nonce and never reveals again for a different one", async () => {
  await startDeviceApproval();
  vi.mocked(rpcVoid).mockImplementationOnce(async () => {
    wire.get_device_approval = { status: "awaiting_bundle", approverNonce: nonce };
    throw new RequestError("network");
  });
  await expect(advanceDeviceApproval(ID)).resolves.toMatchObject({
    kind: "waiting",
    code: expect.stringMatching(/^\d{3} \d{3}$/),
  });
  wire.get_device_approval = { status: "awaiting_bundle", approverNonce: toPgBytea(new Uint8Array(32)) };
  await expect(advanceDeviceApproval(ID)).rejects.toMatchObject({ code: "invalid_wire" });
  expect(rpcVoid).toHaveBeenCalledOnce();
});

it("consumes only once and opens the bundle with the committed ephemeral key", async () => {
  await startDeviceApproval();
  await advanceDeviceApproval(ID);
  const reveal = vi.mocked(rpcVoid).mock.calls[0]?.[1];
  if (!reveal || !("p_ephemeral_public_key" in reveal)) throw new Error("reveal missing");
  const bundle = utf8("bundle");
  const sealed = await hpkeSeal({
    recipientPublicRaw: fromPgBytea(reveal.p_ephemeral_public_key),
    plaintext: bundle,
    info: utf8(DEVICE_APPROVAL_INFO),
    aad: deviceApprovalAad(ME, ID),
  });
  wire.get_device_approval = { status: "approved", approverNonce: nonce };
  wire.consume_device_approval = { status: "approved", sealedBundle: toPgBytea(sealed) };
  await Promise.all([advanceDeviceApproval(ID), advanceDeviceApproval(ID)]);
  expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "consume_device_approval")).toHaveLength(1);
  expect(restoreAccountBundle).toHaveBeenCalledExactlyOnceWith({ userId: ME, bundle, session: currentSession() });
});

it.each(["cancel", "switch"])("drops an awaited approval status after %s", async (event) => {
  await startDeviceApproval();
  const read = Promise.withResolvers<unknown>();
  wire.get_device_approval = read.promise;
  const result = advanceDeviceApproval(ID);
  if (event === "cancel") cancelDeviceApproval(ID);
  else {
    startNewSession();
    useKeyStore.getState().setUserId(ID);
  }
  read.resolve({ status: "awaiting_reveal", approverNonce: nonce });
  await expect(result).rejects.toMatchObject({ code: event === "cancel" ? "request_obsolete" : "unauthenticated" });
  expect(rpcVoid).not.toHaveBeenCalled();
});

it("decodes a waiting request, challenges once, refuses changed commitments and dismisses without writing", async () => {
  const waiting = {
    id: ID,
    deviceLabel: "Chrome",
    createdAt: new Date().toISOString(),
    expiresAt,
    commitment: nonce,
    approverNonce: null,
    ephemeralPublicKey: null,
    requesterNonce: null,
  };
  wire.list_device_approval_requests = [waiting];
  useKeyStore.getState().setStatus("ready");
  await loadDeviceApprovals();
  const [row] = useKeyStore.getState().deviceApprovalRequests;
  if (!row) throw new Error("request missing from inbox");
  await Promise.all([challengeDeviceApproval(row), challengeDeviceApproval(row)]);
  expect(rpcVoid).toHaveBeenCalledOnce();
  await expect(verifiedDeviceApprovalCode(row)).resolves.toBeNull();
  await expect(verifiedDeviceApprovalCode({ ...row, commitment: new Uint8Array(32) })).rejects.toMatchObject({
    code: "invalid_wire",
  });
  await expect(approveDevice(row)).rejects.toMatchObject({ code: "invalid_wire" });
  dismissDeviceApproval(ID);
  await loadDeviceApprovals();
  expect(useKeyStore.getState().deviceApprovalRequests).toEqual([]);
  expect(rpcVoid).toHaveBeenCalledOnce();
  wire.list_device_approval_requests = [{ ...waiting, requesterNonce: "\\x00" }];
  await expect(listDeviceApprovalRequests()).rejects.toMatchObject({ code: "invalid_wire" });
});

async function approvableRequest() {
  await startDeviceApproval();
  const committed = vi.mocked(rpc).mock.calls[0]?.[1];
  if (!committed || !("p_commitment" in committed)) throw new Error("commitment missing");
  const waiting = {
    id: ID,
    deviceLabel: "Chrome",
    createdAt: new Date().toISOString(),
    expiresAt,
    commitment: committed.p_commitment,
    approverNonce: null,
    ephemeralPublicKey: null,
    requesterNonce: null,
  };
  useKeyStore.getState().setStatus("ready");
  wire.list_device_approval_requests = [waiting];
  const [row] = await listDeviceApprovalRequests();
  if (!row) throw new Error("request missing");
  await challengeDeviceApproval(row);
  const response = vi.mocked(rpcVoid).mock.calls[0]?.[1];
  if (!response || !("p_approver_nonce" in response)) throw new Error("challenge missing");
  wire.get_device_approval = { status: "awaiting_reveal", approverNonce: response.p_approver_nonce };
  const progress = await advanceDeviceApproval(ID);
  const reveal = vi.mocked(rpcVoid).mock.calls[1]?.[1];
  if (!reveal || !("p_ephemeral_public_key" in reveal)) throw new Error("reveal missing");
  wire.list_device_approval_requests = [
    {
      ...waiting,
      approverNonce: response.p_approver_nonce,
      ephemeralPublicKey: reveal.p_ephemeral_public_key,
      requesterNonce: reveal.p_requester_nonce,
    },
  ];
  const [revealed] = await listDeviceApprovalRequests();
  if (!revealed) throw new Error("revealed request missing");
  const code = await verifiedDeviceApprovalCode(revealed);
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  const bundle = accountBundleBytes(ME, 1, identity.privatePkcs8, encryption.privatePkcs8, new Uint8Array(32).fill(7));
  const account = await validateAccountBundle(bundle);
  useKeyStore.getState().setAccount(account);
  vi.mocked(exportAccountBundle).mockResolvedValue(bundle);
  vi.mocked(validateActiveAccountBundle).mockResolvedValue(account);
  return { progress, code, revealed, account };
}

it("both sides compute the same code and concurrent approval only fulfills once", async () => {
  const { progress, code, revealed } = await approvableRequest();
  expect(code).not.toBeNull();
  expect(progress).toEqual({ kind: "waiting", code });
  await Promise.all([approveDevice(revealed), approveDevice(revealed)]);
  const fulfills = vi.mocked(rpcVoid).mock.calls.filter(([name]) => name === "fulfill_device_approval");
  expect(fulfills).toHaveLength(1);
  expect(fulfills[0]?.[1]).toEqual(expect.objectContaining({ p_account_generation: 1 }));
});

it("marks the held account superseded when the directory refuses the approval as stale", async () => {
  const { revealed, account } = await approvableRequest();
  vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("stale_account_key"));
  await expect(approveDevice(revealed)).rejects.toMatchObject({ code: "stale_account_key" });
  expect(supersedeHeldAccount).toHaveBeenCalledWith(account, currentSession());
});

it("resumes a staged request after the local attempt was cancelled", async () => {
  const first = await startDeviceApproval();
  cancelDeviceApproval(first.requestId);
  vi.mocked(rpc).mockClear();

  await expect(startDeviceApproval()).resolves.toEqual(first);
  expect(rpc).not.toHaveBeenCalled();

  await advanceDeviceApproval(ID);
  const staged = await loadPendingDeviceApproval(ME);
  if (!staged) throw new Error("staged request missing");
  expect(vi.mocked(rpcVoid).mock.calls[0]).toEqual([
    "reveal_device_approval",
    {
      p_request_id: ID,
      p_ephemeral_public_key: toPgBytea(staged.ephemeralPublicRaw),
      p_requester_nonce: toPgBytea(staged.requesterNonce),
    },
  ]);
});

it("replaces an expired staged request with a new one", async () => {
  await savePendingDeviceApproval(stagedRequest(new Date(Date.now() - 1000).toISOString()));

  await expect(startDeviceApproval()).resolves.toEqual({ requestId: ID, expiresAt });
  expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "create_device_approval_request")).toHaveLength(1);
  await expect(loadPendingDeviceApproval(ME)).resolves.toMatchObject({ requestId: ID });
});

it("reveals again and restores the bundle after a lost consume response", async () => {
  await startDeviceApproval();
  await advanceDeviceApproval(ID);
  const reveal = vi.mocked(rpcVoid).mock.calls[0]?.[1];
  if (!reveal || !("p_ephemeral_public_key" in reveal)) throw new Error("reveal missing");
  const bundle = utf8("bundle");
  const sealed = await hpkeSeal({
    recipientPublicRaw: fromPgBytea(reveal.p_ephemeral_public_key),
    plaintext: bundle,
    info: utf8(DEVICE_APPROVAL_INFO),
    aad: deviceApprovalAad(ME, ID),
  });
  wire.get_device_approval = { status: "approved", approverNonce: nonce };
  const lost = Promise.reject(new RequestError("network"));
  lost.catch(() => undefined);
  wire.consume_device_approval = lost;

  await expect(advanceDeviceApproval(ID)).resolves.toMatchObject({
    kind: "waiting",
    code: expect.stringMatching(/^\d{3} \d{3}$/),
  });
  expect(useKeyStore.getState().status).toBe("needs_unlock");
  await expect(loadPendingDeviceApproval(ME)).resolves.not.toBeNull();

  wire.consume_device_approval = { status: "approved", sealedBundle: toPgBytea(sealed) };
  await expect(advanceDeviceApproval(ID)).resolves.toEqual({ kind: "restored" });
  expect(restoreAccountBundle).toHaveBeenCalledExactlyOnceWith({ userId: ME, bundle, session: currentSession() });
  await expect(loadPendingDeviceApproval(ME)).resolves.toBeNull();
});

it.each([
  ["declined", "O outro aparelho recusou o pedido de acesso."],
  ["cancelled", "Esse pedido foi cancelado."],
  ["expired", "Esse pedido expirou. Peça de novo."],
] as const)("drops the staged request when the server reports %s", async (status, message) => {
  await startDeviceApproval();
  wire.get_device_approval = { status, approverNonce: null };

  await expect(advanceDeviceApproval(ID)).rejects.toMatchObject({ code: "request_obsolete", message });
  await expect(loadPendingDeviceApproval(ME)).resolves.toBeNull();
});

it("drops the staged request when the approval was consumed elsewhere", async () => {
  await startDeviceApproval();
  await advanceDeviceApproval(ID);
  wire.get_device_approval = { status: "approved", approverNonce: nonce };
  wire.consume_device_approval = { status: "consumed", sealedBundle: null };

  await expect(advanceDeviceApproval(ID)).rejects.toMatchObject({
    code: "request_obsolete",
    message: "Não deu pra receber a aprovação. Peça de novo.",
  });
  await expect(loadPendingDeviceApproval(ME)).resolves.toBeNull();
  expect(restoreAccountBundle).not.toHaveBeenCalled();
});

it("cancels the server request and drops the staged copy when the approval is abandoned", async () => {
  const { requestId } = await startDeviceApproval();
  await abandonDeviceApproval(requestId, ME);

  expect(rpcVoid).toHaveBeenCalledWith("cancel_device_approval", { p_request_id: ID });
  await expect(loadPendingDeviceApproval(ME)).resolves.toBeNull();
  await expect(advanceDeviceApproval(ID)).rejects.toMatchObject({ code: "request_obsolete" });
});

it("drops the staged copy even when the server cancel fails", async () => {
  await startDeviceApproval();
  vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("network"));

  await expect(abandonDeviceApproval(ID, ME)).rejects.toMatchObject({ code: "network" });
  await expect(loadPendingDeviceApproval(ME)).resolves.toBeNull();
});

it("removes a declined request from the inbox", async () => {
  const row = await inboxWithOneRequest();
  await declineDeviceApproval(row);

  expect(rpcVoid).toHaveBeenCalledWith("decline_device_approval", { p_request_id: ID });
  expect(useKeyStore.getState().deviceApprovalRequests).toEqual([]);
});

it("keeps the request in the inbox when the decline fails on the network", async () => {
  const row = await inboxWithOneRequest();
  vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("network"));

  await expect(declineDeviceApproval(row)).rejects.toMatchObject({ code: "network" });
  expect(useKeyStore.getState().deviceApprovalRequests).toHaveLength(1);
});

it("treats a request the server already closed as declined", async () => {
  const row = await inboxWithOneRequest();
  vi.mocked(rpcVoid).mockRejectedValueOnce(new RequestError("request_obsolete"));

  await declineDeviceApproval(row);
  expect(useKeyStore.getState().deviceApprovalRequests).toEqual([]);
});

it("drops an expired staged request during an inbox refresh", async () => {
  useKeyStore.getState().setStatus("ready");
  wire.list_device_approval_requests = [];
  await savePendingDeviceApproval(stagedRequest(new Date(Date.now() - 1000).toISOString()));

  await loadDeviceApprovals();

  await expect(loadPendingDeviceApproval(ME)).resolves.toBeNull();
});

const CREATED = "2026-11-02T12:00:00.000Z";
const FUTURE = "2099-01-01T00:00:00.000Z";
const REQUEST = {
  id: ID,
  deviceLabel: "Chrome",
  createdAt: CREATED,
  expiresAt: FUTURE,
  commitment: nonce,
  approverNonce: null,
  ephemeralPublicKey: null,
  requesterNonce: null,
};
const DEVICE = { id: ID, label: "Chrome", createdAt: CREATED, lastSeenAt: null, revokedAt: null, current: true };

async function requestAccepted(row: Record<string, unknown>): Promise<boolean> {
  wire.list_device_approval_requests = [row];
  return listDeviceApprovalRequests().then(
    () => true,
    () => false,
  );
}

async function deviceAccepted(row: Record<string, unknown>): Promise<boolean> {
  wire.list_my_devices = [row];
  return listAccountDevices().then(
    () => true,
    () => false,
  );
}

it("accepts only the request mutations the old decoder accepted", async () => {
  const accepted: string[] = [];
  for (const { label, value } of wireMutations(REQUEST)) {
    if (await requestAccepted(value)) accepted.push(label);
  }
  expect(accepted).toEqual([
    "id=x",
    "id=bytea",
    "id=badBytea",
    "deviceLabel=empty",
    "deviceLabel=x",
    "deviceLabel=bytea",
    "deviceLabel=badBytea",
    "approverNonce=null",
    "ephemeralPublicKey=null",
    "requesterNonce=null",
  ]);
});

it("accepts only the device mutations the old decoder accepted", async () => {
  const accepted: string[] = [];
  for (const { label, value } of wireMutations(DEVICE)) {
    if (await deviceAccepted(value)) accepted.push(label);
  }
  expect(accepted).toEqual([
    "id=x",
    "id=bytea",
    "id=badBytea",
    "label=empty",
    "label=x",
    "label=bytea",
    "label=badBytea",
    "lastSeenAt=null",
    "revokedAt=null",
    "current=true",
  ]);
});

describe("rejects invalid approval field combinations before recovery", () => {
  it.each([
    ["an ephemeral key without a requester nonce", { ephemeralPublicKey: nonce, approverNonce: nonce }],
    ["a requester nonce without an ephemeral key", { requesterNonce: nonce, approverNonce: nonce }],
    ["an ephemeral pair without an approver nonce", { ephemeralPublicKey: nonce, requesterNonce: nonce }],
    ["a 31-byte commitment", { commitment: toPgBytea(new Uint8Array(31)) }],
    ["a 33-byte commitment", { commitment: toPgBytea(new Uint8Array(33)) }],
    ["a 31-byte approver nonce", { approverNonce: toPgBytea(new Uint8Array(31)) }],
    [
      "a 33-byte requester nonce",
      { ephemeralPublicKey: nonce, approverNonce: nonce, requesterNonce: toPgBytea(new Uint8Array(33)) },
    ],
    [
      "a 33-byte ephemeral public key",
      { ephemeralPublicKey: toPgBytea(new Uint8Array(33)), approverNonce: nonce, requesterNonce: nonce },
    ],
  ])("rejects a request with %s", async (_label, patch) => {
    expect(await requestAccepted({ ...REQUEST, ...patch })).toBe(false);
  });

  it("accepts a request with the approver nonce and the full ephemeral pair", async () => {
    expect(
      await requestAccepted({ ...REQUEST, approverNonce: nonce, ephemeralPublicKey: nonce, requesterNonce: nonce }),
    ).toBe(true);
  });

  it("requires a lastSeenAt key and reports a null value as the creation time", async () => {
    expect(await deviceAccepted({ id: ID, label: "Chrome", createdAt: CREATED, revokedAt: null, current: true })).toBe(
      false,
    );
    wire.list_my_devices = [DEVICE];
    await expect(listAccountDevices()).resolves.toEqual([
      { id: ID, label: "Chrome", createdAt: CREATED, lastSeenAt: CREATED, revokedAt: null, current: true },
    ]);
  });

  it.each([
    ["an unparseable expiry", { requestId: ID, expiresAt: "soon" }],
    ["a numeric expiry", { requestId: ID, expiresAt: Date.parse(FUTURE) }],
    ["a missing expiry", { requestId: ID }],
    ["an empty request id", { requestId: "", expiresAt: FUTURE }],
    ["a numeric request id", { requestId: 7, expiresAt: FUTURE }],
    ["a missing request id", { expiresAt: FUTURE }],
    ["an extra field", { requestId: ID, expiresAt: FUTURE, extra: 1 }],
    ["a null response", null],
  ])("rejects a start response with %s", async (_label, response) => {
    wire.create_device_approval_request = response;
    await expect(startDeviceApproval()).rejects.toMatchObject({ code: "invalid_wire" });
  });

  it.each([
    ["a 31-byte approver nonce", { status: "awaiting_reveal", approverNonce: toPgBytea(new Uint8Array(31)) }],
    ["an unknown status", { status: "awaiting_bundle_later", approverNonce: nonce }],
  ])("rejects an approval status with %s", async (_label, status) => {
    await startDeviceApproval();
    wire.get_device_approval = status;
    await expect(advanceDeviceApproval(ID)).rejects.toMatchObject({ code: "invalid_wire" });
  });

  it("rejects a consume response that is not a terminal status", async () => {
    await startDeviceApproval();
    await advanceDeviceApproval(ID);
    wire.get_device_approval = { status: "approved", approverNonce: nonce };
    wire.consume_device_approval = { status: "awaiting_reveal", sealedBundle: null };
    await expect(advanceDeviceApproval(ID)).rejects.toMatchObject({ code: "invalid_wire" });
    expect(restoreAccountBundle).not.toHaveBeenCalled();
  });
});
