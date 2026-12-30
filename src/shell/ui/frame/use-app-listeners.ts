"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import toast from "react-hot-toast";
import { startLiveUpdates } from "@/account/application/live-updates";
import { attachAuthListener } from "@/account/application/sign-in-listener";
import { loadDeviceApprovals } from "@/keys/application/approve-device";
import { useKeyStore } from "@/keys/application/keys-store";
import { loadLockedGroups } from "@/conversations/application/load-locked-groups";
import { displayNames } from "@/people/domain/display-name";
import { attachPixVaultSync } from "@/settlements/application/keep-pix-shared";
import { onMemberPaymentLanded } from "@/settlements/application/landed-payments";
import { onReceiptLanded } from "@/settlements/application/receive-from-guest";
import { haptics } from "@/shared/device/haptics";
import { dropForgottenSharedImage } from "@/shared/device/shared-image";
import { formatBRL } from "@/shared/kernel/cents";
import { useAppStore } from "@/store/app-store";

export function useAppListeners({
  routeOnUnauthenticated,
  reportBootstrapError,
}: {
  routeOnUnauthenticated: () => string;
  reportBootstrapError: (err: unknown) => void;
}) {
  const router = useRouter();

  useEffect(() => {
    void useAppStore.persist.rehydrate();
    void dropForgottenSharedImage();

    const refreshApprovals = () => {
      void loadDeviceApprovals().catch(() => {});
    };
    const stopRealtime = startLiveUpdates(refreshApprovals);
    const stopWatchingKeys = useKeyStore.subscribe((state, previous) => {
      if (state.status === "ready" && (previous.status !== "ready" || previous.userId !== state.userId)) {
        refreshApprovals();
        // A start-up that has not answered yet reads every group itself, with these keys.
        const { bootstrapStatus } = useAppStore.getState();
        if (bootstrapStatus !== "idle" && bootstrapStatus !== "loading") void loadLockedGroups().catch(() => undefined);
      }
    });
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshApprovals();
    };
    document.addEventListener("visibilitychange", onVisible);
    refreshApprovals();
    const stopAuth = attachAuthListener(() => {
      router.replace(routeOnUnauthenticated());
    }, reportBootstrapError);
    const stopPixVault = attachPixVaultSync();
    const stopReceipts = onReceiptLanded(({ amountCents }) => {
      haptics.success();
      toast.success(`Pagamento de ${formatBRL(amountCents)} registrado`);
    });
    const stopPayments = onMemberPaymentLanded(({ operationId, groupId, fromId, toUserId, amountCents }) => {
      const { me, groups } = useAppStore.getState();
      const people = (groups[groupId]?.members ?? []).map(({ user }) => user);
      const paidByMe = fromId === me?.id;
      const name = displayNames(people, { style: "short", viewerId: me?.id }).get(paidByMe ? toUserId : fromId);
      const other = name === undefined ? "" : ` ${paidByMe ? "pra" : "de"} ${name}`;
      haptics.success();
      toast.success(`Pagamento de ${formatBRL(amountCents)}${other} registrado`, { id: operationId });
    });

    return () => {
      stopRealtime();
      stopAuth();
      stopWatchingKeys();
      stopPixVault();
      stopReceipts();
      stopPayments();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router, reportBootstrapError, routeOnUnauthenticated]);
}
