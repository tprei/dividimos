import { decodeVendorChargesPage } from "@/lib/ledger/decode-vendor-charge";
import { rpc } from "@/lib/sync/client";
import { LedgerError } from "@/lib/sync/errors";
import { beginRead, trackedRead, isCurrentRead } from "@/lib/sync/read-attempt";
import { vendorAccount, openChargePage, loadReceivedTodayCents } from "@/lib/sync/vendor-charges";
import type { PageCursor } from "@/shared/kernel/page";
import { useAppStore } from "@/stores/app-store";
import { CHARGES_READ_KEY } from "@/store/read-keys";

export async function loadVendorCharges(cursor?: PageCursor): Promise<void> {
  const attempt = beginRead(CHARGES_READ_KEY);
  try {
    await trackedRead(
      CHARGES_READ_KEY,
      attempt,
      async () => {
        const account = await vendorAccount();
        const page = await rpc(
          "get_vendor_charges",
          {
            p_before_created_at: cursor?.createdAt ?? null,
            p_before_id: cursor?.id ?? null,
            p_limit: 50,
            p_wire_version: 1,
          },
          decodeVendorChargesPage,
        );
        const opened = await openChargePage(account, page);
        const total = cursor === undefined ? await loadReceivedTodayCents(account) : undefined;
        return { opened, total };
      },
      ({ opened, total }) => {
        useAppStore.getState().applyChargePage(opened, cursor === undefined);
        if (total !== undefined) useAppStore.getState().setReceivedTodayCents(total);
      },
    );
  } catch (error) {
    if (
      isCurrentRead(CHARGES_READ_KEY, attempt) &&
      !(error instanceof LedgerError && error.code === "network")
    ) {
      useAppStore.getState().clearVendorHistory();
    }
    throw error;
  }
}
