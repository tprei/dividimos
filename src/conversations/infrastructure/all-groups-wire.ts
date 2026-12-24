import { z } from "zod/mini";
import type { ValidationResult } from "@/shared/kernel/result";
import { decodeWire, ok, rejectAt, WireId, WireInt, WireString, type Path } from "@/shared/kernel/wire";
import { SealedGroupLedgerMetadataSchema } from "@/groups/infrastructure/group-metadata-wire";
import type { WireIssue } from "@/shared/kernel/wire";
import { GroupContentRowSchema, LedgerSincePageSchema } from "@/ledger/infrastructure/ledger-wire";

export type PortfolioKnownGroup = { groupId: string; afterSeq: number; digest: string | null };

const PortfolioRootSchema = z.strictObject({ groups: z.custom<unknown[]>(Array.isArray) });

const DIGEST = /^[0-9a-f]{32}$/;

const PortfolioGroupSchema = z.pipe(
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

export type PortfolioGroup = z.output<typeof PortfolioGroupSchema>;

export type PortfolioChange = NonNullable<PortfolioGroup["change"]>;

export type LedgerPortfolio = { groups: PortfolioGroup[]; firstIssue?: WireIssue };

export function decodeLedgerPortfolio(raw: unknown, path: Path = []): ValidationResult<LedgerPortfolio, WireIssue> {
  const root = decodeWire(PortfolioRootSchema, raw, path);
  if (!root.ok) return root;
  const portfolio: LedgerPortfolio = { groups: [] };
  for (const [index, rawGroup] of root.value.groups.entries()) {
    const group = decodeWire(PortfolioGroupSchema, rawGroup, [...path, "groups", index]);
    if (group.ok) portfolio.groups.push(group.value);
    else portfolio.firstIssue ??= group.issue;
  }
  return ok(portfolio);
}
