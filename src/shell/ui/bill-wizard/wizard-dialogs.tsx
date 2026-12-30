"use client";

import { UNTITLED_BILL } from "@/expenses/domain/draft-content";
import { DiscardDraftDialog } from "@/expenses/ui/wizard/discard-draft-dialog";
import { Button } from "@/shared/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/shared/ui/dialog";
import type { BillWizard } from "./use-bill-wizard";

export function WizardDialogs({ wizard }: { wizard: BillWizard }) {
  const { router, flow, what, resume, submit } = wizard;
  const { dialog, dialogOpen, dispatch } = flow;
  const { draftSummary } = resume;
  const draftName = draftSummary.title ?? UNTITLED_BILL;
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
          <DialogDescription className="wrap-break-word">
            {what.hasUnkeptAnswer
              ? `Só «${draftName}» fica no rascunho. O que você escreveu agora se perde.`
              : "O rascunho fica salvo pra continuar depois."}
          </DialogDescription>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" className="h-auto min-h-11 flex-1 whitespace-normal" onClick={closeDialog}>
              Continuar editando
            </Button>
            <Button className="h-auto min-h-11 flex-1 whitespace-normal" onClick={() => router.push(submit.closeHref)}>
              {what.hasUnkeptAnswer ? "Sair" : "Sair e guardar"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      <DiscardDraftDialog
        open={dialogOpen && dialog?.kind === "discard"}
        draftTitle={draftName}
        itemCount={draftSummary.itemCount}
        totalCents={draftSummary.totalCents}
        mode={dialog?.kind === "discard" ? dialog.reason : "banner-discard"}
        onDiscard={resume.handleDiscardConfirm}
        onKeep={resume.handleDiscardKeep}
      />
      {submit.guestCorrectionDialog}
    </>
  );
}
