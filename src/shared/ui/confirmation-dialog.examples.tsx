import { LogOut } from "lucide-react";
import { useState } from "react";
import type { ExampleSet } from "@/shared/ui/example";
import { Button } from "@/shared/ui/button";
import { ConfirmationDialog, type ConfirmationDialogProps } from "@/shared/ui/confirmation-dialog";

function SignOutExample() {
  const [open, setOpen] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        <LogOut />
        Sair da conta
      </Button>
      <ConfirmationDialog
        open={open}
        title="Sair da conta?"
        confirmLabel="Sair"
        onConfirm={() => setOpen(false)}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}

type OpenExampleProps = Omit<ConfirmationDialogProps, "open" | "onConfirm" | "onCancel">;

function OpenExample(props: OpenExampleProps) {
  const [open, setOpen] = useState(true);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Perguntar
      </Button>
      <ConfirmationDialog open={open} {...props} onConfirm={() => setOpen(false)} onCancel={() => setOpen(false)} />
    </div>
  );
}

export const confirmationDialogExamples: ExampleSet = {
  slug: "confirmation-dialog",
  name: "ConfirmationDialog",
  group: "primitives",
  source: "src/shared/ui/confirmation-dialog.tsx",
  useWhen:
    "Use it through useConfirmation to ask before something that cannot be undone, with the verb on the button and what happens in one sentence, and use Dialog when the person has to fill anything in.",
  examples: [
    {
      id: "closed",
      title: "Closed, no description",
      render: () => <SignOutExample />,
    },
    {
      id: "open",
      title: "Open",
      frame: "screen",
      render: () => (
        <OpenExample
          title="Excluir Moqueca no Banana da Terra?"
          description="A conta sai dos saldos do grupo. Dá pra restaurar depois, na própria conta."
          confirmLabel="Excluir"
        />
      ),
    },
    {
      id: "long-labels",
      title: "Long name and labels",
      frame: "screen",
      render: () => (
        <OpenExample
          title="Tirar Maria Aparecida dos Santos Albuquerque de Churrasco de fim de ano da firma inteira?"
          description="Ela perde o acesso ao grupo e só volta com um convite novo."
          confirmLabel="Remover chaves e sair"
          cancelLabel="Continuar editando"
        />
      ),
    },
    {
      id: "locked",
      title: "Locked until something else is done",
      frame: "screen",
      render: () => (
        <OpenExample
          title="Excluir Moqueca no Banana da Terra?"
          description="Falta desfazer 1 pagamento pra excluir."
          confirmLabel="Excluir"
          confirmDisabled
        />
      ),
    },
    {
      id: "running",
      title: "Running after the answer",
      frame: "screen",
      render: () => (
        <OpenExample
          title="Sair do grupo?"
          description="Você só volta com um convite novo."
          confirmLabel="Sair do grupo"
          pending
          pendingLabel="Saindo…"
        />
      ),
    },
    {
      id: "failed",
      title: "Failed",
      frame: "screen",
      render: () => (
        <OpenExample
          title="Sair do grupo?"
          description="Você só volta com um convite novo."
          confirmLabel="Sair do grupo"
          error="Sem conexão. Você pode tentar de novo quando a internet voltar."
        />
      ),
    },
  ],
};
