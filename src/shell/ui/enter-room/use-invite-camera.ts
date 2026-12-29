import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { parseClaimQrCode } from "@/groups/domain/claim-link";
import { parseJoinQrCode } from "@/groups/domain/scanned-link";
import { parseRoomQrCode } from "@/rooms/domain/room-link";
import { useHasCamera } from "@/shared/device/use-has-camera";

/** Whether the browser would start the camera without asking. */
async function isCameraAllowed(): Promise<boolean> {
  try {
    const { state } = await navigator.permissions.query({ name: "camera" as PermissionName });
    return state === "granted";
  } catch {
    // Some browsers cannot say. The person taps, and the browser asks.
    return false;
  }
}

export type InviteCameraStatus = "checking" | "missing" | "off" | "on";

/** The camera beside the keyboard. It starts by itself only when that asks nothing of anyone. */
export function useInviteCamera() {
  const router = useRouter();
  const hasCamera = useHasCamera();
  const [on, setOn] = useState<boolean | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let active = true;
    void isCameraAllowed().then((allowed) => {
      if (active) setOn((already) => already || allowed);
    });
    return () => {
      active = false;
    };
  }, []);

  let status: InviteCameraStatus = "missing";
  if (hasCamera) status = on === null ? "checking" : on ? "on" : "off";
  return {
    status,
    opening,
    start: () => setOn(true),
    decode: (data: string) => {
      const invite = parseRoomQrCode(data) ?? parseClaimQrCode(data) ?? parseJoinQrCode(data);
      if (invite === null) return;
      setOpening(true);
      router.push(invite.url);
    },
  };
}

export type InviteCamera = ReturnType<typeof useInviteCamera>;
