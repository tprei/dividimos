import { aeadOpen, aeadSeal } from "@/keys/infrastructure/encryption";
import { deviceKey, runExclusive } from "@/keys/infrastructure/key-database";
import type { CopiedPix } from "@/settlements/domain/copied-pix";
import { encodeFields, fromBase64Url, toBase64Url } from "@/shared/kernel/bytes";

function amountAad(copy: CopiedPix): Uint8Array {
  return encodeFields("copied-pix-amount", [copy.groupId, copy.counterpartyId, copy.copiedAt]);
}

export async function sealCopiedCents(
  ownerId: string,
  copy: CopiedPix & { cents: number },
): Promise<string | undefined> {
  try {
    return await runExclusive(ownerId, async () =>
      toBase64Url(
        await aeadSeal(await deviceKey(ownerId), new TextEncoder().encode(String(copy.cents)), amountAad(copy)),
      ),
    );
  } catch (error) {
    console.error("[copied-pix] could not keep the amount on this device:", error);
    return undefined;
  }
}

export async function openCopiedCents(
  ownerId: string,
  copy: CopiedPix & { sealedCents: string },
): Promise<number | undefined> {
  try {
    const plain = await runExclusive(ownerId, async () =>
      aeadOpen(await deviceKey(ownerId), fromBase64Url(copy.sealedCents), amountAad(copy)),
    );
    const cents = Number(new TextDecoder().decode(plain));
    return Number.isSafeInteger(cents) && cents > 0 ? cents : undefined;
  } catch (error) {
    console.error("[copied-pix] could not read the amount kept on this device:", error);
    return undefined;
  }
}
