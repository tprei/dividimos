import { DoorOpen, HandCoins, Pencil, Trash2 } from "lucide-react";
import { TimelineCard } from "@/conversations/ui/thread/timeline-card";
import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";
import { Money } from "@/shared/ui/money";
import { MyPart } from "@/shared/ui/my-part";

const noop = () => undefined;

export const timelineCardExamples: ExampleSet = {
  slug: "timeline-card",
  name: "TimelineCard",
  group: "shared",
  source: "src/conversations/ui/thread/timeline-card.tsx",
  useWhen:
    "Use it in a chat for something that happened to the money, and use a plain line of text for people coming and going.",
  examples: [
    {
      id: "bill",
      title: "A bill, with the total and the viewer's part",
      render: () => (
        <TimelineCard
          tone="bill"
          href="/app"
          title="Pousada Vila do Mar"
          amount={<Money cents={125000} size="sm" />}
          detail="Caio pagou"
          note={<MyPart shareCents={25000} paidCents={0} size="sm" />}
        />
      ),
    },
    {
      id: "change",
      title: "A bill whose total changed",
      render: () => (
        <TimelineCard
          tone="change"
          icon={<Pencil className="text-info-text" />}
          href="/app"
          title="Mercadinho do centro"
          amount={<Money cents={1234567} size="sm" />}
          detail="Duda mudou o valor"
          note={
            <>
              era{" "}
              <s>
                <Money cents={34650} size="sm" className="font-normal" />
              </s>
            </>
          }
        />
      ),
    },
    {
      id: "payment",
      title: "A payment",
      render: () => (
        <TimelineCard
          tone="payment"
          icon={<HandCoins className="text-success-text" />}
          onOpen={noop}
          title="Bia pagou você"
          amount={<Money cents={8000} size="sm" tone="positive" />}
          detail="Vocês estão quites"
        />
      ),
    },
    {
      id: "room",
      title: "An open room, with its action",
      render: () => (
        <TimelineCard
          tone="room"
          icon={<DoorOpen className="text-primary-text" />}
          title="Bar do Zé"
          amount={<Money cents={24400} size="sm" />}
          detail="0 de 3 itens com dono"
          footer={<Button className="h-auto min-h-11 w-full py-2 whitespace-normal">Marcar meus itens</Button>}
        />
      ),
    },
    {
      id: "gone",
      title: "A deleted bill",
      render: () => (
        <TimelineCard
          tone="gone"
          icon={<Trash2 className="text-muted-foreground" />}
          href="/app"
          title="Uber da rodoviária"
          struck
          amount={<span className="text-sm leading-5 font-normal text-muted-foreground">Rafa apagou</span>}
        />
      ),
    },
  ],
};
