import { CryptoError } from "@/shared/kernel/crypto-error";
import { openExpenseContent, verifyExpenseChain, type ExpenseEnvelope } from "@/ledger/infrastructure/fact-envelope";
import { applyFacts, emptyGroupLedgerState, type GroupLedgerState } from "@/ledger/domain/fold";
import type { DecryptedFact } from "@/ledger/domain/facts";
import { RequestError } from "@/shared/kernel/request-error";
import { factAuthor, openLedgerFact, factSeq, type LedgerFactKeys } from "@/ledger/infrastructure/open-fact";
import type { ExpenseHistory } from "@/ledger/application/load-ledger";
import {
  FACT_VERSION,
  decodeExpenseHistory,
  decodeLedgerSince,
  toCachedFacts,
  toExpenseEnvelope,
} from "@/ledger/infrastructure/ledger-wire";
import { actorRpcValue, type ActorSession } from "./e2ee-actor-rpc";

type ReaderKeys = {
  sync(): Promise<void>;
  current(groupId: string): { epoch: number; key: CryptoKey };
  epochKey: LedgerFactKeys["epochKey"];
  resolveAuthors(userIds: readonly string[]): Promise<LedgerFactKeys["authorKey"]>;
};

export function createActorReader({ client }: ActorSession, ring: ReaderKeys) {
  const groups = new Map<string, GroupLedgerState>();
  const blocked = new Set<string>();
  const envelopes = new Map<string, Map<string, Map<number, ExpenseEnvelope>>>();
  const running = new Map<string, Promise<GroupLedgerState>>();

  async function read(groupId: string, throughSeq?: number): Promise<GroupLedgerState> {
    let state = groups.get(groupId) ?? emptyGroupLedgerState(groupId);
    for (;;) {
      const page = actorRpcValue(
        await client.rpc("get_ledger_since", {
          p_group_id: groupId,
          p_after_seq: state.lastSeq,
          p_limit: 500,
          p_fact_version: FACT_VERSION,
        }),
        decodeLedgerSince,
      );
      await ring.sync();
      ring.current(groupId);
      const facts = await toCachedFacts(page.facts);
      const authorKey = await ring.resolveAuthors(facts.flatMap((fact) => factAuthor(fact)?.authorId ?? []));
      const opened: DecryptedFact[] = [];
      let locked = false;
      let lastSeq = state.lastSeq;
      for (const fact of facts) {
        if (throughSeq !== undefined && lastSeq >= throughSeq) break;
        const seq = factSeq(fact);
        const scope = "envelope" in fact ? fact.envelope.groupId : fact.groupId;
        if (seq <= lastSeq || scope !== groupId) throw new RequestError("invalid_wire");
        const decrypted = await openLedgerFact(fact, { authorKey, epochKey: ring.epochKey });
        if (decrypted === null) {
          locked = true;
          break;
        }
        if (fact.kind === "expense_version") {
          const group = envelopes.get(groupId) ?? new Map<string, Map<number, ExpenseEnvelope>>();
          const versions = group.get(fact.envelope.expenseId) ?? new Map<number, ExpenseEnvelope>();
          versions.set(fact.envelope.versionNo, fact.envelope);
          group.set(fact.envelope.expenseId, versions);
          envelopes.set(groupId, group);
        }
        opened.push(decrypted);
        lastSeq = seq;
      }
      state = applyFacts(state, opened);
      groups.set(groupId, state);
      if (locked) throw new RequestError("group_locked", { cause: lastSeq });
      if (!page.hasMore) {
        if (throughSeq !== undefined && state.lastSeq < throughSeq) throw new RequestError("invalid_wire");
        return state;
      }
      if (throughSeq !== undefined && state.lastSeq >= throughSeq) return state;
      if (opened.length === 0) throw new RequestError("invalid_wire");
    }
  }

  async function sync(groupId: string, throughSeq?: number): Promise<GroupLedgerState> {
    const prior = running.get(groupId);
    if (prior) {
      const state = await prior;
      if (throughSeq !== undefined && state.lastSeq >= throughSeq) return state;
      return sync(groupId, throughSeq);
    }
    blocked.add(groupId);
    const next = read(groupId, throughSeq)
      .then(
        (state) => {
          blocked.delete(groupId);
          return state;
        },
        (error: unknown) => {
          if (error instanceof RequestError && error.code === "not_a_member") {
            groups.delete(groupId);
            envelopes.delete(groupId);
          }
          throw error;
        },
      )
      .finally(() => running.delete(groupId));
    running.set(groupId, next);
    return next;
  }

  async function history(expenseId: string): Promise<ExpenseHistory> {
    const rows = actorRpcValue(
      await client.rpc("get_expense_history", { p_expense_id: expenseId }),
      decodeExpenseHistory,
    );
    const groupId = rows[0]?.groupId;
    if (groupId === undefined || rows.some((row) => row.groupId !== groupId || row.expenseId !== expenseId)) {
      throw new RequestError("invalid_wire");
    }
    await ring.sync();
    const authorKey = await ring.resolveAuthors(rows.map((row) => row.authorId));
    const sorted = rows.sort((a, b) => a.versionNo - b.versionNo);
    const history: ExpenseHistory = { versions: [], contents: new Map(), contentHashes: new Map(), chainValid: false };
    const chain = await Promise.all(sorted.map(toExpenseEnvelope));
    for (const [index, envelope] of chain.entries()) {
      const version = await openLedgerFact(
        { kind: "expense_version", envelope },
        { authorKey, epochKey: ring.epochKey },
      );
      if (!version) throw new RequestError("group_locked");
      if (version.kind !== "expense_version") throw new RequestError("invalid_wire");
      history.versions.push(version);
      history.contentHashes.set(version.versionNo, envelope.contentHash);
      if (version.signatureValid) {
        const key = await ring.epochKey(groupId, envelope.epoch);
        if (!key) throw new RequestError("group_locked");
        try {
          history.contents.set(version.versionNo, await openExpenseContent(envelope, sorted[index].contentCt, key));
        } catch (error) {
          if (!(error instanceof CryptoError)) throw error;
        }
      }
    }
    history.chainValid = await verifyExpenseChain(chain);
    return history;
  }

  return {
    sync,
    history,
    envelope: (groupId: string, expenseId: string) => envelopes.get(groupId)?.get(expenseId),
    state(groupId: string) {
      const state = groups.get(groupId);
      if (blocked.has(groupId) || !state) throw new RequestError("group_locked");
      ring.current(groupId);
      return state;
    },
  };
}
