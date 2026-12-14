import { describe, expect, it } from "vitest";
import { wireMutations } from "@/test/wire-mutations";
import { decodeExpenseAppendAck, decodeSettlementAppendAck, decodeSettlementVoidAck } from "./ledger-append-args";

const ID = "22222222-2222-4222-8222-222222222222";
const EXPENSE_ACK = { expenseId: ID, versionNo: 2, ledgerVersion: 7, eventId: null };
const SETTLEMENT_ACK = { settlementId: ID, ledgerVersion: 7, eventId: 9 };
const VOID_ACK = { ledgerVersion: 7, eventId: 9 };

describe("append acknowledgments preserve nullable eventId", () => {
  it("decodes acks with a null or present event id", () => {
    expect(decodeExpenseAppendAck(EXPENSE_ACK)).toEqual({ ok: true, value: EXPENSE_ACK });
    expect(decodeExpenseAppendAck({ ...EXPENSE_ACK, eventId: 9 }).ok).toBe(true);
    expect(decodeSettlementAppendAck(SETTLEMENT_ACK)).toEqual({ ok: true, value: SETTLEMENT_ACK });
    expect(decodeSettlementVoidAck(VOID_ACK)).toEqual({ ok: true, value: VOID_ACK });
  });

  it("rejects extra, missing and fractional fields", () => {
    expect(decodeExpenseAppendAck({ ...EXPENSE_ACK, extra: 1 }).ok).toBe(false);
    expect(decodeSettlementAppendAck({ ...SETTLEMENT_ACK, extra: 1 }).ok).toBe(false);
    expect(decodeSettlementVoidAck({ ledgerVersion: 7 }).ok).toBe(false);
    expect(decodeSettlementVoidAck({ ledgerVersion: 7, eventId: 1.5 }).ok).toBe(false);
  });

  it("accepts only the expense ack mutations the old decoder accepted", () => {
    expect(wireMutations(EXPENSE_ACK).filter((m) => decodeExpenseAppendAck(m.value).ok).map((m) => m.label)).toEqual([
      "expenseId=x", "expenseId=bytea", "expenseId=badBytea",
      "versionNo=0", "versionNo=-1", "versionNo=1", "versionNo=2^31", "versionNo=2^53",
      "ledgerVersion=0", "ledgerVersion=-1", "ledgerVersion=1", "ledgerVersion=2^31", "ledgerVersion=2^53",
      "eventId=null", "eventId=0", "eventId=-1", "eventId=1", "eventId=2^31", "eventId=2^53",
    ]);
  });

  it("accepts only the settlement ack mutations the old decoder accepted", () => {
    expect(wireMutations(SETTLEMENT_ACK).filter((m) => decodeSettlementAppendAck(m.value).ok).map((m) => m.label)).toEqual([
      "settlementId=x", "settlementId=bytea", "settlementId=badBytea",
      "ledgerVersion=0", "ledgerVersion=-1", "ledgerVersion=1", "ledgerVersion=2^31", "ledgerVersion=2^53",
      "eventId=null", "eventId=0", "eventId=-1", "eventId=1", "eventId=2^31", "eventId=2^53",
    ]);
  });

  it("accepts only the settlement void ack mutations the old decoder accepted", () => {
    expect(wireMutations(VOID_ACK).filter((m) => decodeSettlementVoidAck(m.value).ok).map((m) => m.label)).toEqual([
      "ledgerVersion=0", "ledgerVersion=-1", "ledgerVersion=1", "ledgerVersion=2^31", "ledgerVersion=2^53",
      "eventId=null", "eventId=0", "eventId=-1", "eventId=1", "eventId=2^31", "eventId=2^53",
    ]);
  });
});
