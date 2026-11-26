import { beforeEach, expect, it, vi } from "vitest";
import { fromPgBytea, toPgBytea, utf8 } from "@/lib/e2ee/bytes";
import { generateEncryptionKeyPair, hpkeSeal } from "@/lib/e2ee/hpke";
import { generateIdentityKeyPair } from "@/lib/e2ee/identity";
import { exportAccountBundle, validateAccountBundle } from "@/lib/e2ee/keystore";
import type * as KeystoreModule from "@/lib/e2ee/keystore";
import { accountBundleBytes, DEVICE_APPROVAL_INFO, deviceApprovalAad } from "@/lib/e2ee/labels";
import { useKeyStore } from "@/stores/key-store";
import { advanceAuthGeneration, getAuthGeneration, rpc, rpcVoid } from "./client";
import type * as ClientModule from "./client";
import { advanceDeviceApproval, approveDevice, cancelDeviceApproval, challengeDeviceApproval, dismissDeviceApproval,
  listAccountDevices, listDeviceApprovalRequests, refreshDeviceApprovalInbox, startDeviceApproval, verifiedDeviceApprovalCode } from "./device-approval";
import { LedgerError } from "./errors";
import { restoreAccountBundle, validateActiveAccountBundle } from "./keys";

vi.mock("./client", async (actual) => ({ ...await actual<typeof ClientModule>(), rpc: vi.fn(), rpcVoid: vi.fn() }));
vi.mock("./keys", () => ({ recoveryAccountUserId: async () => ME, restoreAccountBundle: vi.fn(), validateActiveAccountBundle: vi.fn() }));
vi.mock("@/lib/e2ee/keystore", async (actual) => ({ ...await actual<typeof KeystoreModule>(), exportAccountBundle: vi.fn() }));
const ME = "11111111-1111-4111-8111-111111111111";
const ID = "22222222-2222-4222-8222-222222222222";
const nonce = toPgBytea(new Uint8Array(32).fill(1));
let wire: Record<string, unknown>;
let expiresAt: string;

function reply(rows: Record<string, unknown>) {
  vi.mocked(rpc).mockImplementation(async (name, _args, decode) => {
    const decoded = decode(await rows[name]);
    if (!decoded.ok) throw new LedgerError("invalid_wire");
    return decoded.value;
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  advanceAuthGeneration();
  useKeyStore.getState().reset();
  useKeyStore.getState().setUserId(ME);
  useKeyStore.getState().setStatus("needs_unlock");
  expiresAt = new Date(Date.now() + 600_000).toISOString();
  wire = { create_device_approval_request: { requestId: ID, expiresAt },
    get_device_approval: { status: "awaiting_reveal", approverNonce: nonce } };
  reply(wire);
  vi.mocked(rpcVoid).mockResolvedValue();
});

it("counts a newly registered device that hasn't been touched yet and keeps the current session marker", async () => {
  wire.list_my_devices = [{ id: ID, label: "Chrome", createdAt: expiresAt, lastSeenAt: null, revokedAt: null, current: true }];
  await expect(listAccountDevices()).resolves.toEqual([
    { id: ID, label: "Chrome", createdAt: expiresAt, lastSeenAt: expiresAt, revokedAt: null, current: true },
  ]);
  wire.list_my_devices = [{ id: ID, label: "Chrome", createdAt: expiresAt, lastSeenAt: null, revokedAt: null, current: null }];
  await expect(listAccountDevices()).rejects.toMatchObject({ code: "invalid_wire" });
});

it("binds the first nonce and never reveals again for a different one", async () => {
  await startDeviceApproval();
  vi.mocked(rpcVoid).mockImplementationOnce(async () => {
    wire.get_device_approval = { status: "awaiting_bundle", approverNonce: nonce };
    throw new LedgerError("network");
  });
  await expect(advanceDeviceApproval(ID)).resolves.toMatchObject({ kind: "waiting", code: expect.stringMatching(/^\d{3} \d{3}$/) });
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
  const sealed = await hpkeSeal({ recipientPublicRaw: fromPgBytea(reveal.p_ephemeral_public_key), plaintext: bundle,
    info: utf8(DEVICE_APPROVAL_INFO), aad: deviceApprovalAad(ME, ID) });
  wire.get_device_approval = { status: "approved", approverNonce: nonce };
  wire.consume_device_approval = { status: "approved", sealedBundle: toPgBytea(sealed) };
  await Promise.all([advanceDeviceApproval(ID), advanceDeviceApproval(ID)]);
  expect(vi.mocked(rpc).mock.calls.filter(([name]) => name === "consume_device_approval")).toHaveLength(1);
  expect(restoreAccountBundle).toHaveBeenCalledExactlyOnceWith({ userId: ME, bundle, auth: getAuthGeneration() });
});

it.each(["cancel", "switch"])("drops an awaited approval status after %s", async (event) => {
  await startDeviceApproval();
  const read = Promise.withResolvers<unknown>();
  wire.get_device_approval = read.promise;
  const result = advanceDeviceApproval(ID);
  if (event === "cancel") cancelDeviceApproval(ID);
  else {
    advanceAuthGeneration();
    useKeyStore.getState().setUserId(ID);
  }
  read.resolve({ status: "awaiting_reveal", approverNonce: nonce });
  await expect(result).rejects.toMatchObject({ code: event === "cancel" ? "request_obsolete" : "unauthenticated" });
  expect(rpcVoid).not.toHaveBeenCalled();
});

it("decodes a waiting request, challenges once, refuses changed commitments and dismisses without writing", async () => {
  const waiting = { id: ID, deviceLabel: "Chrome", createdAt: new Date().toISOString(), expiresAt,
    commitment: nonce, approverNonce: null, ephemeralPublicKey: null, requesterNonce: null };
  wire.list_device_approval_requests = [waiting];
  useKeyStore.getState().setStatus("ready");
  await refreshDeviceApprovalInbox();
  const [row] = useKeyStore.getState().deviceApprovalRequests;
  if (!row) throw new Error("request missing from inbox");
  await Promise.all([challengeDeviceApproval(row), challengeDeviceApproval(row)]);
  expect(rpcVoid).toHaveBeenCalledOnce();
  await expect(verifiedDeviceApprovalCode(row)).resolves.toBeNull();
  await expect(verifiedDeviceApprovalCode({ ...row, commitment: new Uint8Array(32) })).rejects.toMatchObject({ code: "invalid_wire" });
  await expect(approveDevice(row)).rejects.toMatchObject({ code: "invalid_wire" });
  dismissDeviceApproval(ID);
  await refreshDeviceApprovalInbox();
  expect(useKeyStore.getState().deviceApprovalRequests).toEqual([]);
  expect(rpcVoid).toHaveBeenCalledOnce();
  wire.list_device_approval_requests = [{ ...waiting, requesterNonce: "\\x00" }];
  await expect(listDeviceApprovalRequests()).rejects.toMatchObject({ code: "invalid_wire" });
});

it("both sides compute the same code and concurrent approval only fulfills once", async () => {
  await startDeviceApproval();
  const committed = vi.mocked(rpc).mock.calls[0]?.[1];
  if (!committed || !("p_commitment" in committed)) throw new Error("commitment missing");
  const waiting = { id: ID, deviceLabel: "Chrome", createdAt: new Date().toISOString(), expiresAt,
    commitment: committed.p_commitment, approverNonce: null, ephemeralPublicKey: null, requesterNonce: null };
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
  wire.list_device_approval_requests = [{ ...waiting, approverNonce: response.p_approver_nonce,
    ephemeralPublicKey: reveal.p_ephemeral_public_key, requesterNonce: reveal.p_requester_nonce }];
  const [revealed] = await listDeviceApprovalRequests();
  if (!revealed) throw new Error("revealed request missing");
  const code = await verifiedDeviceApprovalCode(revealed);
  expect(code).not.toBeNull();
  expect(progress).toEqual({ kind: "waiting", code });
  const [identity, encryption] = await Promise.all([generateIdentityKeyPair(), generateEncryptionKeyPair()]);
  const bundle = accountBundleBytes(ME, 1, identity.privatePkcs8, encryption.privatePkcs8);
  const account = await validateAccountBundle(bundle);
  useKeyStore.getState().setAccount(account);
  vi.mocked(exportAccountBundle).mockResolvedValue(bundle);
  vi.mocked(validateActiveAccountBundle).mockResolvedValue(account);
  await Promise.all([approveDevice(revealed), approveDevice(revealed)]);
  expect(vi.mocked(rpcVoid).mock.calls.filter(([name]) => name === "fulfill_device_approval")).toHaveLength(1);
});
