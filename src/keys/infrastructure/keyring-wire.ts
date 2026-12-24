import { z } from "zod/mini";
import { fromPgBytea } from "@/shared/kernel/bytes";
import type { EpochProof } from "@/keys/infrastructure/epoch-proof";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, PgByteaHex, pgByteaWithin, type Path, WireId, WireInt, WireString } from "@/shared/kernel/wire";
import type { WireIssue } from "@/shared/kernel/wire";

const Epoch = WireInt.check(z.gte(1));

const KeyringGroupSchema = z.strictObject({
  groupId: WireId,
  currentEpoch: Epoch,
  rotationRequiredAt: z.nullable(WireString),
});

const KeyringWrapSchema = z.strictObject({ groupId: WireId, epoch: Epoch, sealed: PgByteaHex });

const PendingReshareSchema = z.strictObject({ groupId: WireId, userId: WireId, generation: Epoch });

const EpochProofSchema = z.strictObject({
  groupId: WireId,
  epoch: Epoch,
  creatorId: WireId,
  creatorGeneration: Epoch,
  commitment: z.pipe(pgByteaWithin(32, 32), z.transform(fromPgBytea)),
  signature: z.pipe(pgByteaWithin(64, 64), z.transform(fromPgBytea)),
}) satisfies z.ZodMiniType<EpochProof>;

const MyKeyringStateSchema = z.strictObject({
  groups: z.array(KeyringGroupSchema),
  wraps: z.array(KeyringWrapSchema),
  pending: z.array(PendingReshareSchema),
  epochs: z.array(EpochProofSchema),
});

const GROUP_KEYRING_MEMBER_STATUSES = ["invited", "accepted"] as const;

const GroupKeyringMemberSchema = z.strictObject({
  userId: WireId,
  status: z.enum(GROUP_KEYRING_MEMBER_STATUSES),
  generation: z.nullable(Epoch),
});

const MyGroupWrapSchema = z.strictObject({ epoch: Epoch, sealed: PgByteaHex });

const GroupKeyringStateSchema = z.pipe(
  z.strictObject({
    currentEpoch: z.nullable(Epoch),
    rotationRequiredAt: z.nullable(WireString),
    members: z.array(GroupKeyringMemberSchema),
    pending: z.array(PendingReshareSchema),
    myWraps: z.array(MyGroupWrapSchema),
    epochs: z.array(EpochProofSchema),
  }),
  z.transform(({ currentEpoch, rotationRequiredAt, members, pending, epochs }) => ({
    currentEpoch,
    rotationRequiredAt,
    members,
    pending,
    epochs,
  })),
);

type MyKeyringState = z.output<typeof MyKeyringStateSchema>;
type GroupKeyringState = z.output<typeof GroupKeyringStateSchema>;

export function decodeMyKeyringState(
  raw: unknown,
  path: Path = [],
): ValidationResult<MyKeyringState, WireIssue> {
  return decodeWire(MyKeyringStateSchema, raw, path);
}

export function decodeGroupKeyringState(
  raw: unknown,
  path: Path = [],
): ValidationResult<GroupKeyringState, WireIssue> {
  return decodeWire(GroupKeyringStateSchema, raw, path);
}
