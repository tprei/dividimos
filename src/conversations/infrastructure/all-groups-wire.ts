import { z } from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, ok, rejectAt, WireId, WireInt, WireString, type Path } from "@/shared/kernel/wire";
import { SealedGroupLedgerMetadataSchema } from "@/groups/infrastructure/group-metadata-wire";
import type { WireIssue } from "@/shared/kernel/wire";
import { GroupContentRowSchema, LedgerSincePageSchema } from "@/ledger/infrastructure/ledger-wire";

export type KnownGroup = { groupId: string; afterSeq: number; digest: string | null };

const AllGroupsRootSchema = z.strictObject({ groups: z.custom<unknown[]>(Array.isArray) });

const DIGEST = /^[0-9a-f]{32}$/;

const AllGroupsEntrySchema = z.pipe(
  z.strictObject({
    groupId: WireId,
    digest: WireString.check(z.regex(DIGEST)),
    currentEpoch: WireInt.check(z.gte(1)),
    metadata: z.nullable(SealedGroupLedgerMetadataSchema),
    ledger: z.nullable(LedgerSincePageSchema),
    contents: z.nullable(z.array(GroupContentRowSchema)),
  }),
  z.transform((group, ctx) => {
    const { groupId, digest, currentEpoch, metadata, ledger, contents } = group;
    if (metadata === null && ledger === null && contents === null) {
      return { groupId, digest, currentEpoch, change: null };
    }
    if (metadata === null || ledger === null || contents === null) return rejectAt(ctx, ["metadata"]);
    if (metadata.group.id !== groupId) return rejectAt(ctx, ["metadata", "group", "id"]);
    return { groupId, digest, currentEpoch, change: { metadata, ledger, contents } };
  }),
);

export type AllGroupsEntry = z.output<typeof AllGroupsEntrySchema>;

export type AllGroupsChange = NonNullable<AllGroupsEntry["change"]>;

export type AllGroups = { groups: AllGroupsEntry[]; firstIssue?: WireIssue };

export function decodeAllGroups(raw: unknown, path: Path = []): ValidationResult<AllGroups, WireIssue> {
  const root = decodeWire(AllGroupsRootSchema, raw, path);
  if (!root.ok) return root;
  const portfolio: AllGroups = { groups: [] };
  for (const [index, rawGroup] of root.value.groups.entries()) {
    const group = decodeWire(AllGroupsEntrySchema, rawGroup, [...path, "groups", index]);
    if (group.ok) portfolio.groups.push(group.value);
    else portfolio.firstIssue ??= group.issue;
  }
  return ok(portfolio);
}
