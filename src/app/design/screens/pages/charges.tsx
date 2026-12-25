import ChargesPage from "@/app/app/charges/page";
import { groupsState } from "../sample/groups";
import { chargeHistory, lockedChargeHistory, noCharges } from "../sample/history";
import type { Screens } from "../screen";

const path = "/app/charges";

export const screens: Screens = {
  filled: { path, shell: "app", state: chargeHistory, render: () => <ChargesPage /> },
  empty: { path, shell: "app", state: { ...groupsState(), ...noCharges }, render: () => <ChargesPage /> },
  loading: { path, shell: "opening" },
  locked: { path, shell: "app", state: lockedChargeHistory, render: () => <ChargesPage /> },
};
