"use client";

import { Camera, ImagePlus } from "lucide-react";
import { ReceiptCaptureArt } from "@/expenses/ui/receipt/receipt-capture-art";
import { ReceiptStep } from "@/expenses/ui/receipt/receipt-screen";
import { Button } from "@/shared/ui/button";

type ReceiptCaptureChoiceProps = { onCamera: () => void; onGallery: () => void };

export function ReceiptCaptureChoice({ onCamera, onGallery }: ReceiptCaptureChoiceProps) {
  return (
    <ReceiptStep>
      <div className="text-center">
        <ReceiptCaptureArt />
        <h2 className="mt-4 text-xl font-bold tracking-tight">Sua nota, sem digitar</h2>
      </div>
      <div className="grid gap-3">
        <Button type="button" className="h-12 text-base" onClick={onCamera}>
          <Camera aria-hidden="true" />
          Tirar foto
        </Button>
        <Button type="button" variant="outline" className="h-12 text-base" onClick={onGallery}>
          <ImagePlus aria-hidden="true" />
          Escolher da galeria
        </Button>
      </div>
    </ReceiptStep>
  );
}
