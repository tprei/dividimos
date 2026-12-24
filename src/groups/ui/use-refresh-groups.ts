import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { ledgerErrorMessage } from "@/shared/kernel/request-error";
import { refreshGroup } from "@/groups/application/refresh-group";

export function useRefreshGroups() {
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback((groupIds: readonly string[]) => {
    setRefreshing(true);
    void Promise.all(
      groupIds.map((groupId) =>
        refreshGroup(groupId).catch((error: unknown) => toast.error(ledgerErrorMessage(error))),
      ),
    ).finally(() => setRefreshing(false));
  }, []);

  return { refreshing, refresh };
}
