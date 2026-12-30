import { Camera } from "lucide-react";
import { QrScannerView } from "@/expenses/ui/receipt/qr-scanner-view";
import { Button } from "@/shared/ui/button";
import { FaceScenery } from "@/shared/ui/scenery/face-scenery";
import { Miniature } from "@/shared/ui/miniature";
import type { InviteCamera } from "./use-invite-camera";

export function InviteCameraView({ camera }: { camera: InviteCamera }) {
  if (camera.status === "on") return <QrScannerView fill onDecode={camera.decode} paused={camera.opening} />;
  return (
    <div className="relative isolate h-full overflow-hidden rounded-2xl">
      <FaceScenery className="h-full">
        <Miniature kind="celular" className="-translate-y-4 [--size:7rem] compact:[--size:5rem]" />
      </FaceScenery>
      {camera.status === "off" && (
        <Button type="button" className="absolute inset-x-0 bottom-3 mx-auto w-fit shadow-lg" onClick={camera.start}>
          <Camera aria-hidden="true" />
          Ler o QR code
        </Button>
      )}
    </div>
  );
}
