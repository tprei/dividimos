import { UserPlus } from "lucide-react";
import type { ExampleSet } from "@/shared/ui/example";
import { Button } from "@/shared/ui/button";

export const buttonExamples: ExampleSet = {
  slug: "button",
  name: "Button",
  group: "primitives",
  source: "src/shared/ui/button.tsx",
  useWhen:
    "Use it for the actions of a screen or section, with one default button per view, outline or ghost for the secondary ones, whatsapp only for what opens WhatsApp, and destructive only for what deletes or cannot be undone.",
  examples: [
    {
      id: "variants",
      title: "Variants",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="default">Criar sala de divisão</Button>
          <Button variant="outline">Convidar</Button>
          <Button variant="secondary">Agora não</Button>
          <Button variant="ghost">Ver detalhes</Button>
          <Button variant="destructive">Excluir conta</Button>
          <Button variant="whatsapp">Mandar no WhatsApp</Button>
          <Button variant="link">Saiba mais</Button>
        </div>
      ),
    },
    {
      id: "sizes",
      title: "Sizes",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Button size="default">Criar sala de divisão</Button>
          <Button size="sm">Agora não</Button>
          <Button size="lg">Saiba mais</Button>
          <Button size="icon" aria-label="Convidar">
            <UserPlus />
          </Button>
        </div>
      ),
    },
    {
      id: "waiting",
      title: "Pending and done",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Button pending pendingLabel="Salvando…">
            Salvar conta
          </Button>
          <Button variant="secondary" pending pendingLabel="Enviando…">
            Enviar convite
          </Button>
          <Button variant="outline" size="icon" pending aria-label="Convidar">
            <UserPlus />
          </Button>
          <Button done doneLabel="Conta salva">
            Salvar conta
          </Button>
        </div>
      ),
    },
    {
      id: "disabled",
      title: "Disabled",
      render: () => (
        <div className="flex flex-wrap items-center gap-3">
          <Button disabled>Criar sala de divisão</Button>
          <Button variant="outline" disabled>
            Convidar
          </Button>
        </div>
      ),
    },
  ],
};
