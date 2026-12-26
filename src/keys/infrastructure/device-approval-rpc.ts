import { fromPgBytea } from "@/shared/kernel/bytes";
import { WireString, pgByteaWithin, WireId, WireBool, PgByteaHex, decodeWire } from "@/shared/kernel/wire";
import * as z from "zod/mini";
import { rpc } from "@/shared/backend/rpc";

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

export const StartSchema = z.strictObject({ requestId: WireId, expiresAt: Timestamp });

export const StatusSchema = z.pipe(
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

export const ConsumedSchema = z.pipe(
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

export function listAccountDevices(): Promise<DeviceSummary[]> {
  return rpc("list_my_devices", {}, (raw) => decodeWire(DeviceListSchema, raw));
}

export function listDeviceApprovalRequests(): Promise<DeviceApprovalRow[]> {
  return rpc("list_device_approval_requests", {}, (raw) => decodeWire(RequestListSchema, raw));
}
