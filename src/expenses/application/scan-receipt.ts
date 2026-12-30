import { compressImage, ImagePolicyError } from "@/shared/device/compress-image";
import { decodeReceiptExpenseResult } from "@/expenses/domain/captured-receipt";
import { RequestError, requestErrorMessage } from "@/shared/kernel/request-error";
import { computeServiceFeeCents } from "@/shared/kernel/service-fee";
import type { ScannedReceipt } from "../domain/receipt";
import { receiptCharges } from "../domain/receipt-charges";

/**
 * Application-owned deadlines. A server-side timeout does not cover a proxy
 * that accepts the connection and then stalls, which would wedge the scan
 * flow with no way out.
 */
const OCR_DEADLINE_MS = 35_000;

/** What the short side of a 3:4 photo gets at the default size, so those photos are sent as they always were. */
const READABLE_SIDE_PX = 768;

/**
 * Fetches with our own deadline, honouring a caller's signal too. The timer
 * and listener are always released, so an abandoned scan leaves nothing armed.
 */
export async function fetchWithDeadline(
  input: string,
  init: RequestInit,
  deadlineMs: number,
  caller?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort(caller?.reason);
  const timer = setTimeout(() => controller.abort(new DOMException("deadline", "TimeoutError")), deadlineMs);

  if (caller?.aborted) onCallerAbort();
  else caller?.addEventListener("abort", onCallerAbort, { once: true });

  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    caller?.removeEventListener("abort", onCallerAbort);
  }
}

/** Did this failure come from an abort (ours or the caller's)? */
function isAbort(error: unknown): boolean {
  return (
    error instanceof DOMException &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

export class ReceiptTimeoutError extends Error {
  readonly timeout = true as const;
  constructor(
    message = "A leitura demorou demais. Tente novamente.",
  ) {
    super(message);
    this.name = "ReceiptTimeoutError";
  }
}

/**
 * The amounts on the receipt do not add up: a missing total, a line that does
 * not match its price, a fee that does not close. The receipt cannot be
 * trusted, so the review screen never opens on it.
 */
export class ReceiptInvalidError extends Error {
  constructor(
    message = "Os valores não fecharam. Tente uma foto com a nota inteira e nítida.",
  ) {
    super(message);
    this.name = "ReceiptInvalidError";
  }
}

const EMPTY_RECEIPT_MESSAGE =
  "Não encontramos itens nessa foto. Tente uma com a nota inteira e nítida.";

export interface ScanFailure {
  message: string;
  photoIsTheProblem: boolean;
}

export function scanFailure(error: unknown): ScanFailure {
  return {
    message: error instanceof Error ? error.message : requestErrorMessage(error),
    photoIsTheProblem: error instanceof ReceiptInvalidError || error instanceof ImagePolicyError,
  };
}

/**
 * Validate the OCR candidate against the same money contract the wizard
 * saves with. The grand total is derived from the items, fees and discounts, never
 * from the printed receipt total: the review screen recomputes it from the
 * items and shows the printed total only as a reference the user can check.
 */
function assertReconciledReceipt(result: ScannedReceipt): ScannedReceipt {
  if (result.items.length === 0) {
    throw new ReceiptInvalidError(EMPTY_RECEIPT_MESSAGE);
  }
  const subtotalCents = result.items.reduce((sum, item) => sum + item.totalCents, 0);
  const { serviceFeeBasisPoints, fixedFeesCents, discountCents } = receiptCharges(result.adjustments);
  const serviceFee = computeServiceFeeCents(subtotalCents, serviceFeeBasisPoints);
  if (!serviceFee.ok) {
    throw new ReceiptInvalidError();
  }
  const decoded = decodeReceiptExpenseResult({
    merchantName: result.merchant,
    expenseType: "itemized",
    totalAmountCents: subtotalCents + serviceFee.value + fixedFeesCents - discountCents,
    serviceFeeBasisPoints,
    fixedFeesCents,
    discountCents,
    items: result.items.map((item) => ({
      description: item.description,
      quantity: item.quantity,
      unitPriceCents: item.unitPriceCents,
      totalCents: item.totalCents,
    })),
  });
  if (!decoded.ok) {
    throw new ReceiptInvalidError();
  }
  return result;
}

/**

 * Compress an image file and send it to the OCR API route.
 * Returns the parsed receipt result on success. An optional `signal` lets the
 * caller abort the upload when the scan attempt is invalidated.
 */
export async function scanReceipt(
  file: File,
  signal?: AbortSignal,
): Promise<ScannedReceipt> {
  const compressed = await compressImage(file, { readableSide: READABLE_SIDE_PX });
  const buffer = await compressed.arrayBuffer();
  const base64 = btoa(
    new Uint8Array(buffer).reduce(
      (data, byte) => data + String.fromCharCode(byte),
      "",
    ),
  );

  let res: Response;
  try {
    res = await fetchWithDeadline(
      "/api/receipt/ocr",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ image: base64, mimeType: compressed.type }),
      },
      OCR_DEADLINE_MS,
      signal,
    );
  } catch (error) {
    if (isAbort(error)) throw new ReceiptTimeoutError();
    throw new RequestError("network", { cause: error });
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    if (body.timeout) {
      throw new ReceiptTimeoutError(body.error);
    }
    throw new RequestError("unknown", { message: body.error });
  }

  const result = (await res.json()) as ScannedReceipt;
  return assertReconciledReceipt(result);
}
