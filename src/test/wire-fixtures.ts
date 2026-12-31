import type { GroupWire } from "@/groups/domain/group";
import type { SealedGroupLedgerMetadata } from "@/groups/infrastructure/group-metadata-wire";

export function sealedMetadata({
  group,
  ...fields
}: Partial<Omit<SealedGroupLedgerMetadata, "group">> & {
  group: Pick<GroupWire, "id" | "creatorId"> & Partial<GroupWire>;
}): SealedGroupLedgerMetadata {
  return {
    group: {
      kind: "group",
      dmUserA: null,
      dmUserB: null,
      ledgerVersion: 1,
      createdAt: "2026-01-01T00:00:00.000Z",
      ...group,
    },
    dmState: "normal",
    dmCounterparty: null,
    members: [],
    lastEventId: 0,
    unreadCount: 0,
    lastMessage: null,
    lastActivityAt: "2026-01-02T00:00:00.000Z",
    archivedAt: null,
    financialHistorySharedAt: null,
    formerMembers: [],
    profile: { epoch: 1, revision: 1, ct: "\\x0102" },
    ...fields,
  };
}
