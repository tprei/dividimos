import { useEffect, useRef } from "react";
import { BANKS, type BankId } from "@/settlements/domain/bank";
import type { ExampleSet } from "@/shared/ui/example";
import { Dialog, DialogContent } from "@/shared/ui/dialog";
import type { BankOpening } from "./open-bank-action";
import { PixFormBody } from "./pix-form-body";
import { PixPayFooter } from "./pix-pay-footer";
import type { CopyState } from "./use-pix-copy";

const DEBT_CENTS = 7848;
const CODE =
  "00020126360014br.gov.bcb.pix0114+5511987654321520400005303986540578.485802BR5910Bruno Lima6009SAO PAULO62070503***63042B1A";
const nothing = () => undefined;

function opening(bankId: BankId | null, opened = false): BankOpening {
  return { bank: BANKS.find(({ id }) => id === bankId) ?? null, opened, onChoose: nothing, onOpen: nothing };
}

interface PaymentProps {
  copy: CopyState;
  copiedEarlier?: boolean;
  bankOpening: BankOpening | null;
  /** Taps the button that asks for the bank, so the example shows its popover open. */
  choosing?: boolean;
}

function Payment({ copy, copiedEarlier = false, bankOpening, choosing = false }: PaymentProps) {
  const form = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!choosing) return;
    const timer = window.setTimeout(() => {
      form.current
        ?.querySelector("button[aria-haspopup='dialog']")
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });
    return () => window.clearTimeout(timer);
  }, [choosing]);
  return (
    <div ref={form} className="flex min-h-0 flex-1 flex-col">
      <PixFormBody
        mode="pay"
        counterpartyId="bruno"
        recipientName="Bruno Lima"
        showsQr={false}
        pix={{ status: "ready", code: CODE }}
        failure={null}
        cents={DEBT_CENTS}
        maxCents={DEBT_CENTS}
        amountLocked={false}
        onChangeAmount={nothing}
        onValidityChange={nothing}
        onRetry={nothing}
      />
      <PixPayFooter
        collecting={false}
        otherName="Bruno"
        amountCents={DEBT_CENTS}
        copy={copy}
        code={CODE}
        preparing={false}
        hasFailure={false}
        showsQr={false}
        busy={false}
        amountValid
        cannotRegister={false}
        copiedEarlier={copiedEarlier}
        bankOpening={bankOpening}
        onToggleView={nothing}
        onCopy={nothing}
        onRegister={nothing}
      />
    </div>
  );
}

function PaymentDialog(props: PaymentProps) {
  return (
    <Dialog open modal>
      <DialogContent initialFocus={false} className="overflow-hidden p-0">
        <Payment {...props} />
      </DialogContent>
    </Dialog>
  );
}

export const pixPayFooterExamples: ExampleSet = {
  slug: "pix-pay-footer",
  name: "PixPayFooter",
  group: "shared",
  source: "src/settlements/ui/pay/pix-pay-footer.tsx",
  useWhen:
    "Use it under the amount in the Pix dialog to copy the code, open the bank and say it was paid, and move to DebtPayButton for the button that opens that dialog.",
  examples: [
    {
      id: "before-copy",
      title: "Before copying",
      frame: "screen",
      render: () => <PaymentDialog copy="idle" bankOpening={null} />,
    },
    {
      id: "copied-on-computer",
      title: "Copied on a computer, with no bank app to open",
      frame: "screen",
      render: () => <PaymentDialog copy="copied" bankOpening={null} />,
    },
    {
      id: "copied-no-bank",
      title: "Copied, no bank chosen on this phone",
      frame: "screen",
      render: () => <PaymentDialog copy="copied" bankOpening={opening(null)} />,
    },
    {
      id: "picker-open",
      title: "Choosing the bank",
      frame: "screen",
      render: () => <PaymentDialog copy="copied" bankOpening={opening(null)} choosing />,
    },
    {
      id: "copied-btg",
      title: "Copied, with BTG",
      frame: "screen",
      render: () => <PaymentDialog copy="copied" bankOpening={opening("btg")} />,
    },
    {
      id: "copied-nubank",
      title: "Copied, with Nubank",
      frame: "screen",
      render: () => <PaymentDialog copy="copied" bankOpening={opening("nubank")} />,
    },
    {
      id: "copied-long-name",
      title: "Copied, with Banco do Brasil",
      frame: "screen",
      render: () => <PaymentDialog copy="copied" bankOpening={opening("bb")} />,
    },
    {
      id: "back-from-bank",
      title: "Back from BTG",
      frame: "screen",
      render: () => <PaymentDialog copy="copied" bankOpening={opening("btg", true)} />,
    },
    {
      id: "reopened-later",
      title: "Opened again on a later visit",
      frame: "screen",
      render: () => <PaymentDialog copy="copied" copiedEarlier bankOpening={opening("btg")} />,
    },
  ],
};
