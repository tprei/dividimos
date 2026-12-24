import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { ReceiptItem } from "@/expenses/server/read-receipt";
import { requestSplitModes } from "./request-claim-modes";

const RECEIPT_ITEMS: ReceiptItem[] = [
  { description: "Cerveja", quantity: 2000, unitPriceCents: 1200, totalCents: 2400, icon: "beer" },
  { description: "Porção de fritas", quantity: 1000, unitPriceCents: 3000, totalCents: 3000 },
];

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

function fetchUntilAborted(_input: string, init: { signal: AbortSignal }): Promise<Response> {
  const { promise, reject } = Promise.withResolvers<Response>();
  init.signal.addEventListener("abort", () => reject(init.signal.reason));
  return promise;
}

describe("requestSplitModes", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("posts the item fields the route validates", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ modes: ["per_unit", "shared"] }));

    await requestSplitModes(RECEIPT_ITEMS);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/receipt/split-modes",
      expect.objectContaining({
        method: "POST",
        body: '{"items":[{"description":"Cerveja","quantityMilliunits":2000,"icon":"beer"},{"description":"Porção de fritas","quantityMilliunits":1000,"icon":null}]}',
      }),
    );
  });

  it("returns the modes from a successful response", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ modes: ["per_unit", "shared"] }));

    await expect(requestSplitModes(RECEIPT_ITEMS)).resolves.toEqual(["per_unit", "shared"]);
  });

  it("rejects when the route answers with an error status", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: "Serviço temporariamente indisponível" }, 503),
    );

    await expect(requestSplitModes(RECEIPT_ITEMS)).rejects.toThrow("Erro 503");
  });

  it("rejects a response with a mode outside the supported values", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ modes: ["cheap"] }));

    await expect(requestSplitModes(RECEIPT_ITEMS)).rejects.toThrow();
  });

  it("rejects a response with fewer modes than items", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ modes: ["per_unit"] }));

    await expect(requestSplitModes(RECEIPT_ITEMS)).rejects.toThrow("Resposta incompleta");
  });
  it("rejects with a TimeoutError once 3000 ms pass without a response", async () => {
    vi.useFakeTimers();
    fetchMock.mockImplementation(fetchUntilAborted);
    let settled = false;
    const outcome = requestSplitModes(RECEIPT_ITEMS)
      .finally(() => {
        settled = true;
      })
      .catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(2999);
    expect(settled).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toMatchObject({ name: "TimeoutError" });
  });

  it("rejects with a TimeoutError when the response body stalls past 3000 ms", async () => {
    vi.useFakeTimers();
    const stalled = new Response(null, { status: 200 });
    vi.spyOn(stalled, "json").mockReturnValue(new Promise(() => undefined));
    fetchMock.mockResolvedValue(stalled);
    const outcome = requestSplitModes(RECEIPT_ITEMS).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(2999);
    const pending = Symbol("pending");
    expect(await Promise.race([outcome, Promise.resolve(pending)])).toBe(pending);

    await vi.advanceTimersByTimeAsync(1);
    expect(await outcome).toMatchObject({ name: "TimeoutError" });
  });

  it("rejects with an AbortError when the caller aborts", async () => {
    fetchMock.mockImplementation(fetchUntilAborted);
    const caller = new AbortController();

    const outcome = requestSplitModes(RECEIPT_ITEMS, caller.signal);
    caller.abort();

    await expect(outcome).rejects.toMatchObject({ name: "AbortError" });
  });
});
