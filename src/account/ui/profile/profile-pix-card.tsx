import { motion } from "framer-motion";
import { QrCode } from "lucide-react";
import { Chip } from "@/shared/ui/chip";
import { Button } from "@/shared/ui/button";
import type { OwnPixStatus } from "@/settlements/domain/pix-key";
import { Skeleton } from "@/shared/ui/skeleton";

const pixKeyTypeLabels: Record<string, string> = {
  cpf: "CPF",
  email: "E-mail",
  phone: "Telefone",
  random: "Chave aleatória",
};

type PixCardCopy = {
  text: string;
  chip: string | null;
  action: string;
  enabled: boolean;
};

function pixCardCopy(status: OwnPixStatus): PixCardCopy {
  switch (status.kind) {
    case "ready":
      return {
        text: status.hint,
        chip: pixKeyTypeLabels[status.type],
        action: "Alterar chave",
        enabled: true,
      };
    case "missing":
      return {
        text: "Nenhuma chave cadastrada",
        chip: null,
        action: "Cadastrar chave",
        enabled: true,
      };
    case "loading":
      return {
        text: "Carregando sua chave Pix…",
        chip: null,
        action: "Alterar chave",
        enabled: false,
      };
    case "locked":
      return {
        text: "Desbloqueie sua conta neste aparelho para ver sua chave Pix.",
        chip: null,
        action: "Alterar chave",
        enabled: false,
      };
    case "invalid":
      return {
        text: "Não deu para abrir sua chave Pix. Cadastre de novo.",
        chip: null,
        action: "Cadastrar chave",
        enabled: true,
      };
    case "error":
      return {
        text: "Não deu para carregar sua chave Pix agora.",
        chip: null,
        action: "Alterar chave",
        enabled: true,
      };
  }
}

interface ProfilePixCardProps {
  status: OwnPixStatus;
  onOpen: () => void;
}

export function ProfilePixCard({ status, onOpen }: ProfilePixCardProps) {
  const pixCard = pixCardCopy(status);

  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.1, duration: 0.4 }}
      className="mt-8"
    >
      <h2 className="mb-3 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        Chave Pix
      </h2>
      <div className="rounded-2xl border bg-card">
        {status.kind === "loading" ? (
          <div role="status" aria-label={pixCard.text} className="flex items-center gap-3 px-4 py-3">
            <Skeleton variant="shimmer" className="size-10 shrink-0 rounded-full" />
            <Skeleton variant="shimmer" className="h-3 flex-1" />
          </div>
        ) : (
          <div className="flex items-center gap-3 px-4 py-3">
            <div className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/15 text-primary-text">
              <QrCode className="size-5" />
            </div>
            <p className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">
              {pixCard.text}
            </p>
            {pixCard.chip && <Chip tone="primary">{pixCard.chip}</Chip>}
          </div>
        )}
        <div className="px-4 pb-3">
          <Button
            variant="outline"
            className="w-full"
            disabled={!pixCard.enabled}
            onClick={onOpen}
          >
            {pixCard.action}
          </Button>
        </div>
      </div>
    </motion.div>
  );
}
