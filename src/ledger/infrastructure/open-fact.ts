import { openExpenseMoney, openSettlement, verifySettlementVoid } from "@/ledger/infrastructure/fact-envelope";
import type { DecryptedFact } from "@/ledger/domain/facts";
import type { CachedFact } from "./ledger-cache";

export type AuthorKeyRef = { authorId: string; authorGeneration: number };
export type LedgerFactKeys = {
  epochKey(groupId: string, epoch: number): Promise<CryptoKey | null>;
  authorKey(userId: string, generation: number): Uint8Array | null;
};

export function factSeq(fact: CachedFact): number {
  return fact.kind === "membership" || fact.kind === "guest_claim" ? fact.seq : fact.envelope.seq;
}

export function factAuthor(fact: CachedFact): AuthorKeyRef | null {
  return fact.kind === "membership" || fact.kind === "guest_claim" ? null : fact.envelope;
}

export async function openLedgerFact(fact: CachedFact, keys: LedgerFactKeys): Promise<DecryptedFact | null> {
  if (fact.kind === "membership" || fact.kind === "guest_claim") return fact;
  const { envelope } = fact;
  const author = keys.authorKey(envelope.authorId, envelope.authorGeneration);
  if (author === null) return null;
  if (fact.kind === "settlement_void") {
    const signatureValid = await verifySettlementVoid(fact.envelope, author);
    const { seq, groupId, settlementId, authorId, authorGeneration, createdAt } = fact.envelope;
    return {
      kind: "settlement_void",
      seq,
      groupId,
      settlementId,
      authorId,
      authorGeneration,
      signatureValid,
      createdAt,
    };
  }
  const key = await keys.epochKey(fact.envelope.groupId, fact.envelope.epoch);
  if (key === null) return null;
  return fact.kind === "expense_version"
    ? openExpenseMoney(fact.envelope, key, author)
    : openSettlement(fact.envelope, key, author);
}
