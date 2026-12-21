import { Ellipsis, Share2, Trash2, UserPlus } from "lucide-react";
import type { ExampleSet } from "@/components/design/example";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";

function AccountMenu({ defaultOpen }: { defaultOpen: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Popover defaultOpen={defaultOpen}>
        <PopoverTrigger render={<Button type="button" variant="ghost" size="icon" aria-label="Opções da conta" />}>
          <Ellipsis aria-hidden="true" />
        </PopoverTrigger>
        <PopoverContent align="start">
          <PopoverTitle className="sr-only">Opções da conta</PopoverTitle>
          <Button type="button" variant="ghost" size="lg" className="w-full justify-start">
            <Share2 aria-hidden="true" />
            Compartilhar conta
          </Button>
          <Button type="button" variant="ghost" size="lg" className="w-full justify-start">
            <UserPlus aria-hidden="true" />
            Convidar participante
          </Button>
          <Button type="button" variant="ghost" size="lg" className="w-full justify-start text-destructive-text">
            <Trash2 aria-hidden="true" />
            Excluir conta
          </Button>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export const popoverExamples: ExampleSet = {
  slug: "popover",
  name: "Popover",
  group: "primitives",
  source: "src/components/ui/popover.tsx",
  useWhen:
    "Use it for a few short actions anchored to what opened them, such as an options menu, and move to Dialog once the person has to type or read much.",
  examples: [
    {
      id: "closed",
      title: "Closed menu",
      render: () => <AccountMenu defaultOpen={false} />,
    },
    {
      id: "open",
      title: "Open menu",
      frame: "screen",
      render: () => <AccountMenu defaultOpen />,
    },
  ],
};
