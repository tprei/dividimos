"use client";

import { useId } from "react";
import { Label } from "@/shared/ui/label";
import { Switch } from "@/shared/ui/switch";
import { pushFailureMessage, type PushFailure } from "@/shared/kernel/push-failure";

interface WebPushPreviewSettingProps {
  enabled: boolean;
  disabled: boolean;
  isLoading: boolean;
  error: PushFailure | null;
  onCheckedChange: (enabled: boolean) => void;
}

export function WebPushPreviewSetting({
  enabled,
  disabled,
  isLoading,
  error,
  onCheckedChange,
}: WebPushPreviewSettingProps) {
  const id = useId();
  const errorMessage =
    error?.code === "config"
      ? "Permita notificações no navegador para mostrar o nome do grupo."
      : error?.code === "worker"
        ? "Não deu para salvar essa opção. Tente de novo."
        : error && pushFailureMessage(error);

  return (
    <div className="mt-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t pt-4">
      <div>
        <Label id={`${id}-label`} htmlFor={id} className="leading-snug font-semibold">
          Mostrar nome do grupo nas notificações deste navegador
        </Label>
        <p id={`${id}-description`} className="mt-1 text-sm text-muted-foreground">
          O nome do grupo pode aparecer na tela bloqueada.
        </p>
      </div>
      <Switch
        id={id}
        aria-labelledby={`${id}-label`}
        aria-describedby={errorMessage ? `${id}-description ${id}-error` : `${id}-description`}
        checked={enabled}
        disabled={disabled || isLoading}
        onCheckedChange={onCheckedChange}
        className="focus-visible:ring-foreground"
      />
      {isLoading && (
        <p role="status" className="col-span-2 text-sm text-muted-foreground">Salvando...</p>
      )}
      {errorMessage && (
        <p id={`${id}-error`} role="alert" className="col-span-2 text-sm text-destructive-text">
          {errorMessage}
        </p>
      )}
    </div>
  );
}
