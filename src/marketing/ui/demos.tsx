"use client";

import { startTransition, useEffect, useRef, useState, type ComponentType } from "react";
import { PhoneWaiting, RingWaiting, TuckedPhoneWaiting, type WaitingProps } from "./demo-waiting";
import { watchOnScreen } from "./on-screen";
import "./chat-screen.module.css";
import "./debt-graph.module.css";
import "./demo-phone.module.css";
import "./demo-stage.module.css";
import "./explained-amount.module.css";
import "./group-screen.module.css";
import "./join-screen.module.css";
import "./key-demo.module.css";
import "./pix-sheet.module.css";
import "./room-screen.module.css";
import "./scan-screen.module.css";
import "./voice-screen.module.css";

const NEAR_PX = 600;

export function demoAt(load: () => Promise<ComponentType>, Waiting: ComponentType<WaitingProps>) {
  let loaded: ComponentType | null = null;

  return function DemoSlot() {
    const ref = useRef<HTMLDivElement>(null);
    const [Demo, setDemo] = useState<ComponentType | null>(() => loaded);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
      const slot = ref.current;
      if (!slot || loaded) return;
      const stop = watchOnScreen(slot, { margin: NEAR_PX }, (near) => {
        if (!near) return;
        stop();
        load().then(
          (demo) => {
            loaded = demo;
            startTransition(() => setDemo(() => demo));
          },
          () => setFailed(true),
        );
      });
      return stop;
    }, []);

    const reloadOnceOnline = () => {
      setFailed(false);
      fetch(window.location.href, { method: "HEAD", cache: "no-store" }).then(
        () => window.location.reload(),
        () => setFailed(true),
      );
    };

    return <div ref={ref}>{Demo ? <Demo /> : <Waiting failed={failed} onRetry={reloadOnceOnline} />}</div>;
  };
}

export const RoomDemo = demoAt(() => import("./room-demo").then((loaded) => loaded.RoomDemo), PhoneWaiting);
export const InviteDemo = demoAt(() => import("./invite-demo").then((loaded) => loaded.InviteDemo), PhoneWaiting);
export const GroupDemo = demoAt(() => import("./group-demo").then((loaded) => loaded.GroupDemo), PhoneWaiting);
export const SpokenBillDemo = demoAt(
  () => import("./spoken-bill-demo").then((loaded) => loaded.SpokenBillDemo),
  TuckedPhoneWaiting,
);
export const KeyDemo = demoAt(() => import("./key-demo").then((loaded) => loaded.KeyDemo), RingWaiting);
