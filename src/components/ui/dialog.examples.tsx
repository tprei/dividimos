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
    "Use it for a contained task that needs real input or shows a QR code, such as inviting people, while short menus go in Popover and yes-or-no questions in ConfirmationDialog.",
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
                  Mande o link para quem vai dividir a casa, o mercado e a gasolina, e quem entrar por ele já aparece
                  nos participantes e vê as despesas do grupo.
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
