"use client";

import { KeyRound } from "lucide-react";
import { useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { ConfirmationDialog } from "@/shared/ui/confirmation-dialog";
import { SectionCard } from "@/shared/ui/section-card";
import { SettingRow } from "@/shared/ui/setting-row";

export function RemoveLocalKeysSection({
  working,
  removingLocalKeys,
  onRemoveLocalKeys,
}: {
  working: boolean;
  removingLocalKeys: boolean;
  onRemoveLocalKeys: () => void;
}) {
  const [asking, setAsking] = useState(false);

  return (
    <div className="mt-5">
      <h3 className="mb-2 text-sm font-semibold text-muted-foreground">Chaves neste aparelho</h3>
      <SectionCard>
        <SettingRow
          icon={KeyRound}
          tone="danger"
          title="Remover chaves deste aparelho"
          disabled={working}
          onClick={() => setAsking(true)}
        />
      </SectionCard>
      <ConfirmationDialog
        open={asking || removingLocalKeys}
        title="Remover chaves deste aparelho?"
        description="Você sai da conta. Sem outro aparelho ou backup, pode perder de vez os dados que só este aparelho consegue abrir."
        confirmLabel="Remover chaves e sair"
        pending={removingLocalKeys}
        pendingLabel="Removendo…"
        onConfirm={() => {
          if (working) return;
          setAsking(false);
          haptics.impact();
          onRemoveLocalKeys();
        }}
        onCancel={() => setAsking(false)}
      />
    </div>
  );
}
