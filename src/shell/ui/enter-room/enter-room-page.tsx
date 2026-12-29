"use client";

import { useRouter } from "next/navigation";
import { useWordsEntry } from "@/rooms/ui/words/use-words-entry";
import { WordsEntry } from "@/rooms/ui/words/words-entry";
import { ScreenHeader } from "@/shared/ui/screen-header";
import { useLeaveScreen } from "@/shared/ui/screen-header-actions";
import { InviteCameraView } from "./invite-camera-view";
import { useInviteCamera } from "./use-invite-camera";

/** Joining a room, with or without an account: the camera and the keyboard are both there, and the first to work wins. */
export function EnterRoomPage({ typed = "" }: { typed?: string }) {
  const router = useRouter();
  const leave = useLeaveScreen("/");
  const camera = useInviteCamera();
  const entry = useWordsEntry((url) => router.push(url), typed);
  return (
    <main className="mx-auto flex min-h-full w-full max-w-lg flex-col compact:landscape:max-w-4xl">
      <ScreenHeader back title="Entrar em sala" onBack={leave} />
      <div className="flex flex-1 flex-col gap-1 pb-2 compact:landscape:grid compact:landscape:grid-cols-2">
        <div className="relative min-h-36 flex-1 px-4">
          <div className="absolute inset-x-4 inset-y-0">
            <InviteCameraView camera={camera} />
          </div>
        </div>
        <WordsEntry entry={entry} invitation={camera.status === "missing" ? "Digite as duas palavras" : "ou digite as duas palavras"} />
      </div>
    </main>
  );
}
