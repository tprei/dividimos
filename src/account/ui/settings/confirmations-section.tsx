import { motion } from "framer-motion";
import { popIn } from "@/shared/ui/animations";
import { haptics } from "@/shared/device/haptics";
import { SelectField } from "@/shared/ui/select-field";
import { Switch } from "@/shared/ui/switch";
import { isScanDraftChoice } from "@/expenses/infrastructure/confirmation-preferences";
import type { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";

const SCAN_DRAFT_CHOICE_OPTIONS = [
  { value: "ask", label: "Perguntar" },
  { value: "replace", label: "Substituir o rascunho" },
  { value: "keep", label: "Manter o rascunho" },
];

interface ConfirmationsSectionProps {
  preferences: ReturnType<typeof useConfirmationPreferences>;
}

export function ConfirmationsSection({ preferences }: ConfirmationsSectionProps) {
  const [confirmations, updateConfirmations] = preferences;

  return (
    <motion.div
      variants={popIn} initial="hidden" animate="visible"
      className="mt-6"
    >
      <h2 className="mb-3 text-lg font-bold">
        Confirmações
      </h2>
      <div className="divide-y rounded-2xl border bg-card">
        <div className="flex min-h-14 items-center justify-between gap-3 px-4 py-2">
          <div>
            <p className="text-sm font-medium">Confirmar antes de desfazer um pagamento</p>
            <p className="text-xs text-muted-foreground">
              Mostra um aviso antes de marcar um registro como desfeito
            </p>
          </div>
          <Switch
            checked={confirmations.confirmVoidSettlement}
            onCheckedChange={(checked) => { haptics.selectionChanged(); updateConfirmations({ confirmVoidSettlement: checked }); }}
            aria-label="Confirmar antes de desfazer um pagamento"
          />
        </div>
        <div className="space-y-2 px-4 py-3">
          <div>
            <p className="text-sm font-medium">Nota escaneada com rascunho aberto</p>
            <p className="text-xs text-muted-foreground">
              O que fazer quando você escaneia uma nota e já tem uma conta em rascunho
            </p>
          </div>
          <SelectField
            label="Nota escaneada com rascunho aberto"
            hideLabel
            value={confirmations.scanDraftChoice}
            options={SCAN_DRAFT_CHOICE_OPTIONS}
            onChange={(value) => {
              if (isScanDraftChoice(value)) updateConfirmations({ scanDraftChoice: value });
            }}
          />
        </div>
      </div>
    </motion.div>
  );
}
