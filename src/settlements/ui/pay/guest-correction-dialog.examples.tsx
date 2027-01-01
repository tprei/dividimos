"use client";

import { useState } from "react";
import { GuestCorrectionDialog, type GuestCorrectionDialogProps } from "@/settlements/ui/pay/guest-correction-dialog";
import type { RefundLine } from "@/settlements/ui/pay/guest-refund-copy";
import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";

const byMe = (cents: number) => ({ receiverId: "marina", label: "Você devolve", cents, mine: true });
const by = (name: string, cents: number) => ({ receiverId: name, label: `${name} devolve`, cents, mine: false });

const joao: RefundLine = { guestId: "guest-joao", name: "João", paidCents: 8_000, returns: [byMe(2_000)] };
const lu: RefundLine = { guestId: "guest-lu", name: "Lu", paidCents: 8_000, returns: [byMe(8_000)] };
const gui: RefundLine = { guestId: "guest-gui", name: "Gui", paidCents: 12_050, returns: [byMe(2_000)] };
const longName: RefundLine = {
  guestId: "guest-maria",
  name: "Maria Aparecida dos Santos Albuquerque",
  paidCents: 1_234_567,
  returns: [byMe(234_567)],
};

type AskProps = Partial<Pick<GuestCorrectionDialogProps, "lines" | "waitsFor" | "tooMany" | "pending" | "error">>;

function Ask({ lines = [joao], waitsFor, tooMany = false, pending = false, error = null }: AskProps) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Salvar alterações
      </Button>
      <GuestCorrectionDialog
        open={open}
        lines={lines}
        waitsFor={waitsFor}
        tooMany={tooMany}
        pending={pending}
        error={error}
        onConfirm={() => setOpen(false)}
        onTalk={() => setOpen(false)}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}

export const guestCorrectionDialogExamples: ExampleSet = {
  slug: "guest-correction-dialog",
  name: "GuestCorrectionDialog",
  group: "shared",
  source: "src/settlements/ui/pay/guest-correction-dialog.tsx",
  useWhen:
    "Use it when saving a changed bill leaves a guest who already paid with money to receive, and use DeleteBillDialog when the bill is being deleted.",
  examples: [
    { id: "save", title: "Saving a smaller bill", frame: "screen", render: () => <Ask /> },
    { id: "undone", title: "The whole payment goes back", frame: "screen", render: () => <Ask lines={[lu]} /> },
    { id: "two-guests", title: "Two guests", frame: "screen", render: () => <Ask lines={[joao, lu]} /> },
    { id: "three-guests", title: "Three guests", frame: "screen", render: () => <Ask lines={[joao, lu, gui]} /> },
    { id: "saving", title: "Saving it", frame: "screen", render: () => <Ask pending /> },
    {
      id: "too-many",
      title: "More payments than one write corrects",
      frame: "screen",
      render: () => <Ask tooMany />,
    },
    {
      id: "own-part",
      title: "Somebody else received part of the money",
      frame: "screen",
      render: () => <Ask lines={[{ ...joao, returns: [byMe(2_000), by("Bia", 3_000)] }]} waitsFor="Bia" />,
    },
    {
      id: "one-each",
      title: "Each of two guests paid somebody else",
      frame: "screen",
      render: () => <Ask lines={[joao, { ...lu, returns: [by("Maximiliano", 8_000)] }]} waitsFor="Maximiliano" />,
    },
    {
      id: "somebody-else",
      title: "Somebody else received the money",
      frame: "screen",
      render: () => <Ask lines={[{ ...joao, returns: [by("Bia", 2_000)] }]} waitsFor="Bia" />,
    },
    {
      id: "failed",
      title: "The viewer's part was not corrected",
      frame: "screen",
      render: () => (
        <Ask
          lines={[{ ...joao, returns: [byMe(2_000), by("Bia", 3_000)] }]}
          waitsFor="Bia"
          error="Sem conexão. Nada mudou. Tente de novo quando a internet voltar."
        />
      ),
    },
    {
      id: "long-names",
      title: "Long names and large amounts",
      frame: "screen",
      render: () => (
        <Ask
          lines={[{ ...longName, returns: [byMe(234_567), by("Maximiliano Fontoura de Vasconcelos", 100_000)] }, joao]}
          waitsFor="Maximiliano"
        />
      ),
    },
  ],
};
