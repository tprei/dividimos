import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock compressImage to return the same file (avoid canvas APIs in tests)
vi.mock("@/shared/device/compress-image", async (importOriginal) => ({
  ...(await importOriginal<typeof CompressImageModule>()),
  compressImage: vi.fn((file: File) => Promise.resolve(file)),
}));

import type * as CompressImageModule from "@/shared/device/compress-image";
import { RequestError } from "@/shared/kernel/request-error";
import { scanFailure, scanReceipt, ReceiptTimeoutError, ReceiptInvalidError } from "./scan-receipt";
import type { ScannedReceipt } from "../domain/receipt";

const mockOcrResult: ScannedReceipt = {
  merchant: "Bar do Zeca",
  items: [
    {
      description: "Cerveja Brahma 600ml",
      quantity: 2,
      unitPriceCents: 1200,
      totalCents: 2400,
      splitMode: "shared",
    },
    {
      description: "Porcao Batata Frita",
      quantity: 1,
      unitPriceCents: 2500,
      totalCents: 2500,
    },
  ],
  printedSubtotalCents: 0,
  adjustments: [{ label: "Serviço 10%", kind: "service_fee", amountCents: 490, percentBasisPoints: 1_000 }],
  totalCents: 5390,
};

function createMockFile(name = "receipt.jpg", type = "image/jpeg"): File {
  return new File(["fake-image-data"], name, { type });
}

describe("scanReceipt", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("compresses the image, sends base64 to OCR API, and returns result", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(mockOcrResult), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const file = createMockFile();
    const result = await scanReceipt(file);

    expect(result).toEqual(mockOcrResult);

    expect(fetchSpy).toHaveBeenCalledOnce();
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe("/api/receipt/ocr");
    expect(init?.method).toBe("POST");
    expect(init?.headers).toEqual({ "Content-Type": "application/json" });

    const body = JSON.parse(init?.body as string);
    expect(body.mimeType).toBe("image/jpeg");
    expect(typeof body.image).toBe("string");
    expect(body.image.length).toBeGreaterThan(0);

    fetchSpy.mockRestore();
  });

  it("throws on non-ok response with error message from body", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ error: "Imagem muito grande (max 4MB)" }), {
        status: 413,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const file = createMockFile();
    await expect(scanReceipt(file)).rejects.toThrow("Imagem muito grande (max 4MB)");

    fetchSpy.mockRestore();
  });

  it("never shows a status code when the response body is not JSON", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("Internal Server Error", { status: 500 }));

    const file = createMockFile();
    await expect(scanReceipt(file)).rejects.toThrow("Algo deu errado. Você pode tentar de novo.");

    fetchSpy.mockRestore();
  });

  it("says the connection failed when the request never leaves the phone", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("Failed to fetch"));

    const error = await scanReceipt(createMockFile()).catch((cause: unknown) => cause);

    expect(error).toBeInstanceOf(RequestError);
    expect((error as RequestError).code).toBe("network");
    expect(scanFailure(error).photoIsTheProblem).toBe(false);
    fetchSpy.mockRestore();
  });

  it("points at the photo only when another one would help", () => {
    expect(scanFailure(new ReceiptInvalidError()).photoIsTheProblem).toBe(true);
    expect(scanFailure(new ReceiptTimeoutError())).toEqual({
      message: "A leitura demorou demais. Tente novamente.",
      photoIsTheProblem: false,
    });
  });

  it("throws ReceiptTimeoutError when response has timeout flag", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          error: "Não foi possível processar. Tente novamente ou adicione manualmente.",
          timeout: true,
        }),
        { status: 504, headers: { "Content-Type": "application/json" } },
      ),
    );

    const file = createMockFile();
    const err = await scanReceipt(file).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ReceiptTimeoutError);
    expect((err as ReceiptTimeoutError).timeout).toBe(true);
    expect((err as ReceiptTimeoutError).message).toContain("Tente novamente");

    fetchSpy.mockRestore();
  });

  it("passes compressed file mimeType to API", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(mockOcrResult), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const pngFile = createMockFile("receipt.png", "image/png");
    await scanReceipt(pngFile);

    const body = JSON.parse(fetchSpy.mock.calls[0][1]?.body as string);
    expect(body.mimeType).toBe("image/png");

    fetchSpy.mockRestore();
  });

  it("aborts the OCR request when the caller aborts", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      (_input, init) =>
        new Promise<Response>((_, reject) => {
          // Platform fetch rejects immediately on an already-aborted signal.
          const fail = () => reject(new DOMException("aborted", "AbortError"));
          if (init?.signal?.aborted) fail();
          else init?.signal?.addEventListener("abort", fail);
        }),
    );

    const controller = new AbortController();
    const pending = scanReceipt(createMockFile(), controller.signal);
    const assertion = expect(pending).rejects.toBeInstanceOf(ReceiptTimeoutError);
    controller.abort();
    await assertion;

    expect(fetchSpy.mock.calls[0][1]?.signal?.aborted).toBe(true);
    fetchSpy.mockRestore();
  });

  it("rejects an OCR result with zero items and a positive total (#477 637k: never inferred as single_amount)", async () => {
    const emptyItemsResult: ScannedReceipt = {
      merchant: "Bar do Zeca",
      items: [],
      printedSubtotalCents: 0,
      adjustments: [],
      totalCents: 5390,
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(emptyItemsResult), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const file = createMockFile();
    await expect(scanReceipt(file)).rejects.toBeInstanceOf(ReceiptInvalidError);

    fetchSpy.mockRestore();
  });

  it("rejects an OCR result with zero items and a zero total", async () => {
    const emptyResult: ScannedReceipt = {
      merchant: "Bar do Zeca",
      items: [],
      printedSubtotalCents: 0,
      adjustments: [],
      totalCents: 0,
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(emptyResult), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const file = createMockFile();
    const pending = scanReceipt(file);
    await expect(pending).rejects.toBeInstanceOf(ReceiptInvalidError);
    await expect(pending).rejects.toThrow("Não encontramos itens nessa foto");

    fetchSpy.mockRestore();
  });

  it("accepts a receipt whose printed total disagrees with the item sum", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ ...mockOcrResult, totalCents: 4999 }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const file = createMockFile();
    const result = await scanReceipt(file);
    expect(result.totalCents).toBe(4999);

    fetchSpy.mockRestore();
  });

  it.each([
    ["accepts a discount equal to the items when a fee is left to pay", 4900, true],
    ["rejects a discount one cent above the items", 4901, false],
  ])("%s", async (_, amountCents, accepted) => {
    const receipt: ScannedReceipt = {
      ...mockOcrResult,
      adjustments: [
        { label: "Cupom", kind: "discount", amountCents, percentBasisPoints: 0 },
        { label: "Taxa de entrega", kind: "delivery_fee", amountCents: 699, percentBasisPoints: 0 },
      ],
      totalCents: 699,
    };
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(
        new Response(JSON.stringify(receipt), { status: 200, headers: { "Content-Type": "application/json" } }),
      );

    const pending = scanReceipt(createMockFile());
    if (accepted) await expect(pending).resolves.toEqual(receipt);
    else await expect(pending).rejects.toBeInstanceOf(ReceiptInvalidError);

    fetchSpy.mockRestore();
  });

  it("rejects a receipt whose line arithmetic is broken", async () => {
    const brokenLineResult: ScannedReceipt = {
      merchant: "Bar do Zeca",
      items: [
        {
          description: "X",
          quantity: 2,
          unitPriceCents: 1000,
          totalCents: 2500,
        },
      ],
      printedSubtotalCents: 0,
      adjustments: [],
      totalCents: 2500,
    };
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify(brokenLineResult), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const file = createMockFile();
    await expect(scanReceipt(file)).rejects.toBeInstanceOf(ReceiptInvalidError);

    fetchSpy.mockRestore();
  });
});

describe("ReceiptTimeoutError", () => {
  it("uses default message when none provided", () => {
    const err = new ReceiptTimeoutError();
    expect(err.message).toBe("A leitura demorou demais. Tente novamente.");
  });

  it("accepts custom message", () => {
    const err = new ReceiptTimeoutError("Custom timeout");
    expect(err.message).toBe("Custom timeout");
  });
});

describe("application-owned deadlines", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  /** A proxy that accepts the connection and then never answers. */
  function stalledFetch() {
    return vi.fn(
      (_input: string, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason ?? new DOMException("aborted", "AbortError"));
          });
        }),
    );
  }

  it("times out the OCR call instead of hanging the scan", async () => {
    vi.stubGlobal("fetch", stalledFetch());

    const pending = scanReceipt(createMockFile());
    const assertion = expect(pending).rejects.toBeInstanceOf(ReceiptTimeoutError);
    await vi.advanceTimersByTimeAsync(40_000);
    await assertion;
  });
});
