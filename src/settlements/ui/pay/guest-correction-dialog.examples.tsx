import { useState } from "react";
import type { GuestRefund } from "@/settlements/domain/guest-refund";
import { GuestCorrectionDialog } from "@/settlements/ui/pay/guest-correction-dialog";
import { Button } from "@/shared/ui/button";
import type { ExampleSet } from "@/shared/ui/example";

const ROUND_TRIP_MS = 1200;
const SHORT_NAMES: Record<string, string> = { joao: "João", lu: "Lu", caio: "Caio", bia: "Bia" };

function refund(guestId: string, paidCents: number, owesCents: number, receiverIds: string[] = ["marina"]): GuestRefund {
  const correction = receiverIds.includes("marina") ? { paymentIds: [guestId], keptCents: owesCents } : null;
  return { guestId, owesCents, paidCents, refundCents: paidCents - owesCents, receiverIds, correction };
}

function DialogExample({ refunds, correcting: starts = false, error = null }: {
  refunds: readonly GuestRefund[];
  correcting?: boolean;
  error?: string | null;
}) {
  const [open, setOpen] = useState(true);
  const [correcting, setCorrecting] = useState(starts);
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" variant="outline" onClick={() => setOpen(true)}>Salvar alterações</Button>
      <GuestCorrectionDialog
        open={open}
        refunds={refunds}
        viewerId="marina"
        nameOf={(personId) => SHORT_NAMES[personId]}
        correcting={correcting}
        error={error}
        onCorrect={() => {
          setCorrecting(true);
          window.setTimeout(() => {
            setCorrecting(false);
            setOpen(error !== null);
          }, ROUND_TRIP_MS);
        }}
        onCancel={() => setOpen(false)}
      />
    </div>
  );
}

export const guestCorrectionDialogExamples: ExampleSet = {
  slug: "guest-correction-dialog",
  name: "GuestCorrectionDialog",
  group: "shared",
  source: "src/settlements/ui/pay/guest-correction-dialog.tsx",
  useWhen:
    "Use it to ask before saving a bill that leaves a guest owing less than they already paid, and use DeleteBillDialog when that bill is being deleted.",
  examples: [
    {
      id: "lowered",
      title: "The bill got cheaper than what the guest paid",
      frame: "screen",
      render: () => <DialogExample refunds={[refund("joao", 5_000, 3_000)]} />,
    },
    {
      id: "removed",
      title: "The guest owes nothing anymore",
      frame: "screen",
      render: () => <DialogExample refunds={[refund("joao", 5_000, 0)]} />,
    },
    {
      id: "two",
      title: "Two guests, one of whom also paid someone else",
      frame: "screen",
      render: () => <DialogExample refunds={[refund("joao", 5_000, 3_000), refund("lu", 12_000, 9_050, ["marina", "caio"])]} />,
    },
    {
      id: "others",
      title: "Someone else received the money",
      frame: "screen",
      render: () => <DialogExample refunds={[refund("joao", 5_000, 3_000, ["caio", "bia"])]} />,
    },
    {
      id: "correcting",
      title: "Correcting the payment",
      frame: "screen",
      render: () => <DialogExample refunds={[refund("joao", 5_000, 3_000)]} correcting />,
    },
    {
      id: "stopped",
      title: "The connection dropped before the new payment was recorded",
      frame: "screen",
      render: () => (
        <DialogExample
          refunds={[refund("joao", 5_000, 3_000)]}
          error="Não deu para falar com o servidor. Tente de novo. Falta registrar o pagamento de R$ 30,00."
        />
      ),
    },
  ],
};
