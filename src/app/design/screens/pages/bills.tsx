import BillsPage from "@/app/app/bills/page";
import { groupsState } from "../sample/groups";
import { billHistory, billHistoryWithLockedGroup, noBills } from "../sample/history";
import type { Screens } from "../screen";
import { Tapped } from "../tapped";

const path = "/app/bills";
const DELETE_TAPS = ["Mostrar ações da conta", "Excluir conta"];

export const screens: Screens = {
  filled: { path, shell: "app", state: billHistory, render: () => <BillsPage /> },
  empty: { path, shell: "app", state: { ...groupsState(), ...noBills }, render: () => <BillsPage /> },
  loading: { path, shell: "opening" },
  locked: { path, shell: "app", state: billHistoryWithLockedGroup, render: () => <BillsPage /> },
  delete: {
    path,
    shell: "app",
    state: billHistory,
    render: () => (
      <Tapped buttons={DELETE_TAPS}>
        <BillsPage />
      </Tapped>
    ),
  },
};
