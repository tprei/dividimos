"use client";

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import { Button } from "@/shared/ui/button";
import { DiscardDraftDialog } from "@/expenses/ui/wizard/discard-draft-dialog";
import type { BillWizard } from "./use-bill-wizard";

export function wizardDialogs(wizard: BillWizard) {
  const { router } = wizard;
  const { closeHref } = wizard.submit;
  const { leaveOpen, setLeaveOpen, discardDialogOpen, discardDialogMode } = wizard.flow;
  const { draftSummary, handleDiscardConfirm, handleDiscardKeep } = wizard.resume;
  const { store } = wizard.data;

  const leaveDialog = (
    <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
      <DialogContent showCloseButton={false}>
        <DialogTitle>Sair desta conta?</DialogTitle>
        <DialogDescription>O rascunho fica salvo pra continuar depois.</DialogDescription>
        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={() => setLeaveOpen(false)}>Continuar editando</Button>
          <Button className="flex-1" onClick={() => router.push(closeHref)}>Sair e guardar</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
  const discardDialog = (
    <DiscardDraftDialog
      open={discardDialogOpen}
      draftTitle={draftSummary.title ?? draftSummary.fallbackTitle}
      itemCount={draftSummary.itemCount}
      totalCents={draftSummary.totalCents}
      mode={discardDialogMode}
      isItemized={store.expense?.expenseType === "itemized"}
      onDiscard={handleDiscardConfirm}
      onKeep={handleDiscardKeep}
    />
  );

  return { leaveDialog, discardDialog };
}
