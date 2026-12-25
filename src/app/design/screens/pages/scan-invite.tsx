import ScanInvitePage from "@/app/app/scan-invite/page";
import type { Screens } from "../screen";
import { Typed } from "../typed";

const path = "/app/scan-invite";
const field = "#invite-code";

function removeCamera(): void {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      enumerateDevices: () => Promise.resolve([]),
      getUserMedia: () => Promise.withResolvers<MediaStream>().promise,
    },
  });
}

export const screens: Screens = {
  filled: { path, shell: "app", prepare: removeCamera, render: () => <ScanInvitePage /> },
  loading: { path, shell: "opening" },
  typed: {
    path,
    shell: "app",
    prepare: removeCamera,
    render: () => (
      <Typed selector={field} text="https://dividimos.ai/join/churrasco-da-firma">
        <ScanInvitePage />
      </Typed>
    ),
  },
  "wrong-code": {
    path,
    shell: "app",
    prepare: removeCamera,
    render: () => (
      <Typed selector={field} text="CHURRAS-2025" submit>
        <ScanInvitePage />
      </Typed>
    ),
  },
};
