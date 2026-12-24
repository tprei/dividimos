"use client";

import { useEffect, useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { discardChoice, useConfirmation } from "@/shared/ui/use-confirmation";
import { Button } from "@/shared/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/shared/ui/dialog";
import { PIX_KEY_ERRORS, validatePixKey } from "@/settlements/domain/pix-code";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { saveVaultProfilePix, selectVaultOwnPix } from "@/settlements/application/keep-pix-shared";
import { useAppStore } from "@/store/app-store";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { pixKeyFromInput } from "@/settlements/domain/pix-key-input";
import { PixKeyForm } from "@/settlements/ui/pix-key/pix-key-form";
import { usePixKeyDraft } from "@/settlements/ui/pix-key/use-pix-key-draft";
import type { Me } from "@/people/domain/person";

export interface PixKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  me: Me;
  onSaved: () => void;
  description?: string;
}

export function PixKeyDialog({
  open,
  onOpenChange,
  me,
  onSaved,
  description = "Usada para receber pagamentos.",
}: PixKeyDialogProps) {
  const ownPix = useAppStore(selectVaultOwnPix);
  const initialType: PixKeyType = ownPix.kind === "ready" ? ownPix.type : "email";
  const draft = usePixKeyDraft(initialType);
  const [isSaving, setIsSaving] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) draft.reset(initialType);
  }

  useEffect(() => {
    if (!open || !draft.input) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [open, draft.input]);
  const { confirm, confirmation } = useConfirmation();
  const changeOpen = async (next: boolean) => {
    if (!next && (isSaving || (draft.input && !(await confirm(discardChoice("Descartar a chave não salva?")))))) return;
    onOpenChange(next);
  };
  const handleSave = async () => {
    if (!draft.input || draft.unread || isSaving) return;
    const key = pixKeyFromInput(draft.type, draft.input);
    if (!validatePixKey(key, draft.type)) {
      draft.setError(PIX_KEY_ERRORS[draft.type]);
      return;
    }
    setIsSaving(true);
    try {
      await saveVaultProfilePix(me.id, { v: 1, type: draft.type, key });
      onSaved();
      haptics.success();
      onOpenChange(false);
    } catch (error) {
      draft.setError(requestErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => void changeOpen(next)}>
      {confirmation}
      <DialogContent>
        <DialogHeader className="shrink-0">
          <DialogTitle className="text-lg font-bold">Chave Pix</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <div className="-m-1 min-h-0 flex-1 space-y-4 overflow-y-auto p-1">
          <PixKeyForm draft={draft} email={me.email} />
          <Button
            type="button"
            className="w-full"
            onClick={handleSave}
            disabled={!draft.input || draft.unread !== null}
            pending={isSaving}
            pendingLabel="Salvando…"
          >
            Salvar
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
