import type { ValidationResult } from "@/lib/expense-money";
import { fail, ok, type Path } from "@/lib/wire";
import { exactKeys, id, int, isRecord } from "@/lib/ledger/decode-expense";
import { decodeSealedGroupLedgerMetadata, type SealedGroupLedgerMetadata } from "@/lib/ledger/decode-group-overview";
import type { WireIssue } from "@/types/ledger";
import {
  decodeGroupExpenseContents, decodeLedgerSince, type GroupExpenseContentRow, type LedgerSincePage,
} from "./ledger-wire";

export type PortfolioKnownGroup = { groupId: string; afterSeq: number; digest: string | null };

export type PortfolioChange = {
  metadata: SealedGroupLedgerMetadata;
  ledger: LedgerSincePage;
  contents: GroupExpenseContentRow[];
};

export type PortfolioGroup = {
  groupId: string;
  digest: string;
  currentEpoch: number;
  change: PortfolioChange | null;
};

export type LedgerPortfolio = { groups: PortfolioGroup[]; firstIssue?: WireIssue };

const PORTFOLIO_KEYS = ["groups"];
const GROUP_KEYS = ["groupId", "digest", "currentEpoch", "metadata", "ledger", "contents"];
const DIGEST = /^[0-9a-f]{32}$/;

function decodeChange(
  raw: Record<string, unknown>,
  groupId: string,
  path: Path,
): ValidationResult<PortfolioChange | null, WireIssue> {
  if (raw.metadata === null) {
    if (raw.ledger === null && raw.contents === null) return ok(null);
    return fail([...path, "metadata"]);
  }
  if (raw.ledger === null || raw.contents === null) return fail([...path, "metadata"]);
  const metadata = decodeSealedGroupLedgerMetadata(raw.metadata, [...path, "metadata"]);
  if (!metadata.ok) return metadata;
  if (metadata.value.group.id !== groupId) return fail([...path, "metadata", "group", "id"]);
  const ledger = decodeLedgerSince(raw.ledger, [...path, "ledger"]);
  if (!ledger.ok) return ledger;
  const contents = decodeGroupExpenseContents(raw.contents, [...path, "contents"]);
  if (!contents.ok) return contents;
  return ok({ metadata: metadata.value, ledger: ledger.value, contents: contents.value });
}

function decodeGroup(raw: unknown, path: Path): ValidationResult<PortfolioGroup, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, GROUP_KEYS, path);
  if (!keys.ok) return keys;
  const groupId = id(raw.groupId, [...path, "groupId"]);
  if (!groupId.ok) return groupId;
  if (typeof raw.digest !== "string" || !DIGEST.test(raw.digest)) return fail([...path, "digest"]);
  const currentEpoch = int(raw.currentEpoch, [...path, "currentEpoch"]);
  if (!currentEpoch.ok) return currentEpoch;
  if (currentEpoch.value < 1) return fail([...path, "currentEpoch"]);
  const change = decodeChange(raw, groupId.value, path);
  if (!change.ok) return change;
  return ok({
    groupId: groupId.value,
    digest: raw.digest,
    currentEpoch: currentEpoch.value,
    change: change.value,
  });
}

export function decodeLedgerPortfolio(raw: unknown, path: Path = []): ValidationResult<LedgerPortfolio, WireIssue> {
  if (!isRecord(raw)) return fail(path);
  const keys = exactKeys(raw, PORTFOLIO_KEYS, path);
  if (!keys.ok) return keys;
  if (!Array.isArray(raw.groups)) return fail([...path, "groups"]);
  const portfolio: LedgerPortfolio = { groups: [] };
  for (const [index, rawGroup] of raw.groups.entries()) {
    const group = decodeGroup(rawGroup, [...path, "groups", index]);
    // The sync confirms omitted groups separately, including rows that cannot be decoded.
    if (group.ok) portfolio.groups.push(group.value);
    else portfolio.firstIssue ??= group.issue;
  }
  return ok(portfolio);
}
