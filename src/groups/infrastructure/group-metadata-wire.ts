import { z } from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import { GroupMemberSchema, GroupSchema } from "@/groups/infrastructure/group-wire";
import { MeSchema } from "@/people/infrastructure/profile-wire";
import { SealedChatRowSchema, type SealedChatRow } from "@/groups/infrastructure/message-wire";
import { UserProfileSchema } from "@/people/infrastructure/profile-wire";
import { GroupProfileWireSchema } from "@/groups/infrastructure/group-profile-wire";
import { decodeWire, type Path, WireString } from "@/shared/kernel/wire";
import type { GroupLedgerMetadata, LedgerBootstrap } from "@/groups/domain/group";
import type { WireIssue } from "@/shared/kernel/wire";

type MetadataWithLastMessage<Message> = Omit<GroupLedgerMetadata, "lastMessage"> & {
  lastMessage: Message | null;
};

type BootstrapWithGroups<Metadata> = Omit<LedgerBootstrap, "groups"> & {
  groups: Metadata[];
};

export type SealedGroupLedgerMetadata = MetadataWithLastMessage<SealedChatRow>;
export type SealedLedgerBootstrap = BootstrapWithGroups<SealedGroupLedgerMetadata>;

const DM_STATES = ["normal", "declined"] as const;
const NonNegativeSafeInt = z.int().check(z.gte(0));

export const SealedGroupLedgerMetadataSchema = z
  .strictObject({
    group: GroupSchema,
    dmCounterparty: z.nullable(UserProfileSchema),
    dmState: z.enum(DM_STATES),
    members: z.array(GroupMemberSchema),
    lastEventId: NonNegativeSafeInt,
    unreadCount: NonNegativeSafeInt,
    lastMessage: z.nullable(SealedChatRowSchema),
    lastActivityAt: z.nullable(WireString),
    archivedAt: z.nullable(WireString),
    financialHistorySharedAt: z.nullable(WireString),
    formerMembers: z.array(UserProfileSchema),
    profile: GroupProfileWireSchema,
  })
  .check(
    z.refine((metadata) => metadata.dmCounterparty === null || metadata.group.kind === "dm", {
      path: ["dmCounterparty"],
    }),
    z.refine(
      (metadata) => metadata.lastMessage === null || metadata.lastMessage.groupId === metadata.group.id,
      { path: ["lastMessage", "groupId"] },
    ),
  ) satisfies z.ZodMiniType<SealedGroupLedgerMetadata>;

const SealedLedgerBootstrapSchema = z.strictObject({
  me: MeSchema,
  groups: z.array(SealedGroupLedgerMetadataSchema),
  serverTime: WireString,
}) satisfies z.ZodMiniType<SealedLedgerBootstrap>;

export function decodeSealedGroupLedgerMetadata(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedGroupLedgerMetadata, WireIssue> {
  return decodeWire(SealedGroupLedgerMetadataSchema, raw, path);
}

export function decodeSealedLedgerBootstrap(
  raw: unknown,
  path: Path = [],
): ValidationResult<SealedLedgerBootstrap, WireIssue> {
  return decodeWire(SealedLedgerBootstrapSchema, raw, path);
}
