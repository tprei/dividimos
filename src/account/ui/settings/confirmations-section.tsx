import { ReceiptText, Undo2 } from "lucide-react";
import { isScanDraftChoice } from "@/expenses/infrastructure/confirmation-preferences";
import type { useConfirmationPreferences } from "@/expenses/ui/use-confirmation-preferences";
import { SectionCard } from "@/shared/ui/section-card";
import { SectionHeading } from "@/shared/ui/section-heading";
import { SelectField } from "@/shared/ui/select-field";
import { SettingSwitch } from "@/shared/ui/setting-row";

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
    <section>
      <SectionHeading title="Confirmações" />
      <SectionCard>
        <SettingSwitch
          icon={Undo2}
          title="Confirmar antes de desfazer um pagamento"
          checked={confirmations.confirmVoidSettlement}
          onCheckedChange={(checked) => updateConfirmations({ confirmVoidSettlement: checked })}
        />
        <div data-slot="list-row" className="flex gap-3 px-4 py-3">
          <ReceiptText aria-hidden="true" className="size-5 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="text-base leading-5 font-semibold">Nota escaneada com rascunho aberto</p>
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
      </SectionCard>
    </section>
  );
}
