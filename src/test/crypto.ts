import { expect } from "vitest";
import { CryptoError, type CryptoErrorCode } from "@/shared/kernel/crypto-error";

export async function expectCryptoError(run: () => Promise<unknown>, code: CryptoErrorCode): Promise<void> {
  const pending = run();
  try {
    await pending;
  } catch (error) {
    if (!(error instanceof CryptoError)) throw error;
    expect(error.code).toBe(code);
    return;
  }
  expect.unreachable(`expected CryptoError ${code}`);
}

export function expectMalformed(run: () => unknown): void {
  try {
    run();
  } catch (error) {
    if (!(error instanceof CryptoError)) throw error;
    expect(error.code).toBe("malformed");
    return;
  }
  expect.unreachable("expected CryptoError malformed");
}
