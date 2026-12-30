import { QrCode } from "lucide-react";
import { PIX_KEY_TYPE_LABELS, type OwnPixStatus } from "@/settlements/domain/pix-key";
import { SettingRow } from "@/shared/ui/setting-row";
import { Skeleton } from "@/shared/ui/skeleton";

interface ProfilePixRowProps {
  status: OwnPixStatus;
  onOpen: () => void;
}

function pixDetail(status: Exclude<OwnPixStatus, { kind: "loading" }>): string {
  switch (status.kind) {
    case "ready":
      return status.hint;
    case "missing":
      return "Nenhuma chave cadastrada";
    case "locked":
      return "Desbloqueie sua conta neste aparelho para ver sua chave Pix.";
    case "invalid":
      return "Não deu para abrir sua chave Pix. Cadastre de novo.";
    case "error":
      return "Não deu para carregar sua chave Pix agora.";
  }
}

export function ProfilePixRow({ status, onOpen }: ProfilePixRowProps) {
  if (status.kind === "loading") {
    return (
      <div role="status" aria-label="Carregando sua chave Pix…">
        <SettingRow
          icon={QrCode}
          title="Chave Pix"
          detail={<Skeleton className="my-0.5 h-4 w-40" />}
          onClick={onOpen}
          disabled
        />
      </div>
    );
  }
  return (
    <SettingRow
      icon={QrCode}
      title="Chave Pix"
      note={status.kind === "ready" ? PIX_KEY_TYPE_LABELS[status.type] : undefined}
      detail={pixDetail(status)}
      onClick={onOpen}
      disabled={status.kind === "locked"}
    />
  );
}
