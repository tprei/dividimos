import { AccountLoadError } from "@/account/ui/sign-in/account-load-error";
import type { Screens } from "../screen";

export const screens: Screens = {
  filled: {
    path: "/auth/continue",
    search: "next=%2Fapp",
    shell: "none",
    render: () => <AccountLoadError retryUrl="/auth/continue?next=%2Fapp" />,
  },
};
