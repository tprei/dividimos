export type DeviceApprovalRow = {
  id: string; deviceLabel: string; createdAt: string; expiresAt: string;
  commitment: Uint8Array; approverNonce: Uint8Array | null;
  ephemeralPublicKey: Uint8Array | null; requesterNonce: Uint8Array | null;
};
