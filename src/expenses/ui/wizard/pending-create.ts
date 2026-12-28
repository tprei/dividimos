import toast from "react-hot-toast";
import { selectCreatePending, useDraftStore } from "@/expenses/application/draft-store";

export function refuseWhileSavePending(): boolean {
  if (!selectCreatePending(useDraftStore.getState())) return false;
  toast.error("Salve a conta pendente antes de criar outra.");
  return true;
}
