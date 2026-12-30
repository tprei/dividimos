import { useState, type Ref } from "react";
import { Check, Copy, SlidersHorizontal, X } from "lucide-react";
import { EXAMPLE_QR_LINK, EXAMPLE_QR_VIEW_BOX, exampleQrPath } from "@/marketing/domain/example-qr";
import type { SamplePerson } from "@/marketing/domain/sample-people";
import { UserAvatar } from "@/people/ui/user-avatar";
import { copyText } from "@/shared/device/clipboard";
import { formatBRL } from "@/shared/kernel/cents";
import { buttonVariants } from "@/shared/ui/button-variants";
import { cn } from "@/shared/ui/cn";
import { Money } from "@/shared/ui/money";
import { QR_INK } from "@/shared/ui/qr-shape";
import styles from "./pix-sheet.module.css";

interface PixSheetProps {
  payee: SamplePerson;
  note?: string;
  cents: number;
  titleRef: Ref<HTMLHeadingElement>;
  onClose: () => void;
}

export function PixSheet({ payee, note, cents, titleRef, onClose }: PixSheetProps) {
  const [copy, setCopy] = useState<"idle" | "copied" | "refused">("idle");
  const copied = copy === "copied";
  const copyPix = async () => {
    setCopy((await copyText(EXAMPLE_QR_LINK)) ? "copied" : "refused");
  };
  return (
    <div data-paying className={cn("absolute inset-x-0 z-10 flex items-center px-4", styles.scrim)}>
      <div className={cn("relative w-full rounded-2xl border bg-card shadow-lg", styles.sheet)}>
        <div className="space-y-3 px-4 pt-4 pb-3">
          <div className="flex items-center gap-x-3 pr-10">
            <UserAvatar id={payee.id} name={payee.name} size="md" />
            <div className="min-w-0 flex-1">
              <h3 ref={titleRef} tabIndex={-1} className="text-lg leading-tight font-bold outline-none">
                Pagar {payee.name}
              </h3>
              {note && <p className="text-sm leading-5 text-muted-foreground">{note}</p>}
            </div>
          </div>
          <div className="light-object flex flex-col items-center rounded-2xl border border-border bg-paper px-4 pt-3 pb-4 text-obj-ink">
            <svg
              role="img"
              aria-label="QR Pix de exemplo"
              viewBox={EXAMPLE_QR_VIEW_BOX}
              shapeRendering="crispEdges"
              className="block aspect-square w-52"
            >
              <path d={exampleQrPath()} fill={QR_INK} />
            </svg>
            <div className="mt-1 flex items-center gap-x-2.5">
              <UserAvatar id={payee.id} name={payee.name} size="sm" />
              <div>
                <p className="text-base leading-5 font-bold">{payee.name}</p>
                <p className="text-sm leading-5 text-obj-ink-soft">
                  <Money cents={cents} size="sm" />
                </p>
              </div>
            </div>
          </div>
        </div>
        <div className="mt-3 space-y-2 px-4 pb-4">
          <p
            role="status"
            className="flex items-center justify-center gap-1.5 text-center text-sm text-muted-foreground empty:hidden"
          >
            {copied && (
              <>
                <Check aria-hidden="true" className="size-4 shrink-0 text-success-text" />
                Código copiado. Pague no banco e volte aqui.
              </>
            )}
            {copy === "refused" && "Não deu pra copiar o código."}
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              aria-label={copied ? "Copiar de novo" : "Mudar valor"}
              onClick={copied ? copyPix : onClose}
              className={buttonVariants({ variant: "outline", size: "icon" })}
            >
              {copied ? (
                <Copy aria-hidden="true" className="size-5" />
              ) : (
                <SlidersHorizontal aria-hidden="true" className="size-5" />
              )}
            </button>
            <button
              type="button"
              onClick={copied ? onClose : copyPix}
              className={cn(
                buttonVariants(),
                "h-auto min-h-11 min-w-0 flex-1 px-3 py-1.5 text-sm leading-5 whitespace-normal",
              )}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
              {copied ? "Já paguei" : `Copiar Pix de ${formatBRL(cents)}`}
            </button>
          </div>
          {!copied && (
            <button
              type="button"
              onClick={onClose}
              className={cn(buttonVariants({ variant: "ghost" }), "-mb-2 w-full text-muted-foreground")}
            >
              Já paguei de outro jeito
            </button>
          )}
        </div>
        <button
          type="button"
          aria-label="Fechar"
          onClick={onClose}
          className={cn(buttonVariants({ variant: "ghost", size: "icon" }), "absolute top-2 right-2")}
        >
          <span aria-hidden="true" className="flex size-8 items-center justify-center rounded-lg bg-background/70">
            <X />
          </span>
        </button>
      </div>
    </div>
  );
}
