"use client";

import { useRouter } from "next/navigation";
import { useCallback, useRef, useState } from "react";
import type { ReceiptOcrResult } from "@/expenses/server/read-receipt";
import { createAssignmentRoom } from "@/rooms/application/sealed-room-actions";
import { ledgerErrorMessage } from "@/shared/kernel/request-error";
import type { AssignmentItemSplitMode } from "@/expenses/domain/claim-mode";

interface AssignmentRoomHost {
  id: string;
  name: string;
}

interface UseAssignmentRoomEntryInput {
  host: AssignmentRoomHost | null;
  groupId: string | null;
}

export function useAssignmentRoomEntry({
  host,
  groupId,
}: UseAssignmentRoomEntryInput) {
  const router = useRouter();
  const pendingRef = useRef(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const shareReceipt = useCallback(
    async (
      result: ReceiptOcrResult,
      occurredOn: string,
      splitModes: readonly AssignmentItemSplitMode[],
    ) => {
      if (!host || pendingRef.current) return;
      pendingRef.current = true;
      setPending(true);
      setError(null);
      const title = result.merchant?.trim() || "Conta compartilhada";
      try {
        const view = await createAssignmentRoom({
          groupTarget: groupId
            ? { kind: "existing", groupId }
            : { kind: "new", name: title },
          header: {
            title,
            occurredOn,
            serviceFeeBasisPoints: result.serviceFeeBasisPoints,
            fixedFeeCents: result.fixedFeesCents,
          },
          items: result.items.map((item, index) => ({
            description: item.description,
            quantityMilliunits: item.quantity,
            unitPriceCents: item.unitPriceCents,
            totalPriceCents: item.totalCents,
            icon: item.icon,
            splitMode: splitModes[index],
          })),
          participants: [
            {
              id: crypto.randomUUID(),
              displayName: host.name,
              userId: host.id,
            },
          ],
        });
        // The nonsecret flag asks the room screen to present the invitation
        // dialog on arrival. It carries no access; the join token stays in
        // the URL fragment.
        router.push(`/room/${view.room.id}?invite=1`);
      } catch (cause) {
        setError(ledgerErrorMessage(cause));
        pendingRef.current = false;
        setPending(false);
      }
    },
    [groupId, host, router],
  );

  return { shareReceipt, pending, error };
}
