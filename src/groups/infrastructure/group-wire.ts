import type { GroupWire, GroupMember, MemberStatus } from "@/groups/domain/group";
import type { GroupKind } from "@/ledger/domain/expense-record";
import * as z from "zod/mini";
import { UserProfileSchema } from "@/people/infrastructure/profile-wire";
import { WireId, WireInt, WireString } from "@/shared/kernel/wire";

const GROUP_KINDS: readonly GroupKind[] = ["group", "dm"];
const MEMBER_STATUSES: readonly MemberStatus[] = ["invited", "accepted"];

export const GroupSchema = z.strictObject({
  id: WireId,
  kind: z.enum(GROUP_KINDS),
  creatorId: WireId,
  dmUserA: z.nullable(WireId),
  dmUserB: z.nullable(WireId),
  ledgerVersion: WireInt,
  createdAt: WireString,
}) satisfies z.ZodMiniType<GroupWire>;

export const GroupMemberSchema = z.strictObject({
  groupId: WireId,
  userId: WireId,
  status: z.enum(MEMBER_STATUSES),
  invitedBy: z.nullable(WireId),
  acceptedAt: z.nullable(WireString),
  user: UserProfileSchema,
}) satisfies z.ZodMiniType<GroupMember>;
