import SearchPage from "@/app/app/search/page";
import { groupsState } from "../sample/groups";
import { billHistory, noBills } from "../sample/history";
import type { Screens } from "../screen";
import { Typed } from "../typed";

const path = "/app/search";

export const screens: Screens = {
  filled: { path, shell: "app", state: billHistory, render: () => <SearchPage /> },
  empty: { path, shell: "app", state: { ...groupsState(), ...noBills }, render: () => <SearchPage /> },
  loading: { path, shell: "opening" },
  results: {
    path,
    shell: "app",
    state: billHistory,
    render: () => (
      <Typed selector="input[type=search]" text="in">
        <SearchPage />
      </Typed>
    ),
  },
};
