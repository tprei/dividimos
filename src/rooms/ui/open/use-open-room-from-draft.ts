"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ScannedReceipt } from "@/expenses/domain/receipt";
import { receiptCharges } from "@/expenses/domain/receipt-charges";
import { otherAcceptedMembers } from "@/groups/domain/membership";
import { createRoom } from "@/rooms/application/open-room";
import type { AssignmentGroupTarget } from "@/rooms/domain/room";
import { roomItemsFromReceipt, roomTitleOf } from "@/rooms/domain/room-lines";
import { clipGroupName } from "@/shared/kernel/group-name";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { useAppStore } from "@/store/app-store";

interface RoomHost {
  id: string;
  name: string;
}

interface OpenRoomFromDraftInput {
  host: RoomHost | null;
  groupId: string | null;
}

export function useOpenRoomFromDraft({ host, groupId }: OpenRoomFromDraftInput) {
  const router = useRouter();
  const pendingRef = useRef(false);
  const onScreen = useRef(false);
  useEffect(() => {
    onScreen.current = true;
    return () => {
      onScreen.current = false;
    };
  }, []);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receiptId, setReceiptId] = useState(() => crypto.randomUUID());

  const shareReceipt = useCallback(
    async (result: ScannedReceipt, occurredOn: string, picked?: AssignmentGroupTarget) => {
      if (!host || pendingRef.current) return;
      pendingRef.current = true;
      setPending(true);
      setError(null);
      const title = roomTitleOf(result);
      const { serviceFeeBasisPoints, fixedFeesCents, discountCents } = receiptCharges(result.adjustments);
      const groupTarget =
        picked ??
        (groupId ? { kind: "existing" as const, groupId } : { kind: "new" as const, name: clipGroupName(title) });
      try {
        const view = await createRoom(
          {
            groupTarget,
            header: {
              title,
              occurredOn,
              serviceFeeBasisPoints,
              fixedFeeCents: fixedFeesCents,
              discountCents,
            },
            items: roomItemsFromReceipt(
              result.items.map((item) => ({
                description: item.description,
                quantityMilliunits: item.quantity,
                unitPriceCents: item.unitPriceCents,
                totalPriceCents: item.totalCents,
                icon: item.icon,
              })),
            ),
            participants: [
              {
                id: crypto.randomUUID(),
                displayName: host.name,
                userId: host.id,
              },
            ],
          },
          receiptId,
        );
        if (!onScreen.current) return;
        // The nonsecret flag asks the room screen to present the invitation
        // dialog on arrival. It carries no access; the join token stays in
        // the URL fragment.
        const members =
          groupTarget.kind === "existing" ? (useAppStore.getState().groups[groupTarget.groupId]?.members ?? []) : [];
        const groupSeesRoom = otherAcceptedMembers(members, host.id).length > 0;
        router.replace(groupSeesRoom ? `/room/${view.room.id}` : `/room/${view.room.id}?invite=1`);
      } catch (cause) {
        setError(requestErrorMessage(cause));
        pendingRef.current = false;
        setPending(false);
      }
    },
    [groupId, host, receiptId, router],
  );

  const clearError = useCallback(() => setError(null), []);
  const leaveReceipt = useCallback(() => {
    setError(null);
    setReceiptId(crypto.randomUUID());
  }, []);

  return { shareReceipt, pending, error, clearError, leaveReceipt };
}
