import { UserPlus } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";

export const dialogExamples: ExampleSet = {
  slug: "dialog",
  name: "Dialog",
  group: "primitives",
  source: "src/components/ui/dialog.tsx",
  useWhen:
    "Use Dialog for a bounded task with substantial input or QR content, such as inviting people, but not for short menus (use Popover) or yes-or-no questions (use ConfirmationDialog).",
  examples: [
    {
      id: "closed",
      title: "Closed behind trigger",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Dialog>
            <DialogTrigger render={<Button type="button" variant="outline" />}>
              <UserPlus />
              Convidar
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Convidar pro grupo</DialogTitle>
                <DialogDescription>Viagem de fim de semana</DialogDescription>
              </DialogHeader>
              <Button type="button" className="w-full">
                Copiar link
              </Button>
            </DialogContent>
          </Dialog>
        </div>
      ),
    },
    {
      id: "open",
      title: "Open long text",
      frame: "screen",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Dialog defaultOpen>
            <DialogTrigger render={<Button type="button" variant="outline" />}>
              <UserPlus />
              Convidar
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Convidar pessoas para a viagem de fim de semana com a turma da faculdade</DialogTitle>
                <DialogDescription>
                  Mande o link para quem vai dividir a casa, o mercado e a gasolina. Quem entrar pelo link aparece na
                  lista de participantes e já pode ver as despesas do grupo.
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button type="button" className="w-full">
                  Copiar link
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      ),
    },
  ],
};
