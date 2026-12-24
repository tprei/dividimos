import { Eye } from "lucide-react";
import { pushFailureMessage, type PushFailure } from "@/shared/kernel/push-failure";
import { SettingSwitch } from "@/shared/ui/setting-row";

interface WebPushPreviewSettingProps {
  enabled: boolean;
  disabled: boolean;
  isLoading: boolean;
  error: PushFailure | null;
  onCheckedChange: (enabled: boolean) => void;
}

function previewProblem(error: PushFailure | null): string | null {
  if (error === null) return null;
  if (error.code === "config") return "Permita notificações no navegador para mostrar o nome do grupo.";
  if (error.code === "worker") return "Não deu para salvar essa opção. Tente de novo.";
  return pushFailureMessage(error);
}

export function WebPushPreviewSetting({
  enabled,
  disabled,
  isLoading,
  error,
  onCheckedChange,
}: WebPushPreviewSettingProps) {
  return (
    <SettingSwitch
      icon={Eye}
      title="Mostrar nome do grupo nas notificações deste navegador"
      detail="O nome do grupo pode aparecer na tela bloqueada."
      status={isLoading ? "Salvando..." : undefined}
      problem={previewProblem(error)}
      checked={enabled}
      disabled={disabled || isLoading}
      onCheckedChange={onCheckedChange}
    />
  );
}
