import {
  type SealedGroupLedgerMetadata,
  decodeSealedGroupLedgerMetadata,
  type SealedLedgerBootstrap,
  decodeSealedLedgerBootstrap,
} from "@/groups/infrastructure/group-metadata-wire";
import { rpc } from "@/shared/backend/rpc";
import { fail } from "@/shared/kernel/wire";

export function readSealedGroupMetadata(groupId: string): Promise<SealedGroupLedgerMetadata> {
  return rpc("get_group_ledger_metadata", { p_group_id: groupId, p_chat_version: 1 }, (raw) => {
    const metadata = decodeSealedGroupLedgerMetadata(raw);
    return metadata.ok && metadata.value.group.id !== groupId ? fail(["group", "id"]) : metadata;
  });
}

export function readSealedBootstrap(): Promise<SealedLedgerBootstrap> {
  return rpc("bootstrap_ledger", { p_chat_version: 1 }, decodeSealedLedgerBootstrap);
}
