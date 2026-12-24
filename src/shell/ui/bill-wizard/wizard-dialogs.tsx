"use client";

import { DiscardDraftDialog } from "@/expenses/ui/wizard/discard-draft-dialog";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import type { BillWizard } from "./use-bill-wizard";

export function WizardDialogs({ wizard }: { wizard: BillWizard }) {
  const { router, data, flow, resume, submit } = wizard;
  const { dialog, dialogOpen, dispatch } = flow;
  const { draftSummary } = resume;
  const closeDialog = () => dispatch({ type: "close-dialog" });

  return (
    <>
      <Dialog
        open={dialogOpen && dialog?.kind === "leave"}
        onOpenChange={(open) => {
          if (!open) closeDialog();
        }}
      >
        <DialogContent showCloseButton={false}>
          <DialogTitle>Sair desta conta?</DialogTitle>
          <DialogDescription>O rascunho fica salvo pra continuar depois.</DialogDescription>
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={closeDialog}>Continuar editando</Button>
            <Button className="flex-1" onClick={() => router.push(submit.closeHref)}>Sair e guardar</Button>
          </div>
        </DialogContent>
      </Dialog>
      <DiscardDraftDialog
        open={dialogOpen && dialog?.kind === "discard"}
        draftTitle={draftSummary.title ?? draftSummary.fallbackTitle}
        itemCount={draftSummary.itemCount}
        totalCents={draftSummary.totalCents}
        mode={dialog?.kind === "discard" ? dialog.reason : "type-switch"}
        isItemized={data.store.expense?.expenseType === "itemized"}
        onDiscard={resume.handleDiscardConfirm}
        onKeep={resume.handleDiscardKeep}
      />
    </>
  );
}
