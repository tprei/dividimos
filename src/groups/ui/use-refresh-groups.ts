import { useCallback, useState } from "react";
import toast from "react-hot-toast";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { loadGroup } from "@/groups/application/load-group";

export function useRefreshGroups() {
  const [refreshing, setRefreshing] = useState(false);

  const refresh = useCallback((groupIds: readonly string[]) => {
    setRefreshing(true);
    void Promise.all(
      groupIds.map((groupId) =>
        loadGroup(groupId).catch((error: unknown) => toast.error(requestErrorMessage(error))),
      ),
    ).finally(() => setRefreshing(false));
  }, []);

  return { refreshing, refresh };
}
