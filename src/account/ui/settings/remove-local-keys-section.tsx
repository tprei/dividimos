"use client";

import { useRef, useState } from "react";
import { haptics } from "@/shared/device/haptics";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/shared/ui/dialog";

export function RemoveLocalKeysSection({
  working,
  removingLocalKeys,
  onRemoveLocalKeys,
}: {
  working: boolean;
  removingLocalKeys: boolean;
  onRemoveLocalKeys: () => void;
}) {
  const [confirmLocalKeys, setConfirmLocalKeys] = useState(false);
  const cancelLocalKeysRef = useRef<HTMLButtonElement>(null);

  return (
    <div className="mt-5">
      <h3 className="mb-1 px-1 text-sm font-semibold text-muted-foreground">Chaves neste aparelho</h3>
      <Dialog
        open={confirmLocalKeys || removingLocalKeys}
        onOpenChange={setConfirmLocalKeys}
        dismissable={!removingLocalKeys}
      >
        <DialogTrigger
          disabled={working}
          render={
            <Button
              type="button"
              variant="ghost"
              className="h-auto min-h-11 max-w-full justify-start whitespace-normal px-3 py-2 text-start text-destructive-text hover:bg-destructive/10 hover:text-destructive-text focus-visible:ring-foreground dark:hover:bg-destructive/10"
            />
          }
        >
          Remover chaves deste aparelho
        </DialogTrigger>
        <DialogContent showCloseButton={false} initialFocus={cancelLocalKeysRef}>
          <DialogHeader className="gap-2">
            <DialogTitle>Remover chaves deste aparelho?</DialogTitle>
            <DialogDescription className="space-y-2 text-base leading-normal">
              <span className="block">Você vai sair da conta e precisará desbloquear seus dados neste aparelho ao entrar de novo.</span>
              <span className="block">Sem outro aparelho ou backup, você pode perder de vez o acesso aos dados que só este aparelho consegue abrir.</span>
              <span className="block">Sua conta, seus backups e as chaves dos outros aparelhos ficam como estão.</span>
            </DialogDescription>
          </DialogHeader>
          <p role="status" className="text-sm leading-relaxed text-muted-foreground empty:sr-only">
            {removingLocalKeys ? "Removendo chaves e saindo…" : null}
          </p>
          <DialogFooter className="flex-col">
            <Button
              ref={cancelLocalKeysRef}
              type="button"
              size="lg"
              variant="outline"
              className="focus-visible:ring-foreground"
              disabled={removingLocalKeys}
              onClick={() => setConfirmLocalKeys(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              size="lg"
              variant="destructive"
              className="h-auto min-h-11 whitespace-normal py-2 focus-visible:ring-foreground aria-disabled:opacity-50 dark:text-foreground"
              disabled={working}
              focusableWhenDisabled
              pending={removingLocalKeys}
              pendingLabel="Removendo…"
              onClick={() => {
                if (working) return;
                setConfirmLocalKeys(false);
                haptics.impact();
                onRemoveLocalKeys();
              }}
            >
              Remover chaves e sair
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
