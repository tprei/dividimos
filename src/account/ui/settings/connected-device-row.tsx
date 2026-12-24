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
    <li className="flex min-h-16 items-center gap-3 px-4 py-3">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground">
        <Smartphone aria-hidden="true" className="size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold" title={device.label}>{device.label}</p>
        {!device.current && <p className="truncate text-xs text-muted-foreground">Usado {timeAgo(device.lastSeenAt)}</p>}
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
