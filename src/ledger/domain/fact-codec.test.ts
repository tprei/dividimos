import { describe, expect, it } from "vitest";

import type { ValidationResult } from "@/shared/kernel/result";
import { wireMutations } from "@/test/wire-mutations";
import {
  encodeMoneyV1,
  decodeMoneyV1,
  encodeContent,
  decodeContent,
  encodeSettlementMoneyV1,
  decodeSettlementMoneyV1,
  encodeSettlementBillV1,
  decodeSettlementBillV1,
} from "./fact-codec";
import type {
  ContentV1,
  ContentV2,
  FactIssue,
  FactPath,
  MoneyV1,
  ParticipantV1,
  SettlementMoneyV1,
} from "@/ledger/domain/facts";

const uid = (n: number): string => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const gid = (n: number): string => `10000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const rid = (n: number): string => `20000000-0000-0000-0000-${String(n).padStart(12, "0")}`;

function user(n: number): ParticipantV1 {
  return { kind: "user", userId: uid(n) };
}

function guest(n: number, displayName = "Ana"): ParticipantV1 {
  return { kind: "guest", guestId: gid(n), displayName };
}

function baseMoney(): MoneyV1 {
  return {
    v: 1,
    expenseType: "itemized",
    totalCents: 100,
    participants: [user(1), user(2), guest(1)],
    shares: [40, 40, 20],
    payers: [{ participantIndex: 0, amountCents: 100 }],
    assignmentRoomId: null,
  };
}

function baseContent(): ContentV1 {
  return {
    v: 1,
    title: "Churrasco de sábado",
    merchantName: "Açogueira do Zé",
    occurredOn: "2026-11-01",
    serviceFeeBasisPoints: 500,
    fixedFeeCents: 0,
    items: [
      {
        description: "Picanha",
        quantityMilliunits: 2000,
        unitPriceCents: 5000,
        totalPriceCents: 10000,
        icon: "beef",
      },
    ],
    itemAssignments: [{ itemIndex: 0, participantIndex: 0, amountCents: 10000 }],
    splitMethod: "fixed",
  };
}

function baseSettlementMoney(): SettlementMoneyV1 {
  return { v: 1, amountCents: 5000, allowOverpay: false };
}

function invalidFactAt(path: FactPath): { ok: false; issue: FactIssue } {
  return { ok: false, issue: { code: "invalid_fact", path } };
}

function mutated<T>(encode: (value: T) => string, base: T, mutate: (raw: Record<string, unknown>) => void): string {
  const raw = JSON.parse(encode(base)) as Record<string, unknown>;
  mutate(raw);
  return JSON.stringify(raw);
}

describe("encode/decode roundtrip", () => {
  function decodedValue<T, E>(result: ValidationResult<T, E>): T {
    if (!result.ok) throw new Error(`decode failed at ${JSON.stringify("issue" in result ? result.issue : result)}`);
    return result.value;
  }

  it("roundtrips canonical money", () => {
    const money = baseMoney();
    const json = encodeMoneyV1(money);
    const decoded = decodeMoneyV1(json);
    expect(decoded).toEqual({ ok: true, value: money });
    expect(encodeMoneyV1(decodedValue(decoded))).toBe(json);
  });

  it("roundtrips canonical content", () => {
    const content = baseContent();
    const json = encodeContent(content);
    const decoded = decodeContent(json);
    expect(decoded).toEqual({ ok: true, value: content });
    expect(encodeContent(decodedValue(decoded))).toBe(json);
  });

  it("roundtrips canonical settlement money", () => {
    const money = baseSettlementMoney();
    const json = encodeSettlementMoneyV1(money);
    const decoded = decodeSettlementMoneyV1(json);
    expect(decoded).toEqual({ ok: true, value: money });
    expect(encodeSettlementMoneyV1(decodedValue(decoded))).toBe(json);
  });

  it("keeps guest display names untrimmed but validates trimmed length", () => {
    const money: MoneyV1 = {
      ...baseMoney(),
      participants: [user(1), guest(1, "  Ana  ")],
      shares: [60, 40],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    };
    const decoded = decodeMoneyV1(encodeMoneyV1(money));
    expect(decoded).toEqual({ ok: true, value: money });
    const blank: MoneyV1 = {
      ...baseMoney(),
      participants: [user(1), guest(1, "   ")],
      shares: [60, 40],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    };
    expect(decodeMoneyV1(encodeMoneyV1(blank)).ok).toBe(false);
  });
});

describe("decodeMoneyV1 rejects", () => {
  const moneyJson = (mutate: (raw: Record<string, unknown>) => void): string =>
    mutated(encodeMoneyV1, baseMoney(), mutate);

  it("malformed JSON", () => {
    expect(decodeMoneyV1("{nope").ok).toBe(false);
    expect(decodeMoneyV1("42").ok).toBe(false);
    expect(decodeMoneyV1("null").ok).toBe(false);
  });

  it("extra keys at any level", () => {
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.refundCents = 1;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          (raw.participants as Record<string, unknown>[])[0].handle = "@a";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          (raw.payers as Record<string, unknown>[])[0].note = "x";
        }),
      ).ok,
    ).toBe(false);
  });

  it("wrong schema version", () => {
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.v = 2;
        }),
      ).ok,
    ).toBe(false);
  });

  it("floats anywhere", () => {
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.totalCents = 100.5;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          (raw.shares as number[])[0] = 40.5;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.totalCents = Number.NaN;
        }),
      ).ok,
    ).toBe(false);
  });

  it("out-of-range totals, shares, participants, names", () => {
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.totalCents = 0;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.totalCents = 100_000_000;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          (raw.shares as number[])[0] = -1;
          (raw.shares as number[])[1] = 41;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          (raw.shares as number[])[0] = 100_000_000;
          (raw.shares as number[])[1] = -99_999_900;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.participants = [];
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.participants = Array.from({ length: 51 }, (_, i) => ({
            kind: "user",
            userId: uid(i + 1),
          }));
          raw.shares = Array.from({ length: 51 }, () => 1);
          raw.totalCents = 51;
          raw.payers = [{ participantIndex: 0, amountCents: 51 }];
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          (raw.participants as Record<string, unknown>[])[2].displayName = "a".repeat(81);
        }),
      ).ok,
    ).toBe(false);
  });

  it("non-canonical UUIDs", () => {
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          (raw.participants as Record<string, unknown>[])[0].userId = "AAAAAAAA-BBBB-CCCC-DDDD-EEEEEEEEEEEE";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          (raw.participants as Record<string, unknown>[])[2].guestId = "not-a-uuid";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.assignmentRoomId = "2000000A-0000-0000-0000-000000000001";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.assignmentRoomId = rid(1);
          raw.expenseType = "single_amount";
        }),
      ),
    ).toEqual(invalidFactAt(["assignmentRoomId"]));
  });

  it("rejects a guest id equal to a user id", () => {
    const money: MoneyV1 = {
      ...baseMoney(),
      participants: [user(1), { kind: "guest", guestId: uid(1), displayName: "Ana" }],
      shares: [60, 40],
      payers: [{ participantIndex: 0, amountCents: 100 }],
    };
    expect(decodeMoneyV1(encodeMoneyV1(money))).toEqual(invalidFactAt(["participants", 1, "guestId"]));
  });

  it("share and payer sum mismatches, guest payers, duplicate payers", () => {
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.shares = [50, 40, 20];
        }),
      ),
    ).toEqual(invalidFactAt(["shares"]));
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.payers = [{ participantIndex: 0, amountCents: 99 }];
        }),
      ),
    ).toEqual(invalidFactAt(["payers"]));
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.payers = [{ participantIndex: 2, amountCents: 100 }];
        }),
      ),
    ).toEqual(invalidFactAt(["payers", 0, "participantIndex"]));
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.payers = [
            { participantIndex: 0, amountCents: 60 },
            { participantIndex: 0, amountCents: 40 },
          ];
        }),
      ),
    ).toEqual(invalidFactAt(["payers", 1, "participantIndex"]));
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.payers = [{ participantIndex: 0, amountCents: 0 }];
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.payers = [{ participantIndex: 9, amountCents: 100 }];
        }),
      ),
    ).toEqual(invalidFactAt(["payers", 0, "participantIndex"]));
  });

  it("rejects missing or null keys", () => {
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          delete raw.payers;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          delete raw.assignmentRoomId;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeMoneyV1(
        moneyJson((raw) => {
          raw.assignmentRoomId = undefined;
        }),
      ).ok,
    ).toBe(false);
  });

  it("encodes the canonical key order", () => {
    expect(encodeMoneyV1(baseMoney())).toBe(
      JSON.stringify({
        v: 1,
        expenseType: "itemized",
        totalCents: 100,
        participants: baseMoney().participants,
        shares: [40, 40, 20],
        payers: [{ participantIndex: 0, amountCents: 100 }],
        assignmentRoomId: null,
      }),
    );
    expect(encodeSettlementMoneyV1({ v: 1, amountCents: 250, allowOverpay: true })).toBe(
      '{"v":1,"amountCents":250,"allowOverpay":true}',
    );
  });
});

describe("settlement bill codec", () => {
  const json = '{"v":1,"expenseId":"10000000-0000-0000-0000-000000000002"}';

  it("encodes and decodes the canonical text", () => {
    const bill = { v: 1 as const, expenseId: "10000000-0000-0000-0000-000000000002" };
    expect(encodeSettlementBillV1(bill)).toBe(json);
    expect(decodeSettlementBillV1(json)).toEqual({ ok: true, value: bill });
  });

  it.each([
    ["an extra key", '{"v":1,"expenseId":"10000000-0000-0000-0000-000000000002","note":1}'],
    ["another version", '{"v":2,"expenseId":"10000000-0000-0000-0000-000000000002"}'],
    ["an id that is not a uuid", '{"v":1,"expenseId":"x"}'],
    ["a space", '{ "v":1,"expenseId":"10000000-0000-0000-0000-000000000002"}'],
    ["another key order", '{"expenseId":"10000000-0000-0000-0000-000000000002","v":1}'],
  ])("rejects %s", (_name, text) => {
    expect(decodeSettlementBillV1(text).ok).toBe(false);
  });
});

describe("content versions", () => {
  const discounted: ContentV2 = { ...baseContent(), v: 2, discountCents: 2500 };
  const withoutDiscountJson =
    '{"v":1,"title":"Churrasco de sábado","merchantName":"Açogueira do Zé","occurredOn":"2026-11-01",' +
    '"serviceFeeBasisPoints":500,"fixedFeeCents":0,"items":[{"description":"Picanha","quantityMilliunits":2000,' +
    '"unitPriceCents":5000,"totalPriceCents":10000,"icon":"beef"}],' +
    '"itemAssignments":[{"itemIndex":0,"participantIndex":0,"amountCents":10000}],"splitMethod":"fixed"}';
  const discountedJson =
    '{"v":2,"title":"Churrasco de sábado","merchantName":"Açogueira do Zé","occurredOn":"2026-11-01",' +
    '"serviceFeeBasisPoints":500,"fixedFeeCents":0,"discountCents":2500,' +
    '"items":[{"description":"Picanha","quantityMilliunits":2000,' +
    '"unitPriceCents":5000,"totalPriceCents":10000,"icon":"beef"}],' +
    '"itemAssignments":[{"itemIndex":0,"participantIndex":0,"amountCents":10000}],"splitMethod":"fixed"}';
  const discountedWith = (mutate: (raw: Record<string, unknown>) => void): string =>
    mutated(encodeContent, discounted, mutate);

  it("writes a bill without a discount exactly as before", () => {
    expect(encodeContent(baseContent())).toBe(withoutDiscountJson);
    expect(decodeContent(withoutDiscountJson)).toEqual({ ok: true, value: baseContent() });
  });

  it("writes the discount right after the fixed fees", () => {
    expect(encodeContent(discounted)).toBe(discountedJson);
    expect(decodeContent(discountedJson)).toEqual({ ok: true, value: discounted });
  });

  it.each([
    ["a zero discount", 0],
    ["a negative discount", -1],
    ["a fractional discount", 2500.5],
    ["a discount written as text", "2500"],
    ["a discount one cent above the items", 10_001],
  ])("rejects %s", (_name, discountCents) => {
    expect(
      decodeContent(
        discountedWith((raw) => {
          raw.discountCents = discountCents;
        }),
      ),
    ).toEqual(invalidFactAt(["discountCents"]));
  });

  it("accepts a discount that covers every item", () => {
    expect(
      decodeContent(
        discountedWith((raw) => {
          raw.discountCents = 10_000;
        }),
      ).ok,
    ).toBe(true);
  });

  it("rejects a discount on a bill without items", () => {
    expect(
      decodeContent(
        discountedWith((raw) => {
          raw.items = [];
          raw.itemAssignments = null;
        }),
      ).ok,
    ).toBe(false);
  });

  it("rejects an unknown key, a missing discount and another key order", () => {
    expect(
      decodeContent(
        discountedWith((raw) => {
          raw.extra = 1;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        discountedWith((raw) => {
          delete raw.discountCents;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        discountedWith((raw) => {
          const { discountCents } = raw;
          delete raw.discountCents;
          raw.discountCents = discountCents;
        }),
      ).ok,
    ).toBe(false);
  });

  it("rejects a discount in the first version and a version it does not know", () => {
    expect(
      decodeContent(
        discountedWith((raw) => {
          raw.v = 1;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        discountedWith((raw) => {
          raw.v = 3;
        }),
      ).ok,
    ).toBe(false);
  });
});

describe("decodeContent", () => {
  const contentJson = (mutate: (raw: Record<string, unknown>) => void): string =>
    mutated(encodeContent, baseContent(), mutate);

  it("rejects extra keys, bad calendar days, bad icons, blank descriptions", () => {
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.extra = 1;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.occurredOn = "2026-02-30";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.occurredOn = "2026-13-01";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        contentJson((raw) => {
          (raw.items as Record<string, unknown>[])[0].icon = "Beef";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        contentJson((raw) => {
          (raw.items as Record<string, unknown>[])[0].description = "  ";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.title = "a".repeat(161);
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.merchantName = "m".repeat(161);
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.serviceFeeBasisPoints = 10_001;
        }),
      ).ok,
    ).toBe(false);
  });

  it("rejects a blank merchant name", () => {
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.merchantName = "   ";
        }),
      ).ok,
    ).toBe(false);
  });

  it("rejects line totals that do not match floor((q*u+500)/1000)", () => {
    expect(
      decodeContent(
        contentJson((raw) => {
          (raw.items as Record<string, unknown>[])[0].totalPriceCents = 10001;
        }),
      ),
    ).toEqual(invalidFactAt(["items", 0, "totalPriceCents"]));
  });

  it("rejects more than 100 items and more than 5000 assignments", () => {
    const manyItems = Array.from({ length: 101 }, () => ({
      description: "x",
      quantityMilliunits: 1000,
      unitPriceCents: 1,
      totalPriceCents: 1,
      icon: null,
    }));
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.items = manyItems;
        }),
      ).ok,
    ).toBe(false);

    const items = Array.from({ length: 100 }, () => ({
      description: "x",
      quantityMilliunits: 1000,
      unitPriceCents: 1,
      totalPriceCents: 1,
      icon: null,
    }));
    const assignments = Array.from({ length: 5001 }, (_, i) => ({
      itemIndex: i % 100,
      participantIndex: Math.floor(i / 100),
      amountCents: 1,
    }));
    const bloated = contentJson((raw) => {
      raw.items = items;
      raw.itemAssignments = assignments;
    });
    expect(decodeContent(bloated).ok).toBe(false);
  });

  it("rejects assignments with out-of-range indexes or duplicate pairs", () => {
    expect(
      decodeContent(
        contentJson((raw) => {
          (raw.itemAssignments as Record<string, unknown>[])[0].itemIndex = 1;
        }),
      ),
    ).toEqual(invalidFactAt(["itemAssignments", 0, "itemIndex"]));
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.itemAssignments = [
            { itemIndex: 0, participantIndex: 0, amountCents: 5000 },
            { itemIndex: 0, participantIndex: 0, amountCents: 5000 },
          ];
        }),
      ),
    ).toEqual(invalidFactAt(["itemAssignments", 1, "itemIndex"]));
    expect(
      decodeContent(
        contentJson((raw) => {
          raw.itemAssignments = [
            { itemIndex: 0, participantIndex: 0, amountCents: 10000 },
            { itemIndex: 0, participantIndex: 1, amountCents: 0 },
          ];
        }),
      ).ok,
    ).toBe(true);
  });

  it("accepts zero-cent assignment rows", () => {
    const split: ContentV1 = {
      ...baseContent(),
      items: [{ description: "Item", quantityMilliunits: 1000, unitPriceCents: 1, totalPriceCents: 1, icon: null }],
      itemAssignments: [
        { itemIndex: 0, participantIndex: 0, amountCents: 1 },
        { itemIndex: 0, participantIndex: 1, amountCents: 0 },
      ],
    };
    const json = encodeContent(split);
    expect(decodeContent(json)).toEqual({ ok: true, value: split });
  });
});

describe("decodeSettlementMoneyV1 rejects", () => {
  const settlementJson = (mutate: (raw: Record<string, unknown>) => void): string =>
    mutated(encodeSettlementMoneyV1, baseSettlementMoney(), mutate);

  it("extra keys, floats, zero and oversized amounts, non-boolean flag", () => {
    expect(
      decodeSettlementMoneyV1(
        settlementJson((raw) => {
          raw.note = "x";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeSettlementMoneyV1(
        settlementJson((raw) => {
          raw.amountCents = 10.5;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeSettlementMoneyV1(
        settlementJson((raw) => {
          raw.amountCents = 0;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeSettlementMoneyV1(
        settlementJson((raw) => {
          raw.amountCents = 100_000_000;
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeSettlementMoneyV1(
        settlementJson((raw) => {
          raw.allowOverpay = "false";
        }),
      ).ok,
    ).toBe(false);
    expect(
      decodeSettlementMoneyV1(
        settlementJson((raw) => {
          raw.v = 2;
        }),
      ).ok,
    ).toBe(false);
  });
});

describe("accepted single-key wire mutations", () => {
  it("money accepts exactly these mutations", () => {
    expect(
      wireMutations(baseMoney())
        .filter((m) => decodeMoneyV1(JSON.stringify(m.value)).ok)
        .map((m) => m.label),
    ).toEqual(["v=1", "assignmentRoomId=null", "assignmentRoomId=NaN"]);
  });

  it("content accepts exactly these mutations", () => {
    expect(
      wireMutations(baseContent())
        .filter((m) => decodeContent(JSON.stringify(m.value)).ok)
        .map((m) => m.label),
    ).toEqual([
      "v=1",
      "title=x",
      "title=bytea",
      "title=badBytea",
      "merchantName=null",
      "merchantName=NaN",
      "merchantName=x",
      "merchantName=bytea",
      "merchantName=badBytea",
      "serviceFeeBasisPoints=0",
      "serviceFeeBasisPoints=1",
      "fixedFeeCents=0",
      "fixedFeeCents=1",
      "itemAssignments=null",
      "itemAssignments=NaN",
      "itemAssignments=array",
      "splitMethod=null",
      "splitMethod=NaN",
    ]);
  });

  it("settlement money accepts exactly these mutations", () => {
    expect(
      wireMutations(baseSettlementMoney())
        .filter((m) => decodeSettlementMoneyV1(JSON.stringify(m.value)).ok)
        .map((m) => m.label),
    ).toEqual(["v=1", "amountCents=1", "allowOverpay=true"]);
  });
});
