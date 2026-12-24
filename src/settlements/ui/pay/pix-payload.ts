import { PixRequestError } from "@/settlements/application/pix-keys";

export type PixPayloadErrorReason = "session" | "denied" | "rate-limited" | "invalid" | "unavailable";

export type PixPayloadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready"; code: string }
  | { status: "missing-key-recipient" }
  | { status: "missing-key-owner" }
  | { status: "error"; reason: PixPayloadErrorReason };

/** Maps a pix sync failure to the payload card the modal should show. */
export function payloadFailureFrom(error: unknown): PixPayloadState {
  if (error instanceof PixRequestError) {
    if (error.status === 400) return { status: "error", reason: "invalid" };
    if (error.status === 401) return { status: "error", reason: "session" };
    if (error.status === 403) return { status: "error", reason: "denied" };
    if (error.status === 429) return { status: "error", reason: "rate-limited" };
    if (error.status === 404) {
      // The route reports the 404 reason only as prose, so match it
      // accent/case-insensitively in one place.
      const ownerMissing = /voce nao tem/i.test(
        error.message.normalize("NFD").replace(/[\u0300-\u036f]/g, ""),
      );
      return ownerMissing
        ? { status: "missing-key-owner" }
        : { status: "missing-key-recipient" };
    }
  }
  return { status: "error", reason: "unavailable" };
}
