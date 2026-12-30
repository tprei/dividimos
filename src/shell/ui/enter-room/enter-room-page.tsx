"use client";

import { useRouter } from "next/navigation";
import { NumberEntry } from "@/rooms/ui/number/number-entry";
import { useNumberEntry } from "@/rooms/ui/number/use-number-entry";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { useLeaveScreen } from "@/shared/ui/screen-header-actions";
import { InviteCameraView } from "./invite-camera-view";
import { useInviteCamera } from "./use-invite-camera";

/** Joining a room, with or without an account: the camera and the keypad are both there, and the first to work wins. */
export function EnterRoomPage({ typed = "" }: { typed?: string }) {
  const router = useRouter();
  const leave = useLeaveScreen("/");
  const camera = useInviteCamera();
  const entry = useNumberEntry((url) => router.push(url), typed);
  return (
    <main className="mx-auto flex min-h-full w-full max-w-lg flex-col compact:landscape:max-w-4xl">
      <ScreenHeader back title="Entrar em sala" onBack={leave} />
      <div className="flex flex-1 flex-col gap-1 pb-2 compact:landscape:grid compact:landscape:grid-cols-2">
        <div className="relative min-h-36 flex-1 px-4">
          <div className="absolute inset-x-4 inset-y-0">
            <InviteCameraView camera={camera} />
          </div>
        </div>
        <NumberEntry
          entry={entry}
          invitation={camera.status === "missing" ? "Digite os 4 números" : "ou digite os 4 números"}
        />
      </div>
    </main>
  );
}
