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
import { Input } from "@/shared/ui/input";
import { Label } from "@/shared/ui/label";
import { PIX_KEY_ERRORS, validatePixKey } from "@/settlements/domain/pix-code";
import { requestErrorMessage } from "@/shared/kernel/request-error";
import { saveVaultProfilePix, selectVaultOwnPix } from "@/settlements/application/keep-pix-shared";
import { useAppStore } from "@/store/app-store";
import type { PixKeyType } from "@/settlements/domain/pix-key";
import { formatPixKeyInput, pixKeyFromInput } from "@/settlements/domain/pix-key-input";
import type { Me } from "@/people/domain/person";

const PIX_TYPE_OPTIONS: { value: PixKeyType; label: string }[] = [
  { value: "email", label: "E-mail" },
  { value: "phone", label: "Telefone" },
  { value: "cpf", label: "CPF" },
  { value: "random", label: "Chave aleatória" },
];

const PIX_KEY_PLACEHOLDERS: Record<PixKeyType, string> = {
  email: "seu@email.com",
  phone: "(11) 99999-9999",
  cpf: "000.000.000-00",
  random: "xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx",
};

export interface PixKeyDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  me: Me;
  onSaved: () => void;
}

export function PixKeyDialog({ open, onOpenChange, me, onSaved }: PixKeyDialogProps) {
  const ownPix = useAppStore(selectVaultOwnPix);
  const initialType: PixKeyType = ownPix.kind === "ready" ? ownPix.type : "email";
  const [pixType, setPixType] = useState<PixKeyType>(initialType);
  const [pixInput, setPixInput] = useState("");
  const [pixError, setPixError] = useState("");
  const [isSaving, setIsSaving] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open) {
      setPixType(initialType);
      setPixInput("");
      setPixError("");
    }
  }

  useEffect(() => {
    if (!open || !pixInput) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [open, pixInput]);
  const { confirm, confirmation } = useConfirmation();
  const changeOpen = async (next: boolean) => {
    if (!next && (isSaving || (pixInput && !(await confirm(discardChoice("Descartar a chave não salva?")))))) return;
    onOpenChange(next);
  };
  const handleSave = async () => {
    if (!pixInput || isSaving) return;
    const key = pixKeyFromInput(pixType, pixInput);
    if (!validatePixKey(key, pixType)) {
      setPixError(PIX_KEY_ERRORS[pixType]);
      return;
    }
    setIsSaving(true);
    try {
      await saveVaultProfilePix(me.id, { v: 1, type: pixType, key });
      onSaved();
      haptics.success();
      onOpenChange(false);
    } catch (error) {
      setPixError(requestErrorMessage(error));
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
          <DialogDescription>Usada para receber pagamentos.</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="grid gap-4">
            <div className="grid gap-2">
              <span id="pix-type-label" className="text-sm font-medium">
                Tipo
              </span>
              <div
                role="radiogroup"
                aria-labelledby="pix-type-label"
                className="flex flex-wrap gap-1.5"
              >
                {PIX_TYPE_OPTIONS.map((option) => {
                  const selected = option.value === pixType;
                  return (
                    <label key={option.value} className={`relative flex min-h-11 cursor-pointer items-center rounded-full border px-3 text-sm font-semibold has-focus-visible:ring-3 has-focus-visible:ring-ring ${
                      selected ? "border-primary/40 bg-primary/15 text-primary-text" : "border-border bg-card text-foreground"
                    }`}>
                      <input type="radio" name="pix-type" value={option.value} checked={selected} className="absolute inset-0 size-full opacity-0" onChange={() => {
                        haptics.selectionChanged();
                        setPixType(option.value);
                        setPixInput("");
                        setPixError("");
                      }} />
                      {option.label}
                    </label>
                  );
                })}
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="pix-key">Chave</Label>
              <Input
                id="pix-key"
                className="h-11 rounded-xl bg-card"
                type={pixType === "email" ? "email" : "text"}
                inputMode={pixType === "phone" || pixType === "cpf" ? "numeric" : "text"}
                placeholder={PIX_KEY_PLACEHOLDERS[pixType]}
                value={pixInput}
                aria-invalid={pixError !== ""}
                aria-describedby={pixError !== "" ? "pix-key-error" : undefined}
                onChange={(event) => {
                  setPixInput(formatPixKeyInput(pixType, event.target.value));
                  setPixError("");
                }}
              />
              {pixError && (
                <p id="pix-key-error" role="alert" className="text-sm text-destructive-text">
                  {pixError}
                </p>
              )}
            </div>
            <Button
              type="button"
              className="w-full"
              onClick={handleSave}
              disabled={!pixInput}
              pending={isSaving}
              pendingLabel="Salvando…"
            >
              Salvar
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
