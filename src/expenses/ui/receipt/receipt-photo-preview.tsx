"use client";

import { Camera, ListPlus, RotateCcw, ScanLine } from "lucide-react";
import type { ScanFailure } from "@/expenses/application/scan-receipt";
import { ReceiptStep } from "@/expenses/ui/receipt/receipt-screen";
import { Button } from "@/shared/ui/button";

function ReceiptPhoto({ url, heightClass }: { url: string; heightClass: string }) {
  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-muted p-3">
      <img src={url} alt="Foto da nota fiscal" className={`w-full object-contain ${heightClass}`} />
    </div>
  );
}

export interface ReceiptPhotoCheckProps {
  url: string;
  onProcess: () => void;
  onReplace: () => void;
}

export function ReceiptPhotoCheck({ url, onProcess, onReplace }: ReceiptPhotoCheckProps) {
  return (
    <ReceiptStep>
      <ReceiptPhoto url={url} heightClass="h-[min(48dvh,24rem)]" />
      <h2 className="text-center text-xl font-bold tracking-tight">Dá pra ler tudo?</h2>
      <div className="grid gap-3">
        <Button type="button" className="h-12 text-base" onClick={onProcess}>
          <ScanLine aria-hidden="true" />
          Processar
        </Button>
        <Button type="button" variant="outline" className="h-12 text-base" onClick={onReplace}>
          <Camera aria-hidden="true" />
          Trocar foto
        </Button>
      </div>
    </ReceiptStep>
  );
}

export interface ReceiptUnreadProps {
  url: string;
  failure: ScanFailure;
  onRetry: () => void;
  onReplace: () => void;
  onTypeItems: () => void;
}

export function ReceiptUnread({ url, failure, onRetry, onReplace, onTypeItems }: ReceiptUnreadProps) {
  const { message, photoIsTheProblem } = failure;
  return (
    <ReceiptStep>
      <ReceiptPhoto url={url} heightClass="h-[min(32dvh,16rem)]" />
      <div className="text-center">
        <h2 className="text-xl font-bold tracking-tight text-balance">Não deu pra ler a nota</h2>
        <p role="alert" className="mx-auto mt-2 max-w-xs text-sm text-balance text-muted-foreground">
          {message}
        </p>
      </div>
      <div className="grid gap-3">
        {!photoIsTheProblem && (
          <Button type="button" className="h-12 text-base" onClick={onRetry}>
            <RotateCcw aria-hidden="true" />
            Tentar novamente
          </Button>
        )}
        <Button
          type="button"
          variant={photoIsTheProblem ? "default" : "outline"}
          className="h-12 text-base"
          onClick={onReplace}
        >
          <Camera aria-hidden="true" />
          Trocar foto
        </Button>
        <Button type="button" variant="outline" className="h-12 text-base" onClick={onTypeItems}>
          <ListPlus aria-hidden="true" />
          Digitar os itens
        </Button>
      </div>
    </ReceiptStep>
  );
}
