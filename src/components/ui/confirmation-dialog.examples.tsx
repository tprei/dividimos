import { LogOut } from "lucide-react";
import { useState } from "react";
import type { ExampleSet } from "@/components/design/example";
import { Button } from "@/components/ui/button";
import { ConfirmationDialog } from "@/components/ui/confirmation-dialog";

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
        cancelLabel="Cancelar"
        onConfirm={() => setOpen(false)}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}

function DiscardChoiceExample() {
  const [open, setOpen] = useState(true);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Descartar escolha
      </Button>
      <ConfirmationDialog
        open={open}
        title="Descartar as divisões não salvas?"
        description="As divisões que você montou nesta conta ainda não foram salvas. Se descartar agora, os valores e os participantes somem e não dá para recuperar."
        confirmLabel="Descartar"
        cancelLabel="Continuar editando"
        onConfirm={() => setOpen(false)}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}

export const confirmationDialogExamples: ExampleSet = {
  slug: "confirmation-dialog",
  name: "Confirmation dialog",
  group: "primitives",
  source: "src/components/ui/confirmation-dialog.tsx",
  useWhen:
    "Use ConfirmationDialog, through useConfirmation, for a yes-or-no question before a destructive or discarding action, not for forms or long choices.",
  examples: [
    {
      id: "closed",
      title: "Closed, no description",
      render: () => <SignOutExample />,
    },
    {
      id: "open",
      title: "Open, long description",
      frame: "screen",
      render: () => <DiscardChoiceExample />,
    },
  ],
};
