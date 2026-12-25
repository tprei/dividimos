import AuthPopupPage from "@/app/auth/popup/page";
import type { Screens } from "../screen";

export const screens: Screens = {
  loading: { path: "/auth/popup", shell: "none", signedOut: true, render: () => <AuthPopupPage /> },
};
