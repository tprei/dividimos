import { Smartphone } from "lucide-react";
import { timeAgo } from "@/shared/kernel/relative-time";
import { Button } from "@/shared/ui/button";
import { Chip } from "@/shared/ui/chip";

export interface ConnectedDeviceSummary {
  id: string;
  label: string;
  lastSeenAt: string;
  current: boolean;
}

export function ConnectedDeviceRow({
  device,
  disconnecting,
  disabled,
  onDisconnect,
}: {
  device: ConnectedDeviceSummary;
  disconnecting: boolean;
  disabled: boolean;
  onDisconnect: (anchor: HTMLElement) => void;
}) {
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2">
      <Smartphone aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1 basis-24">
        <p className="truncate text-base leading-5 font-semibold" title={device.label}>{device.label}</p>
        {!device.current && <p className="text-sm leading-5 text-muted-foreground">Usado {timeAgo(device.lastSeenAt)}</p>}
      </div>
      {device.current ? (
        <Chip tone="primary">Este aparelho</Chip>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="shrink-0"
          disabled={disabled}
          pending={disconnecting}
          pendingLabel="Desconectando…"
          aria-label={disconnecting ? `Desconectando ${device.label}` : `Desconectar ${device.label}`}
          onClick={(event) => onDisconnect(event.currentTarget)}
        >
          Desconectar
        </Button>
      )}
    </li>
  );
}
