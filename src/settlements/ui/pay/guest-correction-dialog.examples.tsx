"use client";

import { useState } from "react";
import type { GroupPerson } from "@/groups/domain/event-names";
import { GuestCorrectionDialog, type GuestCorrectionDialogProps } from "@/settlements/ui/pay/guest-correction-dialog";
import type { RefundLine } from "@/settlements/ui/pay/guest-refund-copy";
import { MAX_EXPENSE_CENTS } from "@/shared/kernel/cents";
import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";

function member(id: string, name: string): GroupPerson {
  return { id, name, avatarUrl: null, isBot: false, isGuest: false };
}

const ana = member("ana", "Ana Prado");
const caio = member("caio", "Caio Nunes");
const bia = member("bia", "Bia Ferraz");
const maximiliano = member("maximiliano", "Maximiliano Fontoura de Vasconcelos");

const SHORT_NAMES: Record<string, string> = {
  caio: "Caio",
  bia: "Bia",
  maximiliano: "Maximiliano Fontoura de Vasconcelos",
};

const owesAna = (from: GroupPerson, amountCents: number) => ({ from, to: ana, amountCents });

const joao: RefundLine = {
  guestId: "guest-joao",
  name: "João",
  paidCents: 8_000,
  refundCents: 2_000,
  beyondReceivedCents: 0,
};
const joaoPaidTwo: RefundLine = { ...joao, paidCents: 10_000, refundCents: 8_000, beyondReceivedCents: 3_000 };
const joaoPaidCaio: RefundLine = { ...joao, refundCents: 8_000, beyondReceivedCents: 8_000 };
const lu: RefundLine = {
  guestId: "guest-lu",
  name: "Lu",
  paidCents: 8_000,
  refundCents: 8_000,
  beyondReceivedCents: 0,
};
const gui: RefundLine = {
  guestId: "guest-gui",
  name: "Gui",
  paidCents: 12_050,
  refundCents: 2_000,
  beyondReceivedCents: 0,
};
const maria: RefundLine = {
  guestId: "guest-maria",
  name: "Maria Aparecida dos Santos Albuquerque",
  paidCents: MAX_EXPENSE_CENTS,
  refundCents: 23_456_789,
  beyondReceivedCents: 12_345_678,
};

type AskProps = Partial<Pick<GuestCorrectionDialogProps, "lines" | "debtsAfter" | "tooMany" | "pending" | "error">>;

function Ask({ lines = [joao], debtsAfter = [], tooMany = false, pending = false, error = null }: AskProps) {
  const [open, setOpen] = useState(true);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>
        Salvar alterações
      </Button>
      <GuestCorrectionDialog
        open={open}
        viewerId={ana.id}
        nameOf={(personId) => SHORT_NAMES[personId]}
        lines={lines}
        debtsAfter={debtsAfter}
        tooMany={tooMany}
        pending={pending}
        error={error}
        onConfirm={() => setOpen(false)}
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
    { id: "save", title: "You received all the money", frame: "screen", render: () => <Ask /> },
    { id: "undone", title: "The whole payment goes back", frame: "screen", render: () => <Ask lines={[lu]} /> },
    {
      id: "part",
      title: "Somebody else received part of it, and nobody will owe you",
      frame: "screen",
      render: () => <Ask lines={[joaoPaidTwo]} />,
    },
    {
      id: "somebody-else",
      title: "Caio received all of it, and will owe you",
      frame: "screen",
      render: () => <Ask lines={[joaoPaidCaio]} debtsAfter={[owesAna(caio, 8_000)]} />,
    },
    { id: "two-guests", title: "Two guests who paid you", frame: "screen", render: () => <Ask lines={[joao, lu]} /> },
    {
      id: "two-elsewhere",
      title: "Two guests who paid somebody else",
      frame: "screen",
      render: () => (
        <Ask
          lines={[joaoPaidCaio, { ...lu, beyondReceivedCents: 8_000 }]}
          debtsAfter={[owesAna(caio, 8_000), owesAna(bia, 8_000)]}
        />
      ),
    },
    {
      id: "three-guests",
      title: "Three guests, and somebody else received part of it",
      frame: "screen",
      render: () => (
        <Ask
          lines={[joaoPaidTwo, { ...lu, beyondReceivedCents: 8_000 }, gui]}
          debtsAfter={[owesAna(caio, 8_000), owesAna(bia, 3_000)]}
        />
      ),
    },
    {
      id: "saving",
      title: "Saving it",
      frame: "screen",
      render: () => <Ask lines={[joaoPaidCaio]} debtsAfter={[owesAna(caio, 8_000)]} pending />,
    },
    {
      id: "failed",
      title: "It could not be saved",
      frame: "screen",
      render: () => (
        <Ask
          lines={[joaoPaidCaio]}
          debtsAfter={[owesAna(caio, 8_000)]}
          error="Sem conexão. Você pode tentar de novo quando a internet voltar."
        />
      ),
    },
    {
      id: "changed",
      title: "The numbers changed while it was open",
      frame: "screen",
      render: () => (
        <Ask
          lines={[{ ...joaoPaidTwo, refundCents: 6_000, beyondReceivedCents: 1_000 }]}
          error="As contas mudaram agora. Confira de novo."
        />
      ),
    },
    {
      id: "too-many",
      title: "More payments than one write corrects",
      frame: "screen",
      render: () => <Ask tooMany />,
    },
    {
      id: "long-names",
      title: "Long names and large amounts",
      frame: "screen",
      render: () => <Ask lines={[maria, joao]} debtsAfter={[owesAna(maximiliano, 12_345_678)]} />,
    },
  ],
};
