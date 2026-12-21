import { Ellipsis, Share2, Trash2, UserPlus } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";

export const popoverExamples: ExampleSet = {
  slug: "popover",
  name: "Popover",
  group: "primitives",
  source: "src/components/ui/popover.tsx",
  useWhen:
    "Use Popover for short contextual actions anchored to their trigger, such as an options menu, not for substantial input (use Dialog).",
  examples: [
    {
      id: "closed",
      title: "Closed action menu",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Popover>
            <PopoverTrigger render={<Button type="button" variant="ghost" size="icon" aria-label="Mais" />}>
              <Ellipsis />
            </PopoverTrigger>
            <PopoverContent align="end">
              <PopoverTitle>Opções da conta</PopoverTitle>
              <Button type="button" variant="ghost" className="w-full justify-start">
                <Share2 />
                Compartilhar conta
              </Button>
              <Button type="button" variant="ghost" className="w-full justify-start">
                <UserPlus />
                Convidar participante
              </Button>
              <Button type="button" variant="ghost" className="w-full justify-start text-destructive-text">
                <Trash2 />
                Excluir conta
              </Button>
            </PopoverContent>
          </Popover>
        </div>
      ),
    },
    {
      id: "open",
      title: "Open destructive check",
      frame: "screen",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Popover defaultOpen>
            <PopoverTrigger render={<Button type="button" variant="destructive" />}>
              <Trash2 />
              Excluir conta
            </PopoverTrigger>
            <PopoverContent align="end">
              <PopoverTitle>Excluir conta?</PopoverTitle>
              <PopoverDescription>
                Todas as pessoas do grupo vão ver que a conta foi excluída. As despesas e os pagamentos dela saem do
                saldo de todo mundo e não dá para desfazer.
              </PopoverDescription>
              <div className="flex gap-3">
                <Button type="button" variant="outline" className="flex-1">
                  Cancelar
                </Button>
                <Button type="button" variant="destructive" className="flex-1">
                  Excluir
                </Button>
              </div>
            </PopoverContent>
          </Popover>
        </div>
      ),
    },
  ],
};
