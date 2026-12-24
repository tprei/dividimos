"use client";

import { Camera, ImagePlus } from "lucide-react";
import { ReceiptCaptureArt } from "@/expenses/ui/receipt/receipt-capture-art";
import { Button } from "@/shared/ui/button";

type ReceiptCaptureChoiceProps = { onCamera: () => void; onGallery: () => void; onBack: () => void };

export function ReceiptCaptureChoice({ onCamera, onGallery, onBack }: ReceiptCaptureChoiceProps) {
  return (
    <>
      <div className="text-center">
        <ReceiptCaptureArt />
        <h2 className="mt-4 text-xl font-bold tracking-tight">Sua nota, sem digitar</h2>
      </div>
      <div className="grid gap-3">
        <Button
          className="min-h-14 w-full gap-2 text-base"
          onClick={onCamera}
        >
          <Camera className="size-5" />
          Tirar foto
        </Button>
        <Button
          variant="outline"
          className="min-h-12 w-full gap-2"
          onClick={onGallery}
        >
          <ImagePlus className="size-5" />
          Escolher da galeria
        </Button>
        <Button
          variant="ghost"
          className="w-full"
          onClick={onBack}
        >
          Voltar
        </Button>
      </div>
    </>
  );
}
