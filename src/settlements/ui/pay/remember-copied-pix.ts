import type { CopiedPix } from "@/settlements/domain/copied-pix";
import { sealCopiedCents } from "@/settlements/infrastructure/copied-amount";
import { useAppStore } from "@/store/app-store";

export async function rememberCopiedPix(copy: CopiedPix & { cents: number }): Promise<void> {
  const { me, noteCopiedPix } = useAppStore.getState();
  noteCopiedPix(copy);
  if (!me) return;
  const sealedCents = await sealCopiedCents(me.id, copy);
  if (sealedCents !== undefined && useAppStore.getState().copiedPix.includes(copy))
    noteCopiedPix({ ...copy, sealedCents });
}
